import { EventEmitter } from 'node:events';
import { and, asc, desc, eq, gt, lt } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { events } from '../db/schema.ts';
import { clock } from './clock.ts';

/**
 * Append-only event log (PLAN §2.5). Every row is written to SQLite first, then announced
 * in-process; readers replay from SQLite after a `seq` and then follow the announcements, so a
 * reconnecting client never misses or repeats an event.
 */

/** The feed every paired app reads: items, approvals, jobs, activity. Chats get their own. */
export const GLOBAL_STREAM = 'global';

export interface EventRow {
  seq: number;
  stream: string;
  type: string;
  payload: unknown;
  createdAt: number;
}

const bus = new EventEmitter();
bus.setMaxListeners(0);

export function appendEvent(db: Db, stream: string, type: string, payload: unknown): EventRow {
  const row = db
    .insert(events)
    .values({ stream, type, payload, createdAt: clock.now() })
    .returning()
    .get();
  bus.emit('event', row);
  return row;
}

export function eventsAfter(db: Db, stream: string, after: number, limit: number): EventRow[] {
  return db
    .select()
    .from(events)
    .where(and(eq(events.stream, stream), gt(events.seq, after)))
    .orderBy(asc(events.seq))
    .limit(limit)
    .all();
}

/** The newest seq in a stream (0 when empty). */
export function latestSeq(db: Db, stream: string): number {
  return (
    db
      .select({ seq: events.seq })
      .from(events)
      .where(eq(events.stream, stream))
      .orderBy(desc(events.seq))
      .limit(1)
      .get()?.seq ?? 0
  );
}

/** Calls `fn` for every event appended from now on; returns the unsubscribe function. */
export function subscribe(fn: (row: EventRow) => void): () => void {
  bus.on('event', fn);
  return () => bus.off('event', fn);
}

export function pruneEvents(db: Db, olderThanMs: number): number {
  return db.delete(events).where(lt(events.createdAt, olderThanMs)).run().changes;
}

const REPLAY_PAGE = 500;

/**
 * Replays a stream after `after`, then follows it live, delivering each event exactly once and
 * in order. It subscribes before reading the backlog so nothing appended in between is lost.
 * `deliver` is awaited one event at a time. Returns a stop function.
 */
export function follow(
  db: Db,
  stream: string,
  after: number,
  deliver: (row: EventRow) => Promise<void>,
): { ready: Promise<void>; stop: () => void } {
  let last = after;
  let stopped = false;
  let chain = Promise.resolve();
  // The chain never rejects: a failed delivery (client gone) stops this follower instead of
  // leaving a rejected promise that every later event would re-throw unhandled.
  const enqueue = (row: EventRow) => {
    chain = chain
      .then(async () => {
        if (stopped || row.seq <= last) return;
        last = row.seq;
        await deliver(row);
      })
      .catch(() => {
        stopped = true;
      });
    return chain;
  };

  const pendingLive: EventRow[] = [];
  let replaying = true;
  const unsubscribe = subscribe((row) => {
    if (row.stream !== stream) return;
    if (replaying) pendingLive.push(row);
    else void enqueue(row);
  });

  const ready = (async () => {
    // A stopped follower no longer advances `last`, so the replay must end with it or it would
    // re-read the same full page forever.
    while (!stopped) {
      const page = eventsAfter(db, stream, last, REPLAY_PAGE);
      for (const row of page) await enqueue(row);
      if (page.length < REPLAY_PAGE) break;
    }
    if (stopped) return;
    // Queue every held row in one synchronous pass before any new live row can be queued, so a
    // row arriving mid-handoff can never jump ahead of an older held one (which would then be
    // skipped as already seen).
    replaying = false;
    for (const row of pendingLive.splice(0)) void enqueue(row);
    await chain;
  })();

  return {
    ready,
    stop: () => {
      stopped = true;
      unsubscribe();
    },
  };
}
