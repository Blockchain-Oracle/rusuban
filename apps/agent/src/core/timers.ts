import { MS } from '@rusuban/shared';
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { timers } from '../db/schema.ts';
import { clock } from './clock.ts';

/**
 * Due work lives in SQLite and rides the 5-minute tick (PLAN §2.5): one open timer per
 * (kind, ref). A handler either finishes a timer or returns its next due time (recurring).
 */

export type TimerRow = typeof timers.$inferSelect;

const openTimer = sql`done_at is null`;

/** Creates the timer if no open one exists for (kind, ref); leaves an existing one alone. */
export function ensureTimer(
  db: Db,
  t: { kind: string; ref?: string; dueAt: number; payload?: Record<string, unknown> },
): void {
  db.insert(timers)
    .values({ kind: t.kind, ref: t.ref ?? '', dueAt: t.dueAt, payload: t.payload ?? {} })
    .onConflictDoNothing()
    .run();
}

/** Creates the timer or moves the open one to a new due time. */
export function scheduleTimer(
  db: Db,
  t: { kind: string; ref?: string; dueAt: number; payload?: Record<string, unknown> },
): void {
  const payload = t.payload ?? {};
  db.insert(timers)
    .values({ kind: t.kind, ref: t.ref ?? '', dueAt: t.dueAt, payload })
    .onConflictDoUpdate({
      target: [timers.kind, timers.ref],
      targetWhere: openTimer,
      set: { dueAt: t.dueAt, payload, claimedAt: null, claimedBy: null },
    })
    .run();
}

export function claimDueTimers(db: Db, worker: string, limit: number): TimerRow[] {
  const now = clock.now();
  const due = db
    .select({ id: timers.id })
    .from(timers)
    .where(and(isNull(timers.doneAt), isNull(timers.claimedAt), lte(timers.dueAt, now)))
    .orderBy(asc(timers.dueAt))
    .limit(limit);
  return db
    .update(timers)
    .set({ claimedAt: now, claimedBy: worker })
    .where(inArray(timers.id, due))
    .returning()
    .all();
}

/** `next` set: the timer recurs at that time. Otherwise it is done. */
export function finishTimer(db: Db, id: number, next?: number): void {
  const set =
    next === undefined
      ? { doneAt: clock.now(), claimedAt: null }
      : { dueAt: next, claimedAt: null, claimedBy: null, attempts: 0, lastError: null };
  db.update(timers).set(set).where(eq(timers.id, id)).run();
}

const BACKOFF_CAP_MS = MS.hour;
const MAX_ATTEMPTS = 8;

/** Failed run: back off exponentially (1 min, 2 min, … 1 h); give up after MAX_ATTEMPTS. */
export function failTimer(db: Db, row: TimerRow, error: string): void {
  const attempts = row.attempts + 1;
  const now = clock.now();
  const giveUp = attempts >= MAX_ATTEMPTS;
  db.update(timers)
    .set({
      attempts,
      lastError: error.slice(0, 500),
      claimedAt: null,
      claimedBy: null,
      dueAt: now + Math.min(MS.minute * 2 ** (attempts - 1), BACKOFF_CAP_MS),
      ...(giveUp ? { doneAt: now } : {}),
    })
    .where(eq(timers.id, row.id))
    .run();
}

/** Ends a timer that can never run (e.g. no handler for its kind), keeping the reason. */
export function abandonTimer(db: Db, id: number, error: string): void {
  db.update(timers)
    .set({ doneAt: clock.now(), claimedAt: null, lastError: error.slice(0, 500) })
    .where(eq(timers.id, id))
    .run();
}

/** Boot recovery: claims held by a process that no longer exists go back to the queue. */
export function releaseClaims(db: Db): number {
  return db
    .update(timers)
    .set({ claimedAt: null, claimedBy: null })
    .where(and(isNull(timers.doneAt), sql`claimed_at is not null`))
    .run().changes;
}
