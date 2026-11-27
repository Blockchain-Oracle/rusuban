import { randomUUID } from 'node:crypto';
import { MS, POLL_MINUTES, ROUTINES, USAGE } from '@rusuban/shared';
import { and, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { addRoutineMessage, ensureConversation, queueRun } from '../../brain/runs.ts';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { nextLocalTime, ownerZone } from '../../core/localtime.ts';
import { sendPush } from '../../core/push.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { sourceOff } from '../../core/sources.ts';
import { finishTimer, scheduleTimer, type TimerRow } from '../../core/timers.ts';
import { onTimer, setTimerPolicy, type WorkerContext } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import {
  cases,
  type RoutineDefinition,
  routineRuns,
  routines,
  timers,
  watchers,
} from '../../db/schema.ts';
import { DEFAULT_BRIEF_TIME } from '../items/brief.ts';
import { claimLimitNotice, overLimit } from '../usage/usage.ts';
import { everyText, nextRun, scheduleText } from './schedule.ts';

/**
 * Routines: one list of everything that runs on its own. The brief and the checks are
 * built in (switch, interval or time, Run now, history, Edit with Undo); the owner's own routines
 * ("every Friday at 5pm, tell me what money came back") run their words as a chat that only
 * reports (`tell`) or may propose actions (`act`, every action still asks); watchers and
 * follow-ups are listed beside them.
 */

export interface SystemRoutine {
  kind: string;
  title: string;
  what: string;
  source?: string;
  /** Default minutes between checks, when the owner may change the interval. */
  defaultEvery?: number;
  editable: 'time' | 'interval' | null;
}

export const SYSTEM_ROUTINES: SystemRoutine[] = [
  {
    kind: 'brief.daily',
    title: 'Morning brief',
    what: 'Tells you what needs you, what can wait and what is on today',
    editable: 'time',
  },
  {
    kind: 'poll.gmail',
    title: 'Check Gmail',
    what: 'Looks for new mail that needs you',
    source: 'gmail',
    defaultEvery: POLL_MINUTES.gmail,
    editable: 'interval',
  },
  {
    kind: 'poll.calendar',
    title: 'Check Calendar',
    what: 'Looks for invitations and changes',
    source: 'calendar',
    defaultEvery: POLL_MINUTES.calendar,
    editable: 'interval',
  },
  {
    kind: 'poll.drive',
    title: 'Check Drive',
    what: 'Looks for files shared with you that changed',
    source: 'drive',
    defaultEvery: POLL_MINUTES.drive,
    editable: 'interval',
  },
  {
    kind: 'poll.slack',
    title: 'Check Slack',
    what: 'Looks for mentions and messages to you',
    source: 'slack',
    defaultEvery: POLL_MINUTES.slack,
    editable: 'interval',
  },
  {
    kind: 'poll.box',
    title: 'Check Box',
    what: 'Looks for files other people changed',
    source: 'box',
    defaultEvery: POLL_MINUTES.box,
    editable: 'interval',
  },
  {
    kind: 'poll.agentmail',
    title: "Check Rusuban's inbox",
    what: "Reads mail sent to Rusuban's own address",
    source: 'agentmail',
    defaultEvery: POLL_MINUTES.agentmail,
    editable: 'interval',
  },
  {
    kind: 'money.scan',
    title: 'Look for money owed',
    what: 'Reads receipts, renewals and refunds in Gmail',
    source: 'gmail',
    editable: null,
  },
  {
    kind: 'payments.scan',
    title: 'Keep your payments',
    what: 'Reads receipts, charges, failed payments and renewals in Gmail',
    source: 'gmail',
    editable: null,
  },
];
const SYSTEM_BY_KIND = new Map(SYSTEM_ROUTINES.map((r) => [r.kind, r]));

/** Timer kinds whose runs are history worth showing. */
const HISTORY_KINDS =
  /^(poll\.|brief\.daily$|money\.scan$|payments\.scan$|watcher\.check$|routine\.run$|case\.chase$)/;
/** Drain steps that use models in the background: paused over the monthly limit too. */
const BACKGROUND_STEPS = new Set(['triage', 'prep', 'money.evidence', 'visitors']);
/** Work nobody is waiting on: paused when the monthly limit is reached. */
const BACKGROUND_KINDS =
  /^(poll\.|brief\.daily$|money\.scan$|payments\.scan$|watcher\.check$|routine\.run$)/;

export const timerKey = (t: { kind: string; ref: string }) =>
  t.ref ? `${t.kind}:${t.ref}` : t.kind;

// ── Built-in routines: the owner's switch, interval or time ────────────────────

interface Override {
  enabled?: boolean;
  everyMinutes?: number;
  previous?: { enabled?: boolean; everyMinutes?: number; time?: string };
}

const overrideKey = (kind: string) => `routine.${kind}`;

function override(db: Db, kind: string): Override {
  return getSetting<Override>(db, overrideKey(kind)) ?? {};
}

export function systemEnabled(db: Db, kind: string): boolean {
  return override(db, kind).enabled !== false;
}

function briefTime(db: Db): string {
  return getSetting<string>(db, 'brief.time') ?? DEFAULT_BRIEF_TIME;
}

function everyMinutes(db: Db, r: SystemRoutine): number | undefined {
  return override(db, r.kind).everyMinutes ?? r.defaultEvery;
}

/** Re-times the open timer after a change (switching on runs a check at once). */
function retime(db: Db, kind: string): void {
  const now = clock.now();
  if (kind === 'brief.daily') {
    scheduleTimer(db, { kind, dueAt: nextLocalTime(briefTime(db), ownerZone(db), now) });
    return;
  }
  scheduleTimer(db, { kind, dueAt: now });
}

export function updateSystemRoutine(
  db: Db,
  kind: string,
  change: { enabled?: boolean; everyMinutes?: number; time?: string },
): boolean {
  const r = SYSTEM_BY_KIND.get(kind);
  if (!r) return false;
  const cur = override(db, kind);
  const next: Override = {
    ...cur,
    previous: {
      enabled: cur.enabled ?? true,
      everyMinutes: cur.everyMinutes ?? r.defaultEvery,
      ...(r.editable === 'time' ? { time: briefTime(db) } : {}),
    },
  };
  if (change.enabled !== undefined) next.enabled = change.enabled;
  if (change.everyMinutes !== undefined && r.editable === 'interval')
    next.everyMinutes = Math.min(
      ROUTINES.maxEveryMinutes,
      Math.max(ROUTINES.minEveryMinutes, Math.round(change.everyMinutes)),
    );
  if (change.time !== undefined && r.editable === 'time') setSetting(db, 'brief.time', change.time);
  setSetting(db, overrideKey(kind), next);
  retime(db, kind);
  announce(db, kind);
  recordActivity(db, {
    kind: 'routine_changed',
    title: `Changed "${r.title}"`,
    startedBy: 'you',
    outcome: 'done',
    detail: { routine: kind, change },
  });
  return true;
}

export function undoSystemRoutine(db: Db, kind: string): boolean {
  const r = SYSTEM_BY_KIND.get(kind);
  const cur = override(db, kind);
  if (!r || !cur.previous) return false;
  const prev = cur.previous;
  if (prev.time) setSetting(db, 'brief.time', prev.time);
  setSetting(db, overrideKey(kind), {
    enabled: prev.enabled,
    everyMinutes: prev.everyMinutes,
  } satisfies Override);
  retime(db, kind);
  announce(db, kind);
  recordActivity(db, {
    kind: 'routine_changed',
    title: `Undid the change to "${r.title}"`,
    startedBy: 'you',
    outcome: 'done',
    detail: { routine: kind, undo: true },
  });
  return true;
}

// ── The owner's own routines ───────────────────────────────────────────────────

export type RoutineRow = typeof routines.$inferSelect;

function announce(db: Db, key: string): void {
  appendEvent(db, GLOBAL_STREAM, 'routine', { key });
}

export function getRoutine(db: Db, id: string): RoutineRow | undefined {
  return db
    .select()
    .from(routines)
    .where(and(eq(routines.id, id), isNull(routines.deletedAt)))
    .get();
}

function schedule(db: Db, r: RoutineRow): void {
  if (!r.enabled) {
    closeTimer(db, 'routine.run', r.id);
    return;
  }
  const at = nextRun(r.definition.schedule, ownerZone(db));
  if (r.definition.until && at > r.definition.until) {
    closeTimer(db, 'routine.run', r.id);
    return;
  }
  scheduleTimer(db, { kind: 'routine.run', ref: r.id, dueAt: at });
}

function closeTimer(db: Db, kind: string, ref: string): void {
  const open = db
    .select()
    .from(timers)
    .where(and(eq(timers.kind, kind), eq(timers.ref, ref), isNull(timers.doneAt)))
    .get();
  if (open) finishTimer(db, open.id);
}

export function createRoutine(
  db: Db,
  definition: RoutineDefinition,
  startedBy: 'you' | 'nobody',
  basis?: string,
): RoutineRow {
  const id = randomUUID();
  const conversationId = ensureConversation(db, undefined, definition.title);
  const row = db
    .insert(routines)
    .values({ id, definition, conversationId, updatedAt: clock.now() })
    .returning()
    .get();
  schedule(db, row);
  announce(db, `routine:${id}`);
  recordActivity(db, {
    kind: 'routine_created',
    title: `New routine: ${definition.title}`,
    startedBy,
    outcome: 'done',
    basis,
    detail: { routineId: id, schedule: scheduleText(definition.schedule), does: definition.does },
  });
  return row;
}

export function updateRoutine(
  db: Db,
  id: string,
  definition: RoutineDefinition,
): RoutineRow | null {
  const cur = getRoutine(db, id);
  if (!cur) return null;
  const row = db
    .update(routines)
    .set({ definition, previous: cur.definition, updatedAt: clock.now() })
    .where(eq(routines.id, id))
    .returning()
    .get();
  schedule(db, row);
  announce(db, `routine:${id}`);
  recordActivity(db, {
    kind: 'routine_changed',
    title: `Changed the routine "${definition.title}"`,
    startedBy: 'you',
    outcome: 'done',
    detail: { routineId: id },
  });
  return row;
}

export function undoRoutine(db: Db, id: string): RoutineRow | null {
  const cur = getRoutine(db, id);
  if (!cur?.previous) return null;
  const row = db
    .update(routines)
    .set({ definition: cur.previous, previous: cur.definition, updatedAt: clock.now() })
    .where(eq(routines.id, id))
    .returning()
    .get();
  schedule(db, row);
  announce(db, `routine:${id}`);
  recordActivity(db, {
    kind: 'routine_changed',
    title: `Undid the change to "${row.definition.title}"`,
    startedBy: 'you',
    outcome: 'done',
    detail: { routineId: id, undo: true },
  });
  return row;
}

export function setRoutineEnabled(db: Db, id: string, enabled: boolean): RoutineRow | null {
  if (!getRoutine(db, id)) return null;
  const row = db
    .update(routines)
    .set({ enabled, updatedAt: clock.now() })
    .where(eq(routines.id, id))
    .returning()
    .get();
  schedule(db, row);
  announce(db, `routine:${id}`);
  return row;
}

export function deleteRoutine(db: Db, id: string): boolean {
  const cur = getRoutine(db, id);
  if (!cur) return false;
  db.update(routines).set({ deletedAt: clock.now() }).where(eq(routines.id, id)).run();
  closeTimer(db, 'routine.run', id);
  announce(db, `routine:${id}`);
  recordActivity(db, {
    kind: 'routine_deleted',
    title: `Deleted the routine "${cur.definition.title}"`,
    startedBy: 'you',
    outcome: 'done',
    detail: { routineId: id },
  });
  return true;
}

// ── Run now and history ────────────────────────────────────────────────────────

/** Runs the owner started by hand: they go ahead even past the monthly limit. */
const manual = new Set<string>();

/** Parses a routine key into its timer (kind, ref), or null for a key that runs nothing. */
export function timerFor(db: Db, key: string): { kind: string; ref: string } | null {
  if (SYSTEM_BY_KIND.has(key)) return { kind: key, ref: '' };
  const [prefix, ref] = key.split(/:(.*)/s);
  if (!ref) return null;
  if (prefix === 'routine' && getRoutine(db, ref)) return { kind: 'routine.run', ref };
  if (prefix === 'watcher' && db.select().from(watchers).where(eq(watchers.id, ref)).get())
    return { kind: 'watcher.check', ref };
  return null;
}

export function runNow(db: Db, key: string): boolean {
  const t = timerFor(db, key);
  if (!t) return false;
  manual.add(timerKey(t));
  scheduleTimer(db, { ...t, dueAt: clock.now() });
  return true;
}

export function routineHistory(db: Db, key: string, limit = ROUTINES.historyKept) {
  const t = timerFor(db, key);
  const k = t ? timerKey(t) : key;
  return db
    .select()
    .from(routineRuns)
    .where(eq(routineRuns.key, k))
    .orderBy(desc(routineRuns.id))
    .limit(limit)
    .all();
}

function recordRun(
  db: Db,
  timer: TimerRow,
  outcome: 'ok' | 'failed' | 'skipped',
  ms: number,
  note: string | null,
): void {
  if (!HISTORY_KINDS.test(timer.kind)) return;
  const key = timerKey(timer);
  db.insert(routineRuns).values({ key, outcome, ms, note, at: clock.now() }).run();
  const keep = db
    .select({ id: routineRuns.id })
    .from(routineRuns)
    .where(eq(routineRuns.key, key))
    .orderBy(desc(routineRuns.id))
    .limit(ROUTINES.historyKept);
  db.delete(routineRuns)
    .where(and(eq(routineRuns.key, key), notInArray(routineRuns.id, keep)))
    .run();
}

// ── The policy the worker asks before and after each timer ────────────────────

/** When a skipped timer should look again: its own next time where it has one. */
function laterFor(db: Db, timer: TimerRow, fallbackMs: number): number {
  const now = clock.now();
  if (timer.kind === 'brief.daily') return nextLocalTime(briefTime(db), ownerZone(db), now);
  if (timer.kind === 'routine.run') {
    const r = getRoutine(db, timer.ref);
    if (r) return nextRun(r.definition.schedule, ownerZone(db), now);
  }
  return now + fallbackMs;
}

export function installRoutinePolicy(config: Config): void {
  setTimerPolicy({
    skip(timer, { db }) {
      const key = timerKey(timer);
      // A routine run started by hand is let through here and used up by its handler, which
      // also runs it once when the routine is switched off.
      const byHand = timer.kind === 'routine.run' ? manual.has(key) : manual.delete(key);
      const sys = SYSTEM_BY_KIND.get(timer.kind);
      if (sys && !byHand) {
        if (!systemEnabled(db, sys.kind))
          return { reason: 'Switched off', next: laterFor(db, timer, ROUTINES.offRetryMs) };
      }
      if (sys?.source && sourceOff(db, sys.source))
        return { reason: 'Disconnected', next: laterFor(db, timer, ROUTINES.offRetryMs) };
      if (!byHand && BACKGROUND_KINDS.test(timer.kind) && overLimit(db)) {
        if (claimLimitNotice(db)) {
          recordActivity(db, {
            kind: 'usage_limit',
            title: 'Monthly limit reached: checks, watchers and routines are paused',
            startedBy: 'system',
            outcome: 'info',
          });
          if (config.PUBLIC_URL)
            void sendPush(
              db,
              {
                title: 'Monthly limit reached',
                body: 'Background checks are paused. Raise the limit in Usage to resume.',
                url: '/you/usage',
              },
              { publicUrl: config.PUBLIC_URL },
            ).catch(() => {});
        }
        return {
          reason: 'Paused: monthly limit reached',
          next: laterFor(db, timer, USAGE.pausedRetryMs),
        };
      }
      return null;
    },
    skipStep(name, { db }) {
      return BACKGROUND_STEPS.has(name) && overLimit(db);
    },
    adjustNext(timer, next, { db }) {
      const sys = SYSTEM_BY_KIND.get(timer.kind);
      if (next === undefined || sys?.editable !== 'interval') return next;
      const every = override(db, sys.kind).everyMinutes;
      return every ? clock.now() + every * MS.minute : next;
    },
    record(timer, outcome, ms, note, { db }) {
      recordRun(db, timer, outcome, ms, note);
    },
  });
}

// ── Running the owner's routine ────────────────────────────────────────────────

onTimer('routine.run', async (timer, ctx: WorkerContext) => {
  const { db } = ctx;
  const byHand = manual.delete(timerKey(timer));
  const r = getRoutine(db, timer.ref);
  if (!r || (!r.enabled && !byHand)) return undefined;
  const now = clock.now();
  const def = r.definition;
  if (!byHand && def.until && now > def.until) {
    setRoutineEnabled(db, r.id, false);
    return undefined;
  }
  ensureConversation(db, r.conversationId, def.title);
  addRoutineMessage(db, r.conversationId, {
    routineId: r.id,
    text: def.prompt,
    does: def.does,
    byHand,
  });
  const run = queueRun(db, r.conversationId, 'routine');
  recordActivity(db, {
    kind: 'routine_ran',
    title: `Routine: ${def.title}`,
    startedBy: 'routine',
    outcome: 'done',
    basis: def.prompt,
    runId: run.id,
    detail: { routineId: r.id, does: def.does },
  });
  // Switched off and run by hand: once, no next time.
  if (!r.enabled) return undefined;
  const next = nextRun(def.schedule, ownerZone(db), now);
  return def.until && next > def.until ? undefined : next;
});

// ── The list the Routines screen shows ─────────────────────────────────────────

export interface RoutineView {
  key: string;
  group: 'brief' | 'checks' | 'yours' | 'watchers' | 'followups';
  title: string;
  what: string;
  starts: string;
  does: 'tell' | 'act' | 'check';
  until: number | null;
  enabled: boolean;
  /** Only the switch/interval/time applies (built-in), the full editor (yours), or a link. */
  edit: 'time' | 'interval' | 'switch' | 'full' | 'link';
  everyMinutes?: number;
  time?: string;
  canUndo: boolean;
  source?: string;
  href?: string;
  nextRunAt: number | null;
  lastRun: { at: number; outcome: string; note: string | null } | null;
  definition?: RoutineDefinition;
}

export function listRoutines(db: Db): RoutineView[] {
  const open = db
    .select({ kind: timers.kind, ref: timers.ref, dueAt: timers.dueAt })
    .from(timers)
    .where(isNull(timers.doneAt))
    .all();
  const due = new Map(open.map((t) => [timerKey(t), t.dueAt]));
  const lastRuns = new Map(
    db
      .select({
        key: routineRuns.key,
        at: routineRuns.at,
        outcome: routineRuns.outcome,
        note: routineRuns.note,
      })
      .from(routineRuns)
      .where(sql`${routineRuns.id} in (select max(id) from routine_runs group by key)`)
      .all()
      .map((r) => [r.key, { at: r.at, outcome: r.outcome, note: r.note }]),
  );
  const last = (key: string) => lastRuns.get(key) ?? null;

  const out: RoutineView[] = [];
  for (const r of SYSTEM_ROUTINES) {
    const enabled = systemEnabled(db, r.kind);
    const off = r.source ? sourceOff(db, r.source) : false;
    const every = everyMinutes(db, r);
    out.push({
      key: r.kind,
      group: r.kind === 'brief.daily' ? 'brief' : 'checks',
      title: r.title,
      what: off ? `${r.what} (disconnected)` : r.what,
      starts:
        r.kind === 'brief.daily'
          ? `${briefTime(db)} every day`
          : every
            ? everyText(every)
            : 'every few hours',
      does: r.kind === 'brief.daily' ? 'tell' : 'check',
      until: null,
      enabled: enabled && !off,
      edit: r.editable === 'time' ? 'time' : r.editable === 'interval' ? 'interval' : 'switch',
      everyMinutes: every,
      time: r.kind === 'brief.daily' ? briefTime(db) : undefined,
      canUndo: Boolean(override(db, r.kind).previous),
      source: r.source,
      nextRunAt: enabled && !off ? (due.get(r.kind) ?? null) : null,
      lastRun: last(r.kind),
    });
  }
  const mine = db
    .select()
    .from(routines)
    .where(isNull(routines.deletedAt))
    .orderBy(desc(routines.createdAt))
    .all();
  for (const r of mine) {
    const key = `routine.run:${r.id}`;
    out.push({
      key: `routine:${r.id}`,
      group: 'yours',
      title: r.definition.title,
      what: r.definition.prompt,
      starts: scheduleText(r.definition.schedule),
      does: r.definition.does,
      until: r.definition.until,
      enabled: r.enabled,
      edit: 'full',
      canUndo: Boolean(r.previous),
      href: `/chat/${r.conversationId}`,
      nextRunAt: r.enabled ? (due.get(key) ?? null) : null,
      lastRun: last(key),
      definition: r.definition,
    });
  }
  const live = db
    .select()
    .from(watchers)
    .where(inArray(watchers.status, ['active', 'paused']))
    .orderBy(desc(watchers.createdAt))
    .all();
  for (const w of live) {
    const key = `watcher.check:${w.id}`;
    out.push({
      key: `watcher:${w.id}`,
      group: 'watchers',
      title: w.title ?? w.domain,
      what: w.want,
      starts: everyText(w.cadenceMinutes),
      does: 'check',
      until: null,
      enabled: w.status === 'active',
      edit: 'link',
      canUndo: false,
      href: `/watcher/${w.id}`,
      nextRunAt: w.status === 'active' ? (due.get(key) ?? null) : null,
      lastRun: last(key),
    });
  }
  const chases = db
    .select({ id: cases.id, merchant: cases.merchant, at: cases.nextChaseAt })
    .from(cases)
    .where(sql`${cases.nextChaseAt} is not null and ${cases.stage} not in ('resolved','dismissed')`)
    .all();
  for (const c of chases) {
    out.push({
      key: `case:${c.id}`,
      group: 'followups',
      title: `Follow up with ${c.merchant}`,
      what: 'If they have not answered, drafts a follow-up for your OK',
      starts: 'once',
      does: 'act',
      until: null,
      enabled: true,
      edit: 'link',
      canUndo: false,
      href: `/case/${c.id}`,
      nextRunAt: c.at,
      lastRun: last(`case.chase:${c.id}`),
    });
  }
  return out;
}

/** After a timezone change: the brief and every routine move to the new wall clock. */
export function rescheduleAll(db: Db): void {
  scheduleTimer(db, {
    kind: 'brief.daily',
    dueAt: nextLocalTime(briefTime(db), ownerZone(db), clock.now()),
  });
  for (const r of db.select().from(routines).where(isNull(routines.deletedAt)).all())
    schedule(db, r);
}
