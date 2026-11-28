import { MS } from '@rusuban/shared';
import { eq } from 'drizzle-orm';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { localDayEnd, localMinutes, localParts, nextLocalTime } from '../../core/localtime.ts';
import { sendPush } from '../../core/push.ts';
import { getSetting } from '../../core/settings.ts';
import { ensureTimer } from '../../core/timers.ts';
import { onDrain, onTimer } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { briefs } from '../../db/schema.ts';
import { formatMoney } from '../money/amount.ts';
import { moneySummary } from '../money/cases.ts';
import { reportJob, retractTodaysBriefNotes } from '../notes/notes.ts';
import { getItem, openItems, pollStatuses, upcomingEvents, waitingItems } from './store.ts';

/** "₦7,353 + $1 owed to you" for the brief push. */
function moneyLine(open: Record<string, number>): string {
  const parts = Object.entries(open)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([currency, minor]) => formatMoney({ minor, currency }));
  return parts.length ? `${parts.join(' + ')} owed to you` : 'money cases open';
}

/**
 * The morning brief: Needs you · Can wait · Today · "Couldn't check X", at the owner's
 * time in the owner's timezone, with a push. Honest: a source that failed to poll is named.
 */

export { localDayEnd, nextLocalTime };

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

export interface BriefBody {
  needsYou: string[];
  canWait: number;
  today: { id: string; title: string; start: string; end?: string }[];
  couldntCheck: { source: string; reason: string }[];
  /** Open money-back cases and what they add up to, per currency (minor units). */
  money: { openCount: number; open: Record<string, number> };
  /** Mail the owner sent that nobody answered, oldest first. */
  waiting?: string[];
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
  // The brief's money line is what's owed back; charges coming show on the Money card.
  const { owedCount: openCount, open } = moneySummary(db);
  return {
    needsYou: needs.map((i) => i.id),
    canWait,
    today,
    couldntCheck,
    money: { openCount, open },
    waiting: waitingItems(db, 20).map((i) => i.id),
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
// the next wake instead of only at the next cold start.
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
  // The brief as a note in the agent thread: what needs the owner, by name, then the day.
  postBriefNote(db, body);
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
      // The owner picked this time, so it arrives even in quiet hours.
      { publicUrl: config.PUBLIC_URL, scheduled: true },
    );
    db.update(briefs).set({ pushedAt: clock.now() }).where(eq(briefs.id, row.id)).run();
  }
  return nextLocalTime(time, tz);
});

/** "2 people haven't answered you yet; the longest wait is Faith's (6 days)." */
function waitingLine(db: Db, body: BriefBody): string {
  const ids = body.waiting ?? [];
  if (!ids.length) return '';
  const oldest = getItem(db, ids[0] ?? '');
  const days = oldest ? Math.floor((clock.now() - oldest.occurredAt) / MS.day) : 0;
  const who = oldest?.sender ?? 'someone';
  return ids.length === 1
    ? `${who} hasn't answered you yet (${days} days).`
    : `${ids.length} people haven't answered you yet; the longest wait is ${who}'s (${days} days).`;
}

/** The brief's note text: what needs the owner, by name (each once), then the day. */
function briefLines(db: Db, body: BriefBody, lead = 'Good morning.'): string {
  const n = body.needsYou.length;
  // The three most urgent, each named once (three "Google: Security alert" read as one).
  const top = [
    ...new Set(
      body.needsYou
        .map((id) => getItem(db, id))
        .filter(Boolean)
        .map((i) => `${i?.sender ?? i?.source}: ${i?.title}`),
    ),
  ].slice(0, 3);
  return [
    n
      ? `${lead} ${n} thing${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} you${top.length ? `: ${top.join('; ')}` : ''}.`
      : `${lead} Nothing needs you right now.`,
    waitingLine(db, body),
    body.today.length
      ? `${body.today.length} on your calendar today, first: ${body.today[0]?.title}.`
      : 'Your calendar is clear today.',
    body.money.openCount ? `${moneyLine(body.money.open)}.` : '',
    body.couldntCheck.length
      ? `I couldn't check ${body.couldntCheck.map((c) => c.source).join(', ')}.`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function postBriefNote(db: Db, body: BriefBody, lead?: string): void {
  reportJob(db, {
    kind: 'brief',
    title: 'Morning brief',
    text: briefLines(db, body, lead),
    href: '/inbox',
    tone: body.needsYou.length ? 'needs' : 'info',
    actions: ['open'],
  });
}

/**
 * After a re-sort: if today's brief named items that no longer need the owner, its note is taken
 * back and an updated one posted, so Home never leads with a count that stopped being true.
 */
export function refreshBriefAfterResort(db: Db, fallbackTz: string): boolean {
  const { tz } = briefTimeAndZone(db, fallbackTz);
  const day = localParts(clock.now(), tz).day;
  const today = db.select().from(briefs).where(eq(briefs.day, day)).get();
  const named = ((today?.body as BriefBody | undefined)?.needsYou ?? []) as string[];
  // Gone = no longer listed under Needs you: moved, cleared, folded, hidden or snoozed.
  const visible = new Set(openItems(db, 'needs_you', 500).map((i) => i.id));
  const gone = named.filter((id) => !visible.has(id)).length;
  if (!today || !gone) return false;
  retractTodaysBriefNotes(db, clock.now() - localMinutes(clock.now(), tz) * MS.minute);
  const body = buildBrief(db, tz);
  db.update(briefs).set({ body }).where(eq(briefs.id, today.id)).run();
  appendEvent(db, GLOBAL_STREAM, 'brief', { ...today, body });
  postBriefNote(
    db,
    body,
    `Updated brief: I re-sorted your inbox, and ${gone} of this morning's items moved to Later because they didn't need you.`,
  );
  return true;
}
