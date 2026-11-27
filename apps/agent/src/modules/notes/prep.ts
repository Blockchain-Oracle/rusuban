import { randomUUID } from 'node:crypto';
import { AGENT_THREAD, MS } from '@rusuban/shared';
import { and, eq, gt, sql } from 'drizzle-orm';
import { queueRun } from '../../brain/runs.ts';
import { clock } from '../../core/clock.ts';
import { getSetting } from '../../core/settings.ts';
import type { Db } from '../../db/client.ts';
import { messages } from '../../db/schema.ts';
import type { Item } from '../items/store.ts';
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

/** Queues one preparation run for an item. False when switched off, capped or at the limit. */
export function queuePrep(db: Db, item: Pick<Item, 'id'>): boolean {
  if (!prepEnabled(db) || overLimit(db) || prepsToday(db) >= AGENT_THREAD.prepPerDay) return false;
  ensureAgentThread(db);
  db.insert(messages)
    .values({
      id: randomUUID(),
      conversationId: AGENT_THREAD.id,
      role: 'user',
      parts: [
        { type: 'text', text: PREP_TEXT },
        { type: 'data-item', data: { itemId: item.id } },
      ],
      metadata: { kind: 'prep', itemId: item.id },
      createdAt: clock.now(),
    })
    .run();
  queueRun(db, AGENT_THREAD.id, 'item');
  return true;
}
