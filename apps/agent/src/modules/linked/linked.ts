import { AGENT_THREAD, APPS, MS } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { appBack } from '../../core/app-back.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { gateway } from '../../core/gateway.ts';
import { isCloud } from '../../core/mode.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { setSourceOff } from '../../core/sources.ts';
import { scheduleTimer } from '../../core/timers.ts';
import { onTimer } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { items, type LinkedAppStatus, linkedApps, messages, timers } from '../../db/schema.ts';
import { isBuiltInToolkit, sourceOfToolkit } from '../../integrations/composio.ts';
import {
  accountStatus,
  type CatalogEntry,
  type CatalogPage,
  catalogPage,
  deleteAccount,
  ensureAuthConfig,
  linkAccount,
  STOPPED,
  toolkitEntry,
} from '../../integrations/composio-apps.ts';
import { forgetSource } from '../memory/memory.ts';
import { postNote } from '../notes/notes.ts';
import { KNOWN_FEEDS } from './feed.ts';
import { isPermitted } from './policy.ts';

/**
 * Apps the owner connects from the catalogue (R3): one tap opens the app's own sign-in
 * (Composio's managed OAuth), Rusuban watches the account turn ACTIVE, then the app is three
 * things at once: something the brain can read, something it can propose changes in (a card),
 * and a source whose new things become items. Disconnecting deletes the account at Composio and
 * forgets what Rusuban kept from it.
 */

export type LinkedApp = typeof linkedApps.$inferSelect;

/** Apps Rusuban already reaches another way, so there are never two paths to one account. */
export const VIA_SPRITES: Record<string, string> = { slack: 'slack', github: 'github', box: 'box' };

/** Where an app stands for this agent, as the catalogue shows it. */
export type AppState =
  | 'connected'
  | 'linking'
  | 'failed'
  | 'built_in'
  | 'via_sprites'
  | 'available'
  | 'needs_key'
  | 'needs_own_app';

const LATER = { has: (s: AppState) => Number(s === 'needs_key' || s === 'needs_own_app') };

export interface CatalogRow extends CatalogEntry {
  state: AppState;
}

export function linkedApp(db: Db, slug: string): LinkedApp | undefined {
  return db.select().from(linkedApps).where(eq(linkedApps.slug, slug)).get();
}

export function activeApp(db: Db, slug: string): LinkedApp | undefined {
  return db
    .select()
    .from(linkedApps)
    .where(and(eq(linkedApps.slug, slug), eq(linkedApps.status, 'active')))
    .get();
}

export function activeApps(db: Db): LinkedApp[] {
  return db.select().from(linkedApps).where(eq(linkedApps.status, 'active')).all();
}

/** Everything the owner has connected or is connecting (removed ones are history). */
export function listLinked(db: Db): LinkedApp[] {
  return db
    .select()
    .from(linkedApps)
    .where(ne(linkedApps.status, 'removed'))
    .orderBy(sql`coalesce(${linkedApps.connectedAt}, ${linkedApps.startedAt}) desc`)
    .all();
}

/** Apps connected, plus sign-ins still open (other than `except`). */
function inUse(db: Db, except?: string): number {
  const now = clock.now();
  return listLinked(db).filter(
    (a) =>
      a.slug !== except &&
      (a.status === 'active' || (a.status === 'linking' && now - a.startedAt < APPS.linkTtlMs)),
  ).length;
}

export function maxConnected(config: Pick<Config, 'WORKSPACE_KIND'>): number {
  if (!isCloud()) return APPS.maxConnected.own;
  return config.WORKSPACE_KIND === 'kept' ? APPS.maxConnected.kept : APPS.maxConnected.trial;
}

function stateOf(
  db: Db,
  gw: GatewayClient,
  config: Pick<Config, 'COMPOSIO_ACCOUNTS'>,
  e: CatalogEntry,
): AppState {
  const row = linkedApp(db, e.slug);
  if (row?.status === 'active') return 'connected';
  if (row?.status === 'linking') return 'linking';
  if (isBuiltInToolkit(e.slug) && config.COMPOSIO_ACCOUNTS[e.slug]) return 'built_in';
  const provider = VIA_SPRITES[e.slug];
  if (provider && gw.has(provider)) return 'via_sprites';
  if (row?.status === 'failed' || row?.status === 'expired') return 'failed';
  if (e.auth === 'api_key') return 'needs_key';
  if (e.auth === 'own_app') return 'needs_own_app';
  return 'available';
}

/** A catalogue page with Rusuban's policy applied and each app's state for this agent. */
export async function catalogView(
  db: Db,
  gw: GatewayClient,
  config: Config,
  q: { search?: string; cursor?: string | null; category?: string },
): Promise<{ items: CatalogRow[]; nextCursor: string | null; total: number }> {
  const page: CatalogPage = await catalogPage(gw, q);
  return {
    // Within a page: what you have or can connect in one tap first, "needs its own key" last.
    items: page.items
      .filter(isPermitted)
      .map((e) => ({ ...e, state: stateOf(db, gw, config, e) }))
      .sort((a, b) => LATER.has(a.state) - LATER.has(b.state)),
    nextCursor: page.nextCursor,
    total: page.total,
  };
}

export type LinkRefusal =
  | 'unknown_app'
  | 'not_permitted'
  | 'built_in'
  | 'via_sprites'
  | 'needs_key'
  | 'needs_own_app'
  | 'limit';

function touch(db: Db, slug: string, set: Partial<typeof linkedApps.$inferInsert>): LinkedApp {
  const row = db
    .update(linkedApps)
    .set({ ...set, updatedAt: clock.now() })
    .where(eq(linkedApps.slug, slug))
    .returning()
    .get();
  appendEvent(db, GLOBAL_STREAM, 'apps', { slug, status: row?.status });
  return row as LinkedApp;
}

/**
 * Starts connecting an app: the project's managed sign-in for it (made once), then a link for
 * this agent's Composio user. Returns where the owner signs in.
 */
export async function startLink(
  db: Db,
  gw: GatewayClient,
  config: Config,
  slug: string,
  callbackUrl?: string,
  /** Sign in again: the account is broken even if it still says active (its row offered Reconnect). */
  opts: { reconnect?: boolean } = {},
): Promise<{ app: LinkedApp } | { refused: LinkRefusal }> {
  const entry = await toolkitEntry(gw, slug);
  if (!entry) return { refused: 'unknown_app' };
  if (!isPermitted(entry)) return { refused: 'not_permitted' };
  const state = stateOf(db, gw, config, entry);
  if (state === 'connected' && !opts.reconnect) return { app: linkedApp(db, slug) as LinkedApp };
  // Reconnecting: the sign-in that works now stays until the new one is live (then it's
  // revoked); if the new one is abandoned or fails, it comes back (refreshLink, cancelLink).
  if (state === 'connected') {
    const now = linkedApp(db, slug);
    if (now?.accountId) setReplacing(db, slug, now.accountId);
  }
  if (
    (state === 'built_in' && !opts.reconnect) ||
    state === 'via_sprites' ||
    state === 'needs_key' ||
    state === 'needs_own_app'
  )
    return { refused: state };
  // A sign-in already open for this app is reused (a second tap or device gets the same page).
  const open = linkedApp(db, slug);
  if (
    open?.status === 'linking' &&
    open.redirectUrl &&
    clock.now() - open.startedAt < APPS.linkTtlMs
  )
    return { app: open };
  // Open sign-ins count toward the limit, so several started at once can't pass it.
  if (inUse(db, slug) >= maxConnected(config)) return { refused: 'limit' };

  const base = {
    slug,
    name: entry.name,
    logo: entry.logo,
    version: entry.version,
    categories: entry.categories,
    startedAt: clock.now(),
    updatedAt: clock.now(),
    statusReason: null,
  };
  if (entry.auth === 'none') {
    // Nothing to sign in to: the app's tools run without an account.
    db.insert(linkedApps)
      .values({ ...base, status: 'linking' })
      .onConflictDoUpdate({
        target: linkedApps.slug,
        set: { ...base, status: 'linking', accountId: null },
      })
      .run();
    return { app: activate(db, config, slug) };
  }
  // A retry after a failed or expired sign-in: the old half-made account goes first.
  if (open?.accountId && open.status !== 'active') await revoke(db, gw, open.accountId);
  const authConfigId = await ensureAuthConfig(gw, slug);
  const link = await linkAccount(gw, {
    authConfigId,
    userId: config.COMPOSIO_USER_ID,
    callbackUrl,
  });
  const row = {
    ...base,
    status: 'linking' as LinkedAppStatus,
    authConfigId,
    accountId: link.accountId,
    redirectUrl: link.redirectUrl,
  };
  db.insert(linkedApps).values(row).onConflictDoUpdate({ target: linkedApps.slug, set: row }).run();
  scheduleTimer(db, { kind: 'app.link', ref: slug, dueAt: clock.now() + 20 * MS.second });
  recordActivity(db, {
    kind: 'app_linking',
    title: `Started connecting ${entry.name}`,
    startedBy: 'you',
    outcome: 'info',
    source: slug,
  });
  appendEvent(db, GLOBAL_STREAM, 'apps', { slug, status: 'linking' });
  return { app: linkedApp(db, slug) as LinkedApp };
}

/**
 * Gmail, Calendar or Drive connected here (a Cloud agent has no installer to do it) runs on the
 * same paths as the installer's accounts: its account goes into the running config, so the Gmail
 * tools, pollers, money scan and send cards all use it. At boot `restoreLinkedAccounts` puts it back.
 */
function useAsBuiltIn(config: Config, slug: string, accountId: string | null): void {
  if (!isBuiltInToolkit(slug)) return;
  if (accountId) config.COMPOSIO_ACCOUNTS[slug] = accountId;
  else delete config.COMPOSIO_ACCOUNTS[slug];
}

export function restoreLinkedAccounts(db: Db, config: Config): void {
  for (const a of activeApps(db)) if (a.accountId) useAsBuiltIn(config, a.slug, a.accountId);
}

/** The account is live: it becomes a source, the poller starts, and the agent says so. */
function activate(db: Db, config: Config, slug: string): LinkedApp {
  const row = touch(db, slug, {
    status: 'active',
    connectedAt: clock.now(),
    redirectUrl: null,
    statusReason: null,
    feed: { tool: null, args: {}, seen: [], lastAt: null, lastError: null },
  });
  const source = sourceOfToolkit(slug);
  setSourceOff(db, source, false);
  if (isBuiltInToolkit(slug)) {
    useAsBuiltIn(config, slug, row.accountId);
    // The last check said "no account": that's no longer true, so it mustn't show as a problem.
    const checks = getSetting<Record<string, unknown>>(db, 'connections.checks') ?? {};
    delete checks[source];
    setSetting(db, 'connections.checks', checks);
    appendEvent(db, GLOBAL_STREAM, 'connections', { at: clock.now(), id: source });
    scheduleTimer(db, { kind: `poll.${source}`, dueAt: clock.now() + 5 * MS.second });
  } else scheduleTimer(db, { kind: 'poll.app', ref: slug, dueAt: clock.now() + 5 * MS.second });
  recordActivity(db, {
    kind: 'app_connected',
    title: `Connected ${row.name}`,
    startedBy: 'you',
    outcome: 'done',
    source: slug,
  });
  // Only promise a feed where there is one: an app like Hacker News is read on request.
  const feeds = isBuiltInToolkit(slug) || slug in KNOWN_FEEDS;
  postNote(
    db,
    `${row.name} is connected. Ask me anything about it, or ask me to do something there: anything that changes it waits for your OK. ${
      feeds
        ? `What's new in ${row.name} will show up in your Inbox.`
        : `If it has something to watch (new messages, tasks or issues), I'll bring what's new to your Inbox too.`
    }`,
    { kind: 'welcome', source: slug, title: row.name, href: '/you/apps', tone: 'good' },
  );
  // What stopped because this app wasn't there finishes now (core/app-back.ts).
  appBack(db, slug);
  return row;
}

/**
 * Checks a link with Composio: ACTIVE activates it, a final state records why it stopped, and a
 * link nobody finished expires. The app polls this while the sign-in page is open.
 */
// ── Reconnecting without losing the sign-in that works ─────────────────────

const REPLACING = 'apps.replacing';

function replacing(db: Db, slug: string): string | null {
  return getSetting<Record<string, string>>(db, REPLACING)?.[slug] ?? null;
}

function setReplacing(db: Db, slug: string, accountId: string | null): void {
  const all = { ...(getSetting<Record<string, string>>(db, REPLACING) ?? {}) };
  if (accountId) all[slug] = accountId;
  else delete all[slug];
  setSetting(db, REPLACING, all);
}

/**
 * A reconnect that didn't finish: the earlier, working sign-in is put back (the half-made new
 * one is revoked). Null when this wasn't a reconnect.
 */
async function restoreReplaced(
  db: Db,
  gw: GatewayClient,
  slug: string,
  attempt: string,
): Promise<LinkedApp | null> {
  const prev = replacing(db, slug);
  if (!prev) return null;
  setReplacing(db, slug, null);
  if (attempt !== prev) await revoke(db, gw, attempt).catch(() => undefined);
  return touch(db, slug, {
    status: 'active',
    accountId: prev,
    redirectUrl: null,
    statusReason: "Signing in again didn't finish, so the earlier sign-in is still used.",
  });
}

export async function refreshLink(
  db: Db,
  gw: GatewayClient,
  config: Config,
  slug: string,
): Promise<LinkedApp | null> {
  const row = linkedApp(db, slug);
  if (!row || row.status !== 'linking' || !row.accountId) return row ?? null;
  const accountId = row.accountId;
  const s = await accountStatus(gw, accountId);
  // While Composio answered, the owner may have cancelled, retried or disconnected: only the
  // same attempt (same account, still linking) may change.
  const still = linkedApp(db, slug);
  if (still?.status !== 'linking' || still.accountId !== accountId) return still ?? null;
  // The account must be this agent's and this app's: anything else is not ours to use.
  if ((s.userId && s.userId !== config.COMPOSIO_USER_ID) || (s.toolkit && s.toolkit !== slug))
    return (
      (await restoreReplaced(db, gw, slug, accountId)) ??
      touch(db, slug, {
        status: 'failed',
        statusReason: 'That sign-in belongs to someone else.',
      })
    );
  if (s.status === 'ACTIVE') {
    // Over the limit by now (other apps finished first): this one gives its place back.
    if (inUse(db, slug) >= maxConnected(config)) {
      await revoke(db, gw, accountId);
      return touch(db, slug, {
        status: 'failed',
        accountId: null,
        statusReason:
          'You reached the number of apps this agent can connect. Disconnect one first.',
      });
    }
    const prev = replacing(db, slug);
    const live = activate(db, config, slug);
    // A reconnect is done: the sign-in it replaced goes.
    if (prev && prev !== accountId) await revoke(db, gw, prev).catch(() => undefined);
    setReplacing(db, slug, null);
    return live;
  }
  if (STOPPED.has(s.status))
    return (
      (await restoreReplaced(db, gw, slug, accountId)) ??
      touch(db, slug, {
        status: s.status === 'EXPIRED' ? 'expired' : 'failed',
        statusReason: s.reason ?? `The sign-in ended (${s.status.toLowerCase()}).`,
      })
    );
  if (clock.now() - row.startedAt > APPS.linkTtlMs)
    return (
      (await restoreReplaced(db, gw, slug, accountId)) ??
      touch(db, slug, {
        status: 'expired',
        statusReason: 'The sign-in was not finished in time.',
      })
    );
  return row;
}

// ── Revoking accounts (retried until Composio confirms) ──────────────────────────────────────

const REVOKE_SETTING = 'apps.revokePending';

/** Deletes an account at Composio; one that can't be deleted now is retried every 10 minutes. */
async function revoke(db: Db, gw: GatewayClient | null, accountId: string): Promise<boolean> {
  try {
    if (!gw) throw new Error('no gateway');
    await deleteAccount(gw, accountId);
    return true;
  } catch {
    const pending = new Set(getSetting<string[]>(db, REVOKE_SETTING) ?? []);
    pending.add(accountId);
    setSetting(db, REVOKE_SETTING, [...pending]);
    scheduleTimer(db, { kind: 'apps.revoke', dueAt: clock.now() + 10 * MS.minute });
    return false;
  }
}

onTimer('apps.revoke', async (_t, ctx) => {
  const gw = await gateway(ctx.db, ctx.log);
  const pending = getSetting<string[]>(ctx.db, REVOKE_SETTING) ?? [];
  const left: string[] = [];
  for (const id of pending) {
    try {
      if (!gw) throw new Error('no gateway');
      await deleteAccount(gw, id);
    } catch {
      left.push(id);
    }
  }
  setSetting(ctx.db, REVOKE_SETTING, left);
  return left.length ? clock.now() + 10 * MS.minute : undefined;
});

/** Stops a link the owner gave up on (the half-made account goes too). */
export async function cancelLink(db: Db, gw: GatewayClient, slug: string): Promise<boolean> {
  const row = linkedApp(db, slug);
  if (!row || row.status === 'active' || row.status === 'removed') return false;
  // A cancelled reconnect: the earlier sign-in is back, as it was.
  if (row.accountId && (await restoreReplaced(db, gw, slug, row.accountId))) return true;
  if (row.accountId) await revoke(db, gw, row.accountId);
  db.delete(linkedApps).where(eq(linkedApps.slug, slug)).run();
  appendEvent(db, GLOBAL_STREAM, 'apps', { slug, status: 'removed' });
  return true;
}

/**
 * Disconnect and forget: the account is deleted at Composio (its tokens with it), the poller
 * stops, the brain's tools refuse the app, and its items and memories here are deleted.
 */
export async function disconnectApp(
  db: Db,
  gw: GatewayClient | null,
  config: Config,
  slug: string,
): Promise<{
  items: number;
  memories: number;
  notes: number;
  composio: 'deleted' | 'retrying';
} | null> {
  const row = linkedApp(db, slug);
  if (!row || row.status === 'removed') return null;
  const source = sourceOfToolkit(slug);
  setSourceOff(db, source, true);
  useAsBuiltIn(config, slug, null);
  // A failed delete is retried in the background until Composio confirms it.
  const composio: 'deleted' | 'retrying' =
    !row.accountId || (await revoke(db, gw, row.accountId)) ? 'deleted' : 'retrying';
  const memories = await forgetSource(db, gw, source);
  const removed = db.delete(items).where(eq(items.source, source)).run().changes;
  const notes = forgetNotes(db, source);
  db.update(timers)
    .set({ doneAt: clock.now(), claimedAt: null })
    .where(
      and(
        eq(timers.ref, slug),
        sql`${timers.kind} in ('poll.app', 'app.link')`,
        sql`done_at is null`,
      ),
    )
    .run();
  touch(db, slug, {
    status: 'removed',
    accountId: null,
    redirectUrl: null,
    feed: null,
    connectedAt: null,
  });
  recordActivity(db, {
    kind: 'app_disconnected',
    title: `Disconnected ${row.name} and forgot ${removed} item${removed === 1 ? '' : 's'} and ${memories} fact${memories === 1 ? '' : 's'}`,
    startedBy: 'you',
    outcome: 'done',
    source: slug,
    detail: { items: removed, memories, notes, composio },
  });
  return { items: removed, memories, notes, composio };
}

/**
 * The agent's notes about an app's things go with it (they quote its content). Chats you had
 * keep their words; what the agent read there was shown to you, not stored as memory.
 */
function forgetNotes(db: Db, source: string): number {
  const rows = db
    .select({ id: messages.id, parts: messages.parts })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, AGENT_THREAD.id),
        sql`json_extract(${messages.metadata}, '$.kind') = 'note'`,
      ),
    )
    .all();
  const ids = rows
    .filter((m) =>
      (m.parts as { type?: string; data?: { source?: string; itemId?: string } }[]).some(
        (p) =>
          p.type === 'data-note' &&
          (p.data?.source === source || p.data?.itemId?.startsWith(`${source}:`)),
      ),
    )
    .map((m) => m.id);
  for (const id of ids) db.delete(messages).where(eq(messages.id, id)).run();
  if (ids.length) appendEvent(db, GLOBAL_STREAM, 'message', { conversationId: AGENT_THREAD.id });
  return ids.length;
}

// A link left open is checked in the background too, so it activates with the app closed.
onTimer('app.link', async (timer, ctx) => {
  const gw = await gateway(ctx.db, ctx.log);
  if (!gw) return clock.now() + MS.minute;
  const row = await refreshLink(ctx.db, gw, ctx.config, timer.ref);
  return row?.status === 'linking' ? clock.now() + 20 * MS.second : undefined;
});
