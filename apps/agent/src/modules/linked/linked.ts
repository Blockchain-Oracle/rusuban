import { APPS, MS } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { gateway } from '../../core/gateway.ts';
import { isCloud } from '../../core/mode.ts';
import { setSourceOff } from '../../core/sources.ts';
import { scheduleTimer } from '../../core/timers.ts';
import { onTimer } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { items, type LinkedAppStatus, linkedApps, timers } from '../../db/schema.ts';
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
const VIA_SPRITES: Record<string, string> = { slack: 'slack', github: 'github', box: 'box' };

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
): Promise<{ app: LinkedApp } | { refused: LinkRefusal }> {
  const entry = await toolkitEntry(gw, slug);
  if (!entry) return { refused: 'unknown_app' };
  if (!isPermitted(entry)) return { refused: 'not_permitted' };
  const state = stateOf(db, gw, config, entry);
  if (state === 'connected') return { app: linkedApp(db, slug) as LinkedApp };
  if (
    state === 'built_in' ||
    state === 'via_sprites' ||
    state === 'needs_key' ||
    state === 'needs_own_app'
  )
    return { refused: state };
  if (activeApps(db).length >= maxConnected(config)) return { refused: 'limit' };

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
    scheduleTimer(db, { kind: `poll.${source}`, dueAt: clock.now() + 5 * MS.second });
  } else scheduleTimer(db, { kind: 'poll.app', ref: slug, dueAt: clock.now() + 5 * MS.second });
  recordActivity(db, {
    kind: 'app_connected',
    title: `Connected ${row.name}`,
    startedBy: 'you',
    outcome: 'done',
    source: slug,
  });
  postNote(
    db,
    `${row.name} is connected. Ask me anything about it, or ask me to do something there: anything that changes it waits for your OK. What's new in ${row.name} will show up here.`,
    { kind: 'welcome', source: slug, title: row.name, href: '/you/apps', tone: 'good' },
  );
  return row;
}

/**
 * Checks a link with Composio: ACTIVE activates it, a final state records why it stopped, and a
 * link nobody finished expires. The app polls this while the sign-in page is open.
 */
export async function refreshLink(
  db: Db,
  gw: GatewayClient,
  config: Config,
  slug: string,
): Promise<LinkedApp | null> {
  const row = linkedApp(db, slug);
  if (!row || row.status !== 'linking' || !row.accountId) return row ?? null;
  const s = await accountStatus(gw, row.accountId);
  // The account must be this agent's and this app's: anything else is not ours to use.
  if ((s.userId && s.userId !== config.COMPOSIO_USER_ID) || (s.toolkit && s.toolkit !== slug))
    return touch(db, slug, {
      status: 'failed',
      statusReason: 'That sign-in belongs to someone else.',
    });
  if (s.status === 'ACTIVE') return activate(db, config, slug);
  if (STOPPED.has(s.status))
    return touch(db, slug, {
      status: s.status === 'EXPIRED' ? 'expired' : 'failed',
      statusReason: s.reason ?? `The sign-in ended (${s.status.toLowerCase()}).`,
    });
  if (clock.now() - row.startedAt > APPS.linkTtlMs)
    return touch(db, slug, {
      status: 'expired',
      statusReason: 'The sign-in was not finished in time.',
    });
  return row;
}

/** Stops a link the owner gave up on (the half-made account goes too). */
export async function cancelLink(db: Db, gw: GatewayClient, slug: string): Promise<boolean> {
  const row = linkedApp(db, slug);
  if (!row || row.status === 'active' || row.status === 'removed') return false;
  if (row.accountId) await deleteAccount(gw, row.accountId).catch(() => undefined);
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
): Promise<{ items: number; memories: number; composio: 'deleted' | 'kept' } | null> {
  const row = linkedApp(db, slug);
  if (!row || row.status === 'removed') return null;
  const source = sourceOfToolkit(slug);
  setSourceOff(db, source, true);
  useAsBuiltIn(config, slug, null);
  let composio: 'deleted' | 'kept' = 'deleted';
  if (row.accountId && gw) {
    try {
      await deleteAccount(gw, row.accountId);
    } catch {
      composio = 'kept';
    }
  } else if (row.accountId) composio = 'kept';
  const memories = await forgetSource(db, gw, source);
  const removed = db.delete(items).where(eq(items.source, source)).run().changes;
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
    detail: { items: removed, memories, composio },
  });
  return { items: removed, memories, composio };
}

// A link left open is checked in the background too, so it activates with the app closed.
onTimer('app.link', async (timer, ctx) => {
  const gw = await gateway(ctx.db, ctx.log);
  if (!gw) return clock.now() + MS.minute;
  const row = await refreshLink(ctx.db, gw, ctx.config, timer.ref);
  return row?.status === 'linking' ? clock.now() + 20 * MS.second : undefined;
});
