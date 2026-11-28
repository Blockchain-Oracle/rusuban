/**
 * What a call agreed, read by code from what the caller reported (ElevenLabs data collection).
 * A time becomes a calendar card only when code can tie it to the words said on the call: the
 * weekday, the day of the month and the hour in those words must match the time the caller
 * wrote down, in the owner's timezone, after the call and within the next 90 days. Anything
 * vaguer ("next Thursday afternoon") is asked about in the thread instead of guessed.
 */

export const RESULT_KINDS = [
  'appointment_booked',
  'delivery_scheduled',
  'callback_promised',
  'refund_agreed',
  'credit_agreed',
  'cancelled',
  'info_only',
  'refused',
  'voicemail_or_no_answer',
] as const;
export type ResultKind = (typeof RESULT_KINDS)[number];

/** The time kinds that belong on a calendar. */
const TIMED: ResultKind[] = ['appointment_booked', 'delivery_scheduled', 'callback_promised'];
const DEFAULT_MINUTES: Partial<Record<ResultKind, number>> = {
  appointment_booked: 30,
  delivery_scheduled: 120,
  callback_promised: 15,
};
const HORIZON_MS = 90 * 86_400_000;

export interface Facts {
  result: ResultKind | null;
  saidAs: string | null;
  startIso: string | null;
  minutes: number | null;
  location: string | null;
  reference: string | null;
  ownerAction: string | null;
  contactName: string | null;
  contactEmail: string | null;
  refundAmount: string | null;
  refundTimeline: string | null;
  outcome: string | null;
}

export type Agreement =
  | { kind: 'time'; facts: Facts; start: string; end: string }
  | { kind: 'unclear_time'; facts: Facts }
  | { kind: 'refund'; facts: Facts }
  | { kind: 'contact'; facts: Facts }
  | { kind: 'no_answer'; facts: Facts }
  | { kind: 'refused'; facts: Facts }
  | { kind: 'other'; facts: Facts };

const text = (o: Record<string, unknown>, k: string): string | null => {
  const v = (o[k] as { value?: unknown } | undefined)?.value;
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s && !/^(none|null|n\/a|unknown|-)$/i.test(s) ? s.slice(0, 400) : null;
};

/** The caller's report, as plain facts. */
export function factsOf(outcome: Record<string, unknown>): Facts {
  const result = text(outcome, 'result_kind');
  const minutes = Number(text(outcome, 'duration_minutes'));
  const email = text(outcome, 'contact_email');
  return {
    result: RESULT_KINDS.includes(result as ResultKind) ? (result as ResultKind) : null,
    saidAs: text(outcome, 'agreed_when_said'),
    startIso: text(outcome, 'agreed_start_iso'),
    minutes: Number.isFinite(minutes) && minutes > 0 && minutes <= 12 * 60 ? minutes : null,
    location: text(outcome, 'location'),
    reference: text(outcome, 'reference'),
    ownerAction: text(outcome, 'owner_action'),
    contactName: text(outcome, 'contact_name'),
    contactEmail: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.toLowerCase() : null,
    refundAmount: text(outcome, 'refund_amount') ?? text(outcome, 'amount'),
    refundTimeline: text(outcome, 'refund_timeline'),
    outcome: text(outcome, 'outcome'),
  };
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** The weekday, day of month, hour and minute of an instant on the owner's clock. */
function local(at: Date, tz: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    weekday: String(parts.weekday).toLowerCase(),
    day: Number(parts.day),
    month: String(parts.month).toLowerCase(),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
  };
}

/**
 * Whether the words said and the written-down time are the same moment: every weekday, day of
 * the month and clock time the words name must match it, and the words must name the hour
 * ("soon" or "Thursday afternoon" can't put an event at 3 pm).
 */
export function wordsMatch(saidAs: string, at: Date, tz: string): boolean {
  const said = saidAs.toLowerCase();
  const l = local(at, tz);
  let named = 0;
  const day = WEEKDAYS.find((d) => new RegExp(`\\b${d}\\b`).test(said));
  if (day) {
    named++;
    if (day !== l.weekday) return false;
  }
  const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
  // A month the words name must be the month written down ("January 3" is not December 3).
  const month = new RegExp(`\\b(${MONTH})\\b`).exec(said)?.[1];
  if (month) {
    named++;
    if (!l.month.startsWith(month.slice(0, 3))) return false;
  }
  const ordinal =
    /\b(\d{1,2})(st|nd|rd|th)\b/.exec(said) ??
    new RegExp(`\\b(\\d{1,2})\\s+(?:of\\s+)?${MONTH}\\b`).exec(said) ??
    new RegExp(`\\b${MONTH}\\s+(\\d{1,2})\\b(?![:.]\\d)`).exec(said) ??
    /\bthe (\d{1,2})\b(?![:.]\d)/.exec(said);
  if (ordinal) {
    named++;
    if (Number(ordinal[1]) !== l.day) return false;
  }
  const clockTime =
    /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/.exec(said) ??
    /\b([01]?\d|2[0-3])[:.](\d{2})\b/.exec(said);
  let hourNamed = false;
  if (clockTime) {
    named++;
    hourNamed = true;
    let h = Number(clockTime[1]);
    const m = clockTime[2] ? Number(clockTime[2]) : 0;
    const half = clockTime[3]?.replace(/\./g, '');
    if (half === 'pm' && h < 12) h += 12;
    if (half === 'am' && h === 12) h = 0;
    if (h !== l.hour || m !== l.minute) return false;
  } else if (/\bnoon\b|\bmidday\b/.test(said)) {
    named++;
    hourNamed = true;
    if (l.hour !== 12 || l.minute !== 0) return false;
  }
  // A day with no hour ("Thursday afternoon") doesn't say when to be there.
  return named > 0 && hourNamed;
}

export function resolveAgreement(
  outcome: Record<string, unknown>,
  ctx: { callAt: number; tz: string },
): Agreement {
  const facts = factsOf(outcome);
  const r = facts.result;
  if (r === 'voicemail_or_no_answer') return { kind: 'no_answer', facts };
  if (r === 'refused') return { kind: 'refused', facts };
  if (r && TIMED.includes(r)) {
    const start = facts.startIso ? new Date(facts.startIso) : null;
    const ok =
      start &&
      !Number.isNaN(start.getTime()) &&
      // A real offset, so "3 pm" isn't read in the wrong timezone.
      /([+-]\d{2}:?\d{2}|Z)$/.test(facts.startIso ?? '') &&
      start.getTime() > ctx.callAt - 3_600_000 &&
      start.getTime() < ctx.callAt + HORIZON_MS &&
      facts.saidAs &&
      wordsMatch(facts.saidAs, start, ctx.tz);
    if (!ok || !start) return { kind: 'unclear_time', facts };
    const minutes = facts.minutes ?? DEFAULT_MINUTES[r] ?? 30;
    return {
      kind: 'time',
      facts,
      start: start.toISOString(),
      end: new Date(start.getTime() + minutes * 60_000).toISOString(),
    };
  }
  if (r === 'refund_agreed' || r === 'credit_agreed') return { kind: 'refund', facts };
  if (facts.contactEmail) return { kind: 'contact', facts };
  return { kind: 'other', facts };
}
