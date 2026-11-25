import { desc, eq, inArray } from 'drizzle-orm';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import type { Db } from '../../db/client.ts';
import { type CallStatus, calls } from '../../db/schema.ts';

/** Phone calls (PLAN C7, S06): one row per call, from its card to its transcript. */

export type Call = typeof calls.$inferSelect;
export const LIVE: CallStatus[] = ['dialing', 'in_progress', 'processing'];

export function getCall(db: Db, id: string): Call | undefined {
  return db.select().from(calls).where(eq(calls.id, id)).get();
}

export function listCalls(db: Db, limit = 100): Call[] {
  return db.select().from(calls).orderBy(desc(calls.createdAt)).limit(limit).all();
}

export function liveCalls(db: Db): Call[] {
  return db.select().from(calls).where(inArray(calls.status, LIVE)).all();
}

export function callsForCase(db: Db, caseId: string): Call[] {
  return db
    .select()
    .from(calls)
    .where(eq(calls.caseId, caseId))
    .orderBy(desc(calls.createdAt))
    .all();
}

export function updateCall(db: Db, id: string, set: Partial<typeof calls.$inferInsert>) {
  const row = db
    .update(calls)
    .set({ ...set, updatedAt: clock.now() })
    .where(eq(calls.id, id))
    .returning()
    .get();
  if (row) appendEvent(db, GLOBAL_STREAM, 'call', row);
  return row;
}

export function insertCall(db: Db, row: typeof calls.$inferInsert): Call {
  const created = db
    .insert(calls)
    .values({ ...row, createdAt: clock.now(), updatedAt: clock.now() })
    .returning()
    .get();
  appendEvent(db, GLOBAL_STREAM, 'call', created);
  return created;
}
