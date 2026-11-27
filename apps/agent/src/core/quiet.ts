import { ROUTINES } from '@rusuban/shared';
import type { Db } from '../db/client.ts';
import { clock } from './clock.ts';
import { localMinutes, nextLocalTime, ownerZone } from './localtime.ts';
import { getSetting, setSetting } from './settings.ts';

/**
 * Quiet hours: pushes that the owner didn't schedule (a card waiting, a watcher hit, a
 * call ending) are held and released together when quiet hours end. The brief and the owner's
 * own routines arrive at the time the owner chose.
 */

export interface QuietHours {
  enabled: boolean;
  /** Local "HH:MM". */
  start: string;
  end: string;
}

const SETTING = 'quiet';
const HELD = 'push.held';
export const DEFAULT_QUIET: QuietHours = { enabled: false, start: '22:00', end: '07:00' };

export interface HeldPush {
  title: string;
  body: string;
  url?: string;
  /** A note about an item keeps its Reply and Done through quiet hours. */
  note?: { itemId: string };
  at: number;
}

export function quietHours(db: Db): QuietHours {
  return { ...DEFAULT_QUIET, ...(getSetting<Partial<QuietHours>>(db, SETTING) ?? {}) };
}

export function setQuietHours(db: Db, q: QuietHours): void {
  setSetting(db, SETTING, q);
}

const toMinutes = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** When the quiet hours we're in end, or null outside them. */
export function quietUntil(db: Db, now = clock.now()): number | null {
  const q = quietHours(db);
  if (!q.enabled || q.start === q.end) return null;
  const tz = ownerZone(db);
  const m = localMinutes(now, tz);
  const s = toMinutes(q.start);
  const e = toMinutes(q.end);
  const inside = s < e ? m >= s && m < e : m >= s || m < e;
  return inside ? nextLocalTime(q.end, tz, now) : null;
}

export function holdPush(db: Db, push: Omit<HeldPush, 'at'>): void {
  const held = getSetting<HeldPush[]>(db, HELD) ?? [];
  held.push({ ...push, at: clock.now() });
  setSetting(db, HELD, held.slice(-ROUTINES.heldPushesKept));
}

/** Takes the held pushes (they are sent once). */
export function takeHeld(db: Db): HeldPush[] {
  const held = getSetting<HeldPush[]>(db, HELD) ?? [];
  setSetting(db, HELD, null);
  return held;
}
