import { MS } from '@rusuban/shared';
import type { Db } from '../db/client.ts';
import { clock } from './clock.ts';
import { getSetting } from './settings.ts';

/**
 * The owner's wall clock: routines, the brief and quiet hours are local times in the
 * owner's timezone (Settings), falling back to the installer's OWNER_TIMEZONE.
 */

let fallbackZone = 'UTC';

/** Set once at boot from the config. */
export function setFallbackZone(tz: string): void {
  fallbackZone = tz;
}

export function ownerZone(db: Db): string {
  return getSetting<string>(db, 'owner.timezone') ?? fallbackZone;
}

/** Minutes since local midnight at an instant. */
export function localMinutes(at: number, tz: string): number {
  const local = at + localParts(at, tz).offsetMs;
  return Math.floor((local % MS.day) / MS.minute);
}

/** Local weekday (0 = Sunday) at an instant. */
export function localWeekday(at: number, tz: string): number {
  const local = at + localParts(at, tz).offsetMs;
  return new Date(local).getUTCDay();
}

/** The local date ("YYYY-MM-DD") and the zone's UTC offset at an instant. */
export function localParts(at: number, tz: string): { day: string; offsetMs: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((x) => x.type === type)?.value ?? '0';
  const n = (type: string) => Number(get(type));
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    offsetMs: asUtc - Math.floor(at / 1000) * 1000,
  };
}

/**
 * The instant a wall-clock time (expressed as if it were UTC) happens in `tz`. The zone's offset
 * is taken at the target itself, not at "now", so a brief across a DST change still lands at the
 * owner's 08:00. A time the clocks skip (02:30 on a spring-forward night) moves
 * forward by the gap; a time that happens twice (fall-back) is its first occurrence.
 */
export function wallToInstant(wallMs: number, tz: string): number {
  const before = localParts(wallMs - 12 * MS.hour, tz).offsetMs;
  const after = localParts(wallMs + 12 * MS.hour, tz).offsetMs;
  const shows = (at: number) => at + localParts(at, tz).offsetMs;
  const candidates = [...new Set([wallMs - before, wallMs - after])]
    .filter((at) => shows(at) === wallMs)
    .sort((a, b) => a - b);
  // Skipped time: with the offset from before the change it reads later than asked, i.e. forward.
  return candidates[0] ?? wallMs - before;
}

/** Midnight that starts the owner's local day containing `now`, as wall-clock ms. */
function localMidnightWall(now: number, tz: string): number {
  const localNow = now + localParts(now, tz).offsetMs;
  return localNow - (localNow % MS.day);
}

/** The next instant the wall clock in `tz` shows `hhmm`. */
export function nextLocalTime(hhmm: string, tz: string, now = clock.now()): number {
  const [h = 8, m = 0] = hhmm.split(':').map(Number);
  const wall = localMidnightWall(now, tz) + (h * 60 + m) * MS.minute;
  const at = wallToInstant(wall, tz);
  return at > now ? at : wallToInstant(wall + MS.day, tz);
}

/** When the owner's local day that contains `now` ends. */
export function localDayEnd(now: number, tz: string): number {
  return wallToInstant(localMidnightWall(now, tz) + MS.day, tz);
}

/** "28 Nov 2026" in the owner's time zone: how a day reads in anything the owner sees. */
export function dayWords(db: Db, ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: ownerZone(db),
  });
}
