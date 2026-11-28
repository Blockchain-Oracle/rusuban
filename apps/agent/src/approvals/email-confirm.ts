import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { Config } from '../config.ts';
import { clock } from '../core/clock.ts';
import { isCloud } from '../core/mode.ts';
import { getSetting, setSetting } from '../core/settings.ts';
import type { Db } from '../db/client.ts';

/**
 * Confirming by email what only a second device could confirm ("always allow", a new device),
 * for an owner with one device. The agent makes a six-digit code and keeps only its hash; the
 * hub emails the code to the address this agent signs in with. A stolen device token alone
 * can't grant itself more: it would need that inbox too.
 */

const TTL_MS = 10 * 60_000;
const TRIES = 5;
const key = (approvalId: string) => `confirm.email.${approvalId}`;
const hash = (approvalId: string, code: string) =>
  createHash('sha256').update(`${approvalId}:${code}`).digest('hex');

export type EmailConfirmStart = 'sent' | 'no_hub' | 'no_email' | 'too_many' | 'failed';

export async function startEmailConfirm(
  db: Db,
  config: Pick<Config, 'HUB_URL' | 'HUB_SECRET' | 'WORKSPACE_ID'>,
  approvalId: string,
  what: string,
): Promise<EmailConfirmStart> {
  if (!config.HUB_URL || !config.HUB_SECRET) return 'no_hub';
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const cloud = isCloud() && config.WORKSPACE_ID;
  const res = await fetch(
    cloud
      ? `${config.HUB_URL}/w/${encodeURIComponent(config.WORKSPACE_ID as string)}/_hub/confirm-mail`
      : `${config.HUB_URL}/owner/confirm-mail`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cloud
          ? { 'x-workspace-secret': config.HUB_SECRET }
          : { 'x-hub-secret': config.HUB_SECRET }),
      },
      body: JSON.stringify({ code, what: what.slice(0, 160) }),
      signal: AbortSignal.timeout(20_000),
    },
  ).catch(() => null);
  if (!res) return 'failed';
  if (res.status === 409) return 'no_email';
  if (res.status === 429) return 'too_many';
  if (!res.ok) return 'failed';
  setSetting(db, key(approvalId), {
    hash: hash(approvalId, code),
    expiresAt: clock.now() + TTL_MS,
    tries: 0,
  });
  return 'sent';
}

/** True once, for the code emailed for this card; five wrong tries end it. */
export function checkEmailConfirm(db: Db, approvalId: string, code: string): boolean {
  const s = getSetting<{ hash: string; expiresAt: number; tries: number }>(db, key(approvalId));
  if (!s || s.expiresAt < clock.now() || s.tries >= TRIES) return false;
  const a = Buffer.from(s.hash);
  const b = Buffer.from(hash(approvalId, code.trim()));
  if (a.length === b.length && timingSafeEqual(a, b)) {
    setSetting(db, key(approvalId), null);
    return true;
  }
  setSetting(db, key(approvalId), { ...s, tries: s.tries + 1 });
  return false;
}
