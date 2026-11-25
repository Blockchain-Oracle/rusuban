import { MS } from '@rusuban/shared';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { sendPush } from '../../core/push.ts';
import { getSetting } from '../../core/settings.ts';
import { ensureTimer } from '../../core/timers.ts';
import { onDrain, onTimer } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { briefs } from '../../db/schema.ts';
import { formatMoney } from '../money/amount.ts';
import { moneySummary } from '../money/cases.ts';
import { openItems, pollStatuses, upcomingEvents } from './store.ts';

/** "₦7,353 + $1 owed to you" for the brief push. */
function moneyLine(open: Record<string, number>): string {
  const parts = Object.entries(open)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([currency, minor]) => formatMoney({ minor, currency }));
  return parts.length ? `${parts.join(' + ')} owed to you` : 'money cases open';
}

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
  slack: 'Slack',
  box: 'Box',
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

/**
 * The instant a wall-clock time (expressed as if it were UTC) happens in `tz`. The zone's offset
 * is taken at the target itself, not at "now", so a brief across a DST change still lands at the
 * owner's 08:00 (Codex S04 #13). Two passes settle the offset next to a transition.
 */
function wallToInstant(wallMs: number, tz: string): number {
  const first = wallMs - localParts(wallMs, tz).offsetMs;
  return wallMs - localParts(first, tz).offsetMs;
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

export interface BriefBody {
  needsYou: string[];
  canWait: number;
  today: { id: string; title: string; start: string; end?: string }[];
  couldntCheck: { source: string; reason: string }[];
  /** Open money-back cases and what they add up to, per currency (minor units). */
  money: { openCount: number; open: Record<string, number> };
}

export function buildBrief(db: Db, tz: string, now = clock.now()): BriefBody {
  const needs = openItems(db, 'needs_you', 20);
  const canWait = openItems(db, 'can_wait', 200).filter((i) => i.source !== 'calendar').length;
  // "Today" is the owner's local day, not the next 24 hours.
  const today = upcomingEvents(db, now - MS.hour, localDayEnd(now, tz)).map((e) => {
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
  const { openCount, open } = moneySummary(db);
  return {
    needsYou: needs.map((i) => i.id),
    canWait,
    today,
    couldntCheck,
    money: { openCount, open },
  };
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

// Re-ensured on every drain, so a brief timer that gave up after repeated failures comes back on
// the next wake instead of only at the next cold start (Codex S04 #15).
onDrain('brief.ensure', async ({ db, config }) => {
  ensureBriefTimer(db, config.OWNER_TIMEZONE);
  return 0;
});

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
          body.money.openCount ? moneyLine(body.money.open) : '',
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
