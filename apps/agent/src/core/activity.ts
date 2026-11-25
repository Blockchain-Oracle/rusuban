import { desc } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { activity, type Outcome, type StartedBy } from '../db/schema.ts';
import { clock } from './clock.ts';
import { appendEvent, GLOBAL_STREAM } from './events.ts';

export type ActivityRow = typeof activity.$inferSelect;

export interface ActivityInput {
  kind: string;
  title: string;
  startedBy: StartedBy;
  outcome?: Outcome;
  detail?: Record<string, unknown>;
  basis?: string;
  source?: string;
  jobId?: string;
  runId?: string;
  hideFromLiveView?: boolean;
}

/** Writes one activity row and announces it on the global stream (PLAN C14). */
export function recordActivity(db: Db, input: ActivityInput): ActivityRow {
  const row = db
    .insert(activity)
    .values({ ...input, at: clock.now(), detail: input.detail ?? {} })
    .returning()
    .get();
  appendEvent(db, GLOBAL_STREAM, 'activity', row);
  return row;
}

export function recentActivity(db: Db, limit: number): ActivityRow[] {
  return db.select().from(activity).orderBy(desc(activity.id)).limit(limit).all();
}
