import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { approvals } from '../../db/schema.ts';

/**
 * What a spoken turn did, said back in words: the cards it left for the owner and the threads it
 * started. Built in code from what actually happened, because a run that makes a card ends right
 * there (it waits for the owner) and never gets to say so itself — which left the voice silent
 * after "One moment" and made ElevenLabs ask again (research note, 28 Nov).
 */

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** A date's parts in the owner's timezone. */
function partsIn(at: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'long',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return {
    y: Number(p.year),
    m: Number(p.month),
    d: Number(p.day),
    h: Number(p.hour),
    min: Number(p.minute),
    weekday: String(p.weekday),
  };
}

/** "2 pm", "9:30 am". */
const spokenClock = (h: number, min: number) =>
  `${h % 12 || 12}${min ? `:${String(min).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;

/** "today at 2 pm", "tomorrow at 9:30 am", "on Wednesday at 6 pm", "on 3 December at 11 am". */
export function spokenWhen(iso: string, tz: string, now = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const a = partsIn(at, tz);
  const n = partsIn(now, tz);
  const days = Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(n.y, n.m - 1, n.d)) / 86_400_000);
  const day =
    days === 0
      ? 'today'
      : days === 1
        ? 'tomorrow'
        : days > 1 && days < 7
          ? `on ${a.weekday}`
          : `on ${a.d} ${MONTHS[a.m - 1]}`;
  return `${day} at ${spokenClock(a.h, a.min)}`;
}

/** One card in a few words: "the email to alex@gmail.com", "a calendar event today at 2 pm". */
export function spokenCard(
  kind: string,
  action: Record<string, unknown>,
  tz: string,
  now = new Date(),
): string {
  const to = (v: unknown) =>
    Array.isArray(v) ? v.map(String).join(' and ') : typeof v === 'string' ? v : '';
  switch (kind) {
    case 'email.send':
    case 'email.draft':
      return `the email to ${to(action.to) || 'them'}`;
    case 'email.reply':
    case 'agentmail.reply':
      return 'the reply';
    case 'calendar.create': {
      const when = typeof action.start === 'string' ? spokenWhen(action.start, tz, now) : '';
      return `a calendar event${when ? ` ${when}` : ''}`;
    }
    case 'calendar.move':
      return 'moving the event';
    case 'calendar.delete':
      return 'deleting the event';
    case 'calendar.decline':
      return 'declining the invitation';
    case 'call.place':
      return 'the call';
    case 'code.pr':
      return 'the pull request';
    case 'errand.plan':
      return 'the web errand';
    default:
      return 'an action';
  }
}

const joinAnd = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;

const NUMBER = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];

/**
 * The sentence after a spoken turn: "I've put two cards in your chat to approve: the email to
 * alex@gmail.com and a calendar event today at 2 pm. I've also started a thread for the
 * architect research." Empty when the turn made nothing.
 */
export function spokenOutcome(
  db: Db,
  runId: string,
  threads: string[],
  tz: string,
  now = new Date(),
): string {
  const cards = db
    .select({ kind: approvals.kind, action: approvals.action })
    .from(approvals)
    .where(and(eq(approvals.runId, runId), eq(approvals.status, 'pending')))
    .all();
  const parts: string[] = [];
  if (cards.length) {
    const n = NUMBER[cards.length] ?? String(cards.length);
    parts.push(
      `I've put ${cards.length === 1 ? 'a card' : `${n} cards`} in your chat to approve: ${joinAnd(
        cards.map((c) => spokenCard(c.kind, c.action, tz, now)),
      )}.`,
    );
  }
  if (threads.length)
    parts.push(
      `${cards.length ? "I've also started" : "I've started"} ${
        threads.length === 1 ? 'a thread' : `${NUMBER[threads.length] ?? threads.length} threads`
      } for ${joinAnd(threads)}.`,
    );
  return parts.join(' ');
}
