import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getSetting, setSetting } from '../core/settings.ts';
import type { Db } from '../db/client.ts';

/**
 * Short-lived links a browser or a phone opens without the device token (a table's download, a
 * paper's PDF and its reader): the path carries an expiry and an HMAC of what it opens.
 */

/** How long a signed link works. */
export const LINK_MS = 10 * 60_000;

// The key Tables links were first signed with (kept, so links already out keep working).
const SECRET = 'tables.linkSecret';

function secret(db: Db): string {
  let s = getSetting<string>(db, SECRET);
  if (!s) {
    s = randomBytes(32).toString('hex');
    setSetting(db, SECRET, s);
  }
  return s;
}

export function signLink(db: Db, what: string): string {
  return createHmac('sha256', secret(db)).update(what).digest('base64url').slice(0, 32);
}

export function sameSig(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
