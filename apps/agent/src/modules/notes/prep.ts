import { randomUUID } from 'node:crypto';
import { AGENT_THREAD, MS } from '@rusuban/shared';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { activeRun, queueRun } from '../../brain/runs.ts';
import { clock } from '../../core/clock.ts';
import { getSetting } from '../../core/settings.ts';
import { scheduleTimer } from '../../core/timers.ts';
import { onTimer } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { messages, timers } from '../../db/schema.ts';
import { getItem, type Item } from '../items/store.ts';
import { overLimit } from '../usage/usage.ts';
import { ensureAgentThread } from './notes.ts';

/**
 * Background preparation: when something needs the owner, the agent looks into it on its own
 * and prepares the next step (a draft reply, a calendar change, a claim, research) as a card
 * that waits for their OK. It runs in the agent thread from a code-written request that points
 * at the item; that request is never the owner speaking, so nothing it proposes runs by itself.
 *
 * The owner can switch this off (setting `agent.prepares`, shown under Rules).
 */

export const PREP_SETTING = 'agent.prepares';
export const PREP_TEXT =
  'Something new needs the owner. Look into it and prepare the most useful next step.';

export const prepEnabled = (db: Db) => getSetting<boolean>(db, PREP_SETTING) !== false;

function prepsToday(db: Db): number {
  return (
    db
      .select({ n: sql<number>`count(*)` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, AGENT_THREAD.id),
          eq(messages.role, 'user'),
          sql`json_extract(${messages.metadata}, '$.kind') = 'prep'`,
          gt(messages.createdAt, clock.now() - MS.day),
        ),
      )
      .get()?.n ?? 0
  );
}

const capped = (db: Db) =>
  !prepEnabled(db) || overLimit(db) || prepsToday(db) >= AGENT_THREAD.prepPerDay;

/** How soon a waiting preparation looks again while the thread is busy. */
const PREP_RETRY_MS = MS.minute;

/**
 * Queues one preparation for an item. Preparations run one at a time, each in its own run, so
 * five emails get five prepared steps (never one run answering all five). False when switched
 * off, capped or at the limit.
 */
export function queuePrep(db: Db, item: Pick<Item, 'id'>): boolean {
  if (capped(db)) return false;
  scheduleTimer(db, { kind: 'prep', ref: item.id, dueAt: clock.now() });
  return true;
}

onTimer('prep', async (timer, { db }) => {
  // Checked when it runs: cleared, hidden or moved since, switched off, or over the cap → dropped.
  const item = getItem(db, timer.ref);
  if (!item || item.status !== 'open' || item.bucket !== 'needs_you' || capped(db))
    return undefined;
  if (activeRun(db, AGENT_THREAD.id)) return clock.now() + PREP_RETRY_MS;
  startPrep(db, item);
  return undefined;
});

/** Items the agent is preparing right now or will next (their notes say "Preparing…"). */
export function preparing(db: Db): string[] {
  const waiting = db
    .select({ ref: timers.ref })
    .from(timers)
    .where(and(eq(timers.kind, 'prep'), isNull(timers.doneAt)))
    .all()
    .map((t) => t.ref);
  if (!activeRun(db, AGENT_THREAD.id)) return waiting;
  const last = db
    .select({ metadata: messages.metadata })
    .from(messages)
    .where(and(eq(messages.conversationId, AGENT_THREAD.id), eq(messages.role, 'user')))
    .orderBy(desc(messages.createdAt))
    .get();
  const meta = last?.metadata as { kind?: string; itemId?: string } | null;
  return meta?.kind === 'prep' && meta.itemId ? [...waiting, meta.itemId] : waiting;
}

function startPrep(db: Db, item: Pick<Item, 'id'>): void {
  ensureAgentThread(db);
  const id = randomUUID();
  const at = clock.now();
  db.insert(messages)
    .values({
      id,
      conversationId: AGENT_THREAD.id,
      role: 'user',
      parts: [
        { type: 'text', text: PREP_TEXT },
        { type: 'data-item', data: { itemId: item.id } },
      ],
      metadata: { kind: 'prep', itemId: item.id },
      createdAt: at,
    })
    .run();
  // The run is recorded on the request, so taking the prep back later touches only its reply.
  // A run already going (queueRun hands that one back) isn't the prep's: nothing is recorded.
  const run = queueRun(db, AGENT_THREAD.id, 'item');
  if (run.createdAt < at || run.startedBy !== 'item') return;
  db.update(messages)
    .set({ metadata: { kind: 'prep', itemId: item.id, runId: run.id } })
    .where(eq(messages.id, id))
    .run();
}
