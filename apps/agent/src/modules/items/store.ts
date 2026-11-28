import { and, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { offNow } from '../../core/sources.ts';
import type { Db } from '../../db/client.ts';
import { type ItemSource, items } from '../../db/schema.ts';

/** Needs-you items: one row per source thing, deduped on (source, external id). */

export type Item = typeof items.$inferSelect;
export type NewItem = Omit<typeof items.$inferInsert, 'id'>;

export const itemId = (source: ItemSource, externalId: string) => `${source}:${externalId}`;

/**
 * Inserts a new item; an existing one is left alone unless `refresh` (calendar events change),
 * which updates its fields and merges its detail.
 */
export function upsertItem(db: Db, item: NewItem, refresh = false): boolean {
  // A source disconnected while its check was running keeps nothing.
  if (offNow(item.source)) return false;
  const id = itemId(item.source, item.externalId);
  const q = db.insert(items).values({ ...item, id });
  const incomingStatus = item.status ?? 'open';
  const incomingBucket = item.bucket ?? 'pending';
  // In an UPDATE, SQLite reads every column below as it was before the update.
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
            // The provider's lifecycle wins: cancelled → done; an event that had vanished and is
            // back reopens; the owner's own hide, snooze or done stay.
            status: sql`case when ${incomingStatus} = 'done' then 'done'
              when ${items.status} = 'done' and json_extract(${items.detail}, '$.gone') = 1 then 'open'
              else ${items.status} end`,
            // An invite answered elsewhere no longer needs the owner; a new invite gets triaged.
            bucket: sql`case when ${incomingBucket} = 'can_wait' and ${items.bucket} in ('pending', 'needs_you') then 'can_wait'
              when ${incomingBucket} = 'pending' and ${items.bucket} = 'can_wait' then 'pending'
              else ${items.bucket} end`,
            triagedAt: sql`case when ${incomingBucket} = 'pending' and ${items.bucket} = 'can_wait' then null else ${items.triagedAt} end`,
          },
        })
        .run()
    : q.onConflictDoNothing().run();
  return res.changes > 0;
}

/**
 * Calendar items in a window that the provider no longer returns (cancelled, deleted or moved
 * out) are closed and marked "gone", so they reopen if they come back.
 */
export function markVanished(db: Db, seen: Set<string>, fromMs: number, toMs: number): number {
  let n = 0;
  for (const e of upcomingEvents(db, fromMs, toMs)) {
    if (seen.has(e.externalId)) continue;
    const row = db
      .update(items)
      .set({ status: 'done', detail: sql`json_set(${items.detail}, '$.gone', 1)` })
      .where(eq(items.id, e.id))
      .returning()
      .get();
    if (row) appendEvent(db, GLOBAL_STREAM, 'item', row);
    n++;
  }
  return n;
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
        // Mail the owner is waiting on has its own tab.
        sql`coalesce(json_extract(${items.detail}, '$.waiting'), 0) = 0`,
      ),
    )
    .orderBy(desc(items.urgency), desc(items.occurredAt))
    .limit(limit)
    .all();
}

/** Mail the owner sent that nobody answered yet, oldest first (Inbox → Waiting). */
export function waitingItems(db: Db, limit = 50): Item[] {
  return db
    .select()
    .from(items)
    .where(
      and(
        eq(items.status, 'open'),
        sql`coalesce(json_extract(${items.detail}, '$.waiting'), 0) = 1`,
      ),
    )
    .orderBy(items.occurredAt)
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

export const TRIAGE_MAX_ATTEMPTS = 3;

export function pendingTriage(db: Db, limit: number): Item[] {
  return db
    .select()
    .from(items)
    .where(
      and(
        eq(items.bucket, 'pending'),
        lte(items.triageAttempts, TRIAGE_MAX_ATTEMPTS - 1),
        isNull(items.triagedAt),
      ),
    )
    .orderBy(desc(items.occurredAt))
    .limit(limit)
    .all();
}

/** Counts a failed triage try; returns how many tries the item has had. */
export function bumpTriageAttempt(db: Db, id: string): number {
  const row = db
    .update(items)
    .set({ triageAttempts: sql`${items.triageAttempts} + 1` })
    .where(eq(items.id, id))
    .returning({ n: items.triageAttempts })
    .get();
  return row?.n ?? TRIAGE_MAX_ATTEMPTS;
}

// ── Source health: what the brief reports as "couldn't check" ──────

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
