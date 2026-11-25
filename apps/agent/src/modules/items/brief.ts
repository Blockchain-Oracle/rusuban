import { MS } from '@rusuban/shared';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { sendPush } from '../../core/push.ts';
import { getSetting } from '../../core/settings.ts';
import { ensureTimer } from '../../core/timers.ts';
import { onTimer } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { briefs } from '../../db/schema.ts';
import { openItems, pollStatuses, upcomingEvents } from './store.ts';

/**
 * The morning brief (PLAN C1): Needs you · Can wait · Today · "Couldn't check X", at the owner's
 * time in the owner's timezone, with a push. Honest: a source that failed to poll is named.
 */

export const DEFAULT_BRIEF_TIME = '08:00';
const STALE_POLL_MS = 3 * MS.hour;
const SOURCES: Record<string, string> = {
  gmail: 'Gmail',
  calendar: 'Calendar',
  drive: 'Drive',
  agentmail: "Rusuban's inbox",
};

/** The local date ("YYYY-MM-DD") and the zone's UTC offset at an instant. */
function localParts(at: number, tz: string): { day: string; offsetMs: number } {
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

/** The next instant the wall clock in `tz` shows `hhmm` (DST shifts land within the hour). */
export function nextLocalTime(hhmm: string, tz: string, now = clock.now()): number {
  const [h = 8, m = 0] = hhmm.split(':').map(Number);
  const { offsetMs } = localParts(now, tz);
  const localNow = now + offsetMs;
  const localMidnight = localNow - (localNow % MS.day);
  let at = localMidnight + (h * 60 + m) * MS.minute - offsetMs;
  if (at <= now) at += MS.day;
  return at;
}

export interface BriefBody {
  needsYou: string[];
  canWait: number;
  today: { id: string; title: string; start: string; end?: string }[];
  couldntCheck: { source: string; reason: string }[];
}

export function buildBrief(db: Db, tz: string, now = clock.now()): BriefBody {
  const needs = openItems(db, 'needs_you', 20);
  const canWait = openItems(db, 'can_wait', 200).filter((i) => i.source !== 'calendar').length;
  const today = upcomingEvents(db, now - MS.hour, now + 24 * MS.hour).map((e) => {
    const d = e.detail as { start?: string; end?: string };
    return {
      id: e.id,
      title: e.title,
      start: d.start ?? new Date(e.occurredAt).toISOString(),
      end: d.end,
    };
  });
  const status = pollStatuses(db);
  const couldntCheck = Object.entries(SOURCES)
    .filter(
      ([key]) => status[key] && (!status[key]?.ok || now - (status[key]?.at ?? 0) > STALE_POLL_MS),
    )
    .map(([key, label]) => ({
      source: label,
      reason: status[key]?.ok ? 'not checked in the last 3 hours' : 'it failed when last checked',
    }));
  void tz;
  return { needsYou: needs.map((i) => i.id), canWait, today, couldntCheck };
}

export function briefTimeAndZone(db: Db, fallbackTz: string) {
  return {
    time: getSetting<string>(db, 'brief.time') ?? DEFAULT_BRIEF_TIME,
    tz: getSetting<string>(db, 'owner.timezone') ?? fallbackTz,
  };
}

export function ensureBriefTimer(db: Db, fallbackTz: string): void {
  const { time, tz } = briefTimeAndZone(db, fallbackTz);
  ensureTimer(db, { kind: 'brief.daily', dueAt: nextLocalTime(time, tz) });
}

onTimer('brief.daily', async (_t, { db, config }) => {
  const { time, tz } = briefTimeAndZone(db, config.OWNER_TIMEZONE);
  const body = buildBrief(db, tz);
  const day = localParts(clock.now(), tz).day;
  const row = db
    .insert(briefs)
    .values({ day, body })
    .onConflictDoUpdate({ target: briefs.day, set: { body } })
    .returning()
    .get();
  appendEvent(db, GLOBAL_STREAM, 'brief', row);
  if (config.PUBLIC_URL) {
    const n = body.needsYou.length;
    await sendPush(
      db,
      {
        title: n
          ? `${n} thing${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} you`
          : 'Nothing needs you this morning',
        body: [
          body.today.length ? `${body.today.length} on your calendar today` : 'Calendar is clear',
          body.couldntCheck.length
            ? `couldn't check ${body.couldntCheck.map((c) => c.source).join(', ')}`
            : '',
        ]
          .filter(Boolean)
          .join(' · '),
        url: '/',
      },
      { publicUrl: config.PUBLIC_URL },
    );
    db.update(briefs).set({ pushedAt: clock.now() }).run();
  }
  return nextLocalTime(time, tz);
});
