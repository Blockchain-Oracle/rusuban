import { and, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import type { Db } from '../../db/client.ts';
import { type ItemSource, items } from '../../db/schema.ts';

/** Needs-you items (PLAN C2): one row per source thing, deduped on (source, external id). */

export type Item = typeof items.$inferSelect;
export type NewItem = Omit<typeof items.$inferInsert, 'id'>;

export const itemId = (source: ItemSource, externalId: string) => `${source}:${externalId}`;

/**
 * Inserts a new item; an existing one is left alone unless `refresh` (calendar events change),
 * which updates its fields and merges its detail.
 */
export function upsertItem(db: Db, item: NewItem, refresh = false): boolean {
  const id = itemId(item.source, item.externalId);
  const q = db.insert(items).values({ ...item, id });
  const res = refresh
    ? q
        .onConflictDoUpdate({
          target: items.id,
          set: {
            title: item.title,
            occurredAt: item.occurredAt,
            // Merge, so what the agent added to an event (its prep) survives the next poll.
            detail: sql`json_patch(${items.detail}, ${JSON.stringify(item.detail ?? {})})`,
            url: item.url,
          },
        })
        .run()
    : q.onConflictDoNothing().run();
  return res.changes > 0;
}

/** Open items in a bucket, newest first, skipping hidden and snoozed ones. */
export function openItems(db: Db, bucket: Item['bucket'], limit = 50): Item[] {
  const now = clock.now();
  return db
    .select()
    .from(items)
    .where(
      and(
        eq(items.bucket, bucket),
        or(
          eq(items.status, 'open'),
          and(eq(items.status, 'snoozed'), lte(items.snoozedUntil, now)),
          and(eq(items.status, 'hidden'), lte(items.hiddenUntil, now)),
        ),
      ),
    )
    .orderBy(desc(items.urgency), desc(items.occurredAt))
    .limit(limit)
    .all();
}

export function upcomingEvents(db: Db, fromMs: number, toMs: number): Item[] {
  return db
    .select()
    .from(items)
    .where(
      and(
        eq(items.source, 'calendar'),
        eq(items.status, 'open'),
        gt(items.occurredAt, fromMs),
        lte(items.occurredAt, toMs),
      ),
    )
    .orderBy(items.occurredAt)
    .all();
}

/** How many items are still waiting for triage (First day shows "still reading"). */
export function pendingCount(db: Db): number {
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(items)
      .where(and(eq(items.bucket, 'pending'), eq(items.status, 'open')))
      .get()?.n ?? 0
  );
}

export function getItem(db: Db, id: string): Item | undefined {
  return db.select().from(items).where(eq(items.id, id)).get();
}

export function setItemState(
  db: Db,
  id: string,
  state: {
    status?: Item['status'];
    bucket?: Item['bucket'];
    hiddenUntil?: number | null;
    snoozedUntil?: number | null;
  },
): Item | undefined {
  const row = db.update(items).set(state).where(eq(items.id, id)).returning().get();
  if (row) appendEvent(db, GLOBAL_STREAM, 'item', row);
  return row;
}

export function pendingTriage(db: Db, limit: number): Item[] {
  return db
    .select()
    .from(items)
    .where(and(eq(items.bucket, 'pending'), lte(items.triageAttempts, 2), isNull(items.triagedAt)))
    .orderBy(desc(items.occurredAt))
    .limit(limit)
    .all();
}

export function bumpTriageAttempt(db: Db, id: string): void {
  db.update(items)
    .set({ triageAttempts: sql`${items.triageAttempts} + 1` })
    .where(eq(items.id, id))
    .run();
}

// ── Source health: what the brief reports as "couldn't check" (PLAN C1) ──────

export interface PollStatus {
  at: number;
  ok: boolean;
  reason?: string;
}

export function markPoll(db: Db, source: string, ok: boolean, reason?: string): void {
  const all = getSetting<Record<string, PollStatus>>(db, 'poll.status') ?? {};
  all[source] = { at: clock.now(), ok, ...(reason ? { reason: reason.slice(0, 200) } : {}) };
  setSetting(db, 'poll.status', all);
}

export function pollStatuses(db: Db): Record<string, PollStatus> {
  return getSetting<Record<string, PollStatus>>(db, 'poll.status') ?? {};
}
