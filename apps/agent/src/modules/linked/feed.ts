import { APPS } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { eq } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { gateway } from '../../core/gateway.ts';
import { offNow } from '../../core/sources.ts';
import { onTimer } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { type AppFeed, linkedApps } from '../../db/schema.ts';
import { composioExecute, isBuiltInToolkit } from '../../integrations/composio.ts';
import { findTools, getTool } from '../../integrations/composio-apps.ts';
import { clip, minutes, toMs } from '../items/sources.ts';
import { markPoll, upsertItem } from '../items/store.ts';
import { activeApp, activeApps, type LinkedApp } from './linked.ts';
import { toolEffect } from './policy.ts';

/**
 * Every connected app is a source: Composio's trigger routes are outside the connector's allowed
 * paths, so a poller asks each app "what is new" every half hour with one read tool, and each
 * thing it hasn't seen becomes an item (then Jev sorts it and a note follows, like mail).
 * Popular apps use the tool checked live on 27 Nov 2026; any other app gets the best read tool
 * Composio ranks for "list recent" that needs no arguments.
 */

export const KNOWN_FEEDS: Record<string, { tool: string; args: Record<string, unknown> }> = {
  outlook: { tool: 'OUTLOOK_LIST_MESSAGES', args: {} },
  notion: { tool: 'NOTION_SEARCH_NOTION_PAGE', args: {} },
  linear: { tool: 'LINEAR_LIST_LINEAR_ISSUES', args: {} },
  todoist: { tool: 'TODOIST_GET_ALL_TASKS', args: {} },
  github: { tool: 'GITHUB_LIST_NOTIFICATIONS', args: {} },
  googledocs: { tool: 'GOOGLEDOCS_SEARCH_DOCUMENTS', args: {} },
  asana: { tool: 'ASANA_GET_MULTIPLE_TASKS', args: {} },
};

const FEED_NAME = /(?:^|_)(?:LIST|SEARCH|GET_ALL|GET_MULTIPLE|FETCH|GET_RECENT)(?:_|$)/;
const FEED_THING =
  /MESSAGE|MAIL|ISSUE|TASK|PAGE|NOTIFICATION|EVENT|DOCUMENT|TICKET|CARD|FILE|POST|COMMENT|RECORD|CONVERSATION|ITEM/;

function required(input: Record<string, unknown>): string[] {
  const r = input.required;
  return Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string') : [];
}

/** The read tool that lists what is new in an app, or null when it has none. */
export async function pickFeed(
  gw: GatewayClient,
  slug: string,
): Promise<{ tool: string; args: Record<string, unknown> } | null> {
  const known = KNOWN_FEEDS[slug];
  if (known && (await getTool(gw, known.tool))) return known;
  const tools = await findTools(gw, { toolkit: slug, query: 'list recent new', limit: 12 });
  const fits = tools.filter(
    (t) =>
      toolEffect(slug, t) === 'read' && required(t.input).length === 0 && FEED_NAME.test(t.slug),
  );
  const best = fits.find((t) => FEED_THING.test(t.slug)) ?? fits[0];
  return best ? { tool: best.slug, args: {} } : null;
}

// ── Reading any app's answer ──────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null;

/** The biggest list of records anywhere in the answer (apps nest them differently). */
export function recordsIn(data: unknown, depth = 0): Obj[] {
  if (Array.isArray(data)) {
    const objs = data.filter(isObj);
    if (objs.length) return objs;
  }
  if (!isObj(data) || depth > 4) return [];
  let best: Obj[] = [];
  for (const v of Object.values(data)) {
    const found = recordsIn(v, depth + 1);
    if (found.length > best.length) best = found;
  }
  return best;
}

const pickStr = (o: Obj, keys: string[]) => {
  for (const k of keys) {
    const v = str(o[k]);
    if (v) return v;
  }
  return null;
};

/** A person in an app's own shape: "Dana", {name}, {emailAddress:{name,address}}, {login}. */
function personOf(v: unknown): { name: string | null; address: string | null } {
  if (typeof v === 'string') return { name: v, address: v.includes('@') ? v.toLowerCase() : null };
  if (!isObj(v)) return { name: null, address: null };
  const inner = isObj(v.emailAddress) ? v.emailAddress : v;
  const address = pickStr(inner, ['address', 'email']);
  return {
    name: pickStr(inner, ['name', 'display_name', 'displayName', 'login', 'username']) ?? address,
    address: address?.toLowerCase() ?? null,
  };
}

/** Notion keeps a page's title inside its "title" property. */
function notionTitle(o: Obj): string | null {
  if (!isObj(o.properties)) return null;
  for (const p of Object.values(o.properties)) {
    if (isObj(p) && p.type === 'title' && Array.isArray(p.title))
      return p.title.map((t) => (isObj(t) ? (str(t.plain_text) ?? '') : '')).join('') || null;
  }
  return null;
}

export interface FeedThing {
  id: string;
  title: string;
  sender: string | null;
  senderAddress: string | null;
  preview: string;
  url: string | null;
  at: number;
}

export function thingOf(o: Obj): FeedThing | null {
  const id = pickStr(o, [
    'id',
    'messageId',
    'message_id',
    'uuid',
    'gid',
    'key',
    'identifier',
    'number',
    'url',
  ]);
  if (!id) return null;
  const subject = isObj(o.subject) ? pickStr(o.subject, ['title']) : null;
  const title =
    pickStr(o, ['subject', 'title', 'name', 'summary', 'content']) ??
    subject ??
    notionTitle(o) ??
    pickStr(o, ['text', 'body']) ??
    'Untitled';
  const who = personOf(
    o.from ?? o.sender ?? o.author ?? o.creator ?? o.created_by ?? o.user ?? o.owner,
  );
  const body = isObj(o.body) ? pickStr(o.body, ['content', 'text']) : null;
  const preview =
    pickStr(o, ['bodyPreview', 'snippet', 'preview', 'description', 'text']) ?? body ?? '';
  return {
    id,
    title: clip(title.replace(/\s+/g, ' '), 200),
    sender: who.name,
    senderAddress: who.address,
    preview: clip(preview.replace(/\s+/g, ' '), 280),
    url: pickStr(o, ['webLink', 'url', 'html_url', 'permalink', 'link', 'web_url', 'webViewLink']),
    at: toMs(
      pickStr(o, [
        'receivedDateTime',
        'last_edited_time',
        'updated_at',
        'updatedAt',
        'created_time',
        'created_at',
        'createdAt',
        'date',
        'due',
        'timestamp',
      ]) ?? clock.now(),
    ),
  };
}

// ── The poller ──────────────────────────────────────────────────────────────────────────────

function saveFeed(db: Db, slug: string, feed: AppFeed): void {
  db.update(linkedApps)
    .set({ feed, updatedAt: clock.now() })
    .where(eq(linkedApps.slug, slug))
    .run();
}

/** One check of one app; returns how many new items it made. */
export async function pollApp(
  db: Db,
  gw: GatewayClient,
  config: Config,
  app: LinkedApp,
): Promise<number> {
  const feed: AppFeed = app.feed ?? {
    tool: null,
    args: {},
    seen: [],
    lastAt: null,
    lastError: null,
  };
  if (!feed.tool) {
    const picked = await pickFeed(gw, app.slug);
    if (!picked) {
      saveFeed(db, app.slug, { ...feed, lastAt: clock.now(), lastError: 'no_feed' });
      return 0;
    }
    feed.tool = picked.tool;
    feed.args = picked.args;
  }
  const data = await composioExecute(gw, config, {
    slug: feed.tool,
    toolkit: app.slug,
    account: app.accountId,
    args: feed.args,
    retries: 1,
  });
  const things = recordsIn(data)
    .map(thingOf)
    .filter((t): t is FeedThing => t !== null)
    .sort((a, b) => b.at - a.at);
  const seen = new Set(feed.seen);
  // The first check keeps a handful of the newest; the rest were there before Rusuban.
  const keep =
    feed.lastAt === null ? new Set(things.slice(0, APPS.firstPollKeep).map((t) => t.id)) : null;
  let made = 0;
  // Oldest first, so the newest ids are the last ones kept when the list is capped.
  for (const t of [...things].reverse()) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    if (keep && !keep.has(t.id)) continue;
    const inserted = upsertItem(db, {
      source: app.slug,
      externalId: t.id,
      url: t.url,
      title: t.title,
      sender: t.sender ?? app.name,
      senderAddress: t.senderAddress,
      preview: t.preview || t.title,
      occurredAt: t.at,
      detail: { app: app.name, logo: app.logo, tool: feed.tool, text: t.preview },
    });
    if (inserted) made++;
  }
  saveFeed(db, app.slug, {
    ...feed,
    seen: [...seen].slice(-APPS.seenMax),
    lastAt: clock.now(),
    lastError: null,
    failures: 0,
  });
  return made;
}

/**
 * How often an app is checked: every half hour for up to three apps, slower as more are
 * connected (every app shares the Composio project's monthly calls), and backing off after errors.
 */
function nextCheck(db: Db, failures: number): number {
  const apps = activeApps(db).filter((a) => !isBuiltInToolkit(a.slug)).length;
  const base = APPS.pollMinutes * Math.max(1, Math.ceil(apps / 3));
  return minutes(Math.min(base * 2 ** Math.min(failures, 4), 12 * 60));
}

/** Errors that mean the sign-in itself is gone: checking again won't help, reconnecting will. */
const SIGNED_OUT =
  /connected account|not.?found.*account|unauthori[sz]ed|invalid_grant|expired|revoked|\b401\b/i;

onTimer('poll.app', async (timer, ctx) => {
  const app = activeApp(ctx.db, timer.ref);
  // Gmail, Calendar and Drive have their own pollers.
  if (!app || offNow(app.slug) || isBuiltInToolkit(app.slug)) return undefined;
  const gw = await gateway(ctx.db, ctx.log);
  if (!gw) return nextCheck(ctx.db, 0);
  try {
    const made = await pollApp(ctx.db, gw, ctx.config, app);
    markPoll(ctx.db, app.slug, true);
    if (made) await ctx.kick?.(`app:${app.slug}`);
  } catch (err) {
    const message = String(err).slice(0, 300);
    markPoll(ctx.db, app.slug, false, message);
    ctx.log(`[poll] ${app.slug}: ${message}`);
    if (SIGNED_OUT.test(message)) {
      // Stop checking and say so: the row shows "Reconnect" with the reason.
      ctx.db
        .update(linkedApps)
        .set({
          status: 'expired',
          statusReason: 'The sign-in stopped working. Connect it again.',
          updatedAt: clock.now(),
        })
        .where(eq(linkedApps.slug, app.slug))
        .run();
      appendEvent(ctx.db, GLOBAL_STREAM, 'apps', { slug: app.slug, status: 'expired' });
      return undefined;
    }
    const feed = activeApp(ctx.db, app.slug)?.feed;
    const failures = (feed?.failures ?? 0) + 1;
    if (feed) saveFeed(ctx.db, app.slug, { ...feed, lastError: message, failures });
    return nextCheck(ctx.db, failures);
  }
  return activeApp(ctx.db, app.slug)?.feed?.lastError === 'no_feed'
    ? undefined
    : nextCheck(ctx.db, 0);
});
