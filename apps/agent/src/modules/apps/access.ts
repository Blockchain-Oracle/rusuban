import { MS } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { eq } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { sourcesOff } from '../../core/sources.ts';
import type { Db } from '../../db/client.ts';
import { linkedApps } from '../../db/schema.ts';
import { isBuiltInToolkit } from '../../integrations/composio.ts';
import { linkedApp, VIA_SPRITES } from '../linked/linked.ts';

/**
 * Whether an app this action needs is there: connected, not connected, or connected but its
 * sign-in stopped working. One answer for the tool, the HTTP handler and the screen, from both
 * places an app can live: Apps (a Composio account linked in one tap) and the built-in
 * accounts (Gmail, Calendar, Drive set up by the installer; Box, Slack, GitHub via Sprites
 * connectors), whose last health check says whether their sign-in still works.
 */

export type Access =
  | { state: 'ok' }
  | { state: 'missing' }
  | { state: 'off' }
  | { state: 'expired'; note: string | null };

/** Errors that mean the sign-in itself is gone: checking again won't help, reconnecting will. */
export const SIGNED_OUT =
  /connected account|not.?found.*account|unauthori[sz]ed|invalid_grant|expired|revoked|\b401\b/i;

/** Composio slug → the built-in account's id in Connections (its health check's key). */
const CONNECTION_ID: Record<string, string> = {
  gmail: 'gmail',
  googlecalendar: 'calendar',
  googledrive: 'drive',
  box: 'box',
  slack: 'slack',
  github: 'github',
};

export const APP_NAME: Record<string, string> = {
  gmail: 'Gmail',
  googlecalendar: 'Google Calendar',
  googledrive: 'Google Drive',
  box: 'Box',
  slack: 'Slack',
  github: 'GitHub',
};

/** The app's name as its row shows it: "Google Drive", or the catalogue's name for it. */
export const appName = (db: Db, slug: string) =>
  APP_NAME[slug] ?? linkedApp(db, slug)?.name ?? slug;

const CHECKS = 'connections.checks';

export function appAccess(
  db: Db,
  gw: GatewayClient | null,
  config: Pick<Config, 'COMPOSIO_ACCOUNTS'>,
  slug: string,
): Access {
  const row = linkedApp(db, slug);
  const id = CONNECTION_ID[slug];
  // Switched off under Connections: nothing reads or acts there until it's on again.
  if (id && sourcesOff(db).includes(id)) return { state: 'off' };
  if (row?.status === 'active') return { state: 'ok' };
  // The route that actually runs first: the installer's account (or a Sprites connector) works
  // even when a later attempt to connect it through Apps failed.
  const builtIn = isBuiltInToolkit(slug) && Boolean(config.COMPOSIO_ACCOUNTS[slug]);
  const provider = VIA_SPRITES[slug];
  const sprites = Boolean(provider && gw?.has(provider));
  if (!builtIn && !sprites) {
    if (row && (row.status === 'expired' || row.status === 'failed'))
      return { state: 'expired', note: row.statusReason };
    return { state: 'missing' };
  }
  const check = id
    ? getSetting<Record<string, { ok: boolean; at: number; note: string | null }>>(db, CHECKS)?.[id]
    : undefined;
  if (check && !check.ok && SIGNED_OUT.test(check.note ?? '') && clock.now() - check.at < MS.day)
    return { state: 'expired', note: check.note };
  return { state: 'ok' };
}

/**
 * The provider refused the sign-in while doing something: say so where the app is listed (its
 * row shows Reconnect) instead of failing the same way again next time.
 */
export function markSignedOut(db: Db, slug: string, note: string): void {
  const row = linkedApp(db, slug);
  if (row?.status === 'active') {
    db.update(linkedApps)
      .set({
        status: 'expired',
        statusReason: 'The sign-in stopped working. Connect it again.',
        updatedAt: clock.now(),
      })
      .where(eq(linkedApps.slug, slug))
      .run();
    appendEvent(db, GLOBAL_STREAM, 'apps', { slug, status: 'expired' });
    return;
  }
  const id = CONNECTION_ID[slug];
  if (!id) return;
  const checks = getSetting<Record<string, unknown>>(db, CHECKS) ?? {};
  checks[id] = { ok: false, at: clock.now(), note: note.slice(0, 300) };
  setSetting(db, CHECKS, checks);
  appendEvent(db, GLOBAL_STREAM, 'connections', { at: clock.now(), id });
}

// ── Resume what was waiting on an app ──────────────────────────────────────

const RESUME = 'apps.resume';
const RESUME_KEPT = 20;
const RESUME_MS = 2 * MS.day;

export interface Resume {
  slug: string;
  conversationId: string;
  /** What was waiting, in words: "Save "Money — November" to your Google Drive". */
  what: string;
  at: number;
}

/** Remembers an action that stopped because its app wasn't there, to finish when it's back. */
export function rememberResume(db: Db, r: Omit<Resume, 'at'>): void {
  const list = (getSetting<Resume[]>(db, RESUME) ?? []).filter(
    (x) => !(x.slug === r.slug && x.conversationId === r.conversationId && x.what === r.what),
  );
  setSetting(db, RESUME, [...list, { ...r, at: clock.now() }].slice(-RESUME_KEPT));
}

/** What's waiting on this app (fresh ones), removed from the list. */
export function takeResumes(db: Db, slug: string): Resume[] {
  const list = getSetting<Resume[]>(db, RESUME) ?? [];
  const now = clock.now();
  const mine = list.filter((x) => x.slug === slug && now - x.at < RESUME_MS);
  setSetting(
    db,
    RESUME,
    list.filter((x) => x.slug !== slug && now - x.at < RESUME_MS),
  );
  return mine;
}
