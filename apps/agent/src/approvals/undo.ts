import { and, eq } from 'drizzle-orm';
import { recordActivity } from '../core/activity.ts';
import { clock } from '../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../core/events.ts';
import type { Db } from '../db/client.ts';
import { approvals, outbox } from '../db/schema.ts';
import { hashOf } from './canonical.ts';
import { UNDO_KIND } from './executor.ts';
import { ACTION_KINDS, withAllowable } from './kinds.ts';
import type { Approval } from './store.ts';

/**
 * Undo (PLAN §2.4.8, §2.8.15). Inside the window it cancels the queued send. After the send it
 * queues the compensating call as its own approval row (id `undo-<original>`), so a double tap
 * can never run it twice. Where nothing can take it back, it says so.
 */

export type UndoResult =
  | { result: 'cancelled'; approval: Approval }
  | { result: 'queued'; approval: Approval }
  | { result: 'already' }
  | { result: 'not_possible'; reason: string };

export function undo(db: Db, id: string, deviceId: string): UndoResult {
  const now = clock.now();
  return db.transaction(
    (tx): UndoResult => {
      const a = tx.select().from(approvals).where(eq(approvals.id, id)).get();
      if (!a) return { result: 'not_possible', reason: 'Not found.' };

      if (a.status === 'approved') {
        const cancelled = tx
          .update(outbox)
          .set({ status: 'cancelled', error: 'undone by the owner inside the window' })
          .where(and(eq(outbox.approvalId, a.id), eq(outbox.status, 'queued')))
          .run().changes;
        if (!cancelled) return { result: 'not_possible', reason: 'It is already being sent.' };
        const row = tx
          .update(approvals)
          .set({ status: 'cancelled' })
          .where(and(eq(approvals.id, a.id), eq(approvals.status, 'approved')))
          .returning()
          .get();
        if (!row) return { result: 'already' };
        appendEvent(tx as unknown as Db, GLOBAL_STREAM, 'approval', withAllowable(row));
        recordActivity(tx as unknown as Db, {
          kind: 'undo',
          title: `Cancelled before sending: ${(a.preview as { title?: string }).title ?? a.kind}`,
          startedBy: 'you',
          outcome: 'not_run',
          detail: { approvalId: a.id, deviceId },
        });
        return { result: 'cancelled', approval: row };
      }

      if (a.status !== 'done') return { result: 'not_possible', reason: `It is ${a.status}.` };
      // Rule and device cards aren't actions: remove a rule or a device on their own screens.
      const spec = ACTION_KINDS.get(a.kind);
      if (!spec)
        return { result: 'not_possible', reason: 'Remove it on the Rules or Devices screen.' };
      const info = a.undo as Record<string, unknown> | null;
      if (!spec.compensate || !info) {
        return { result: 'not_possible', reason: spec.irreversible ?? "This can't be undone." };
      }
      if (info.undone) return { result: 'already' };

      const payload = { of: a.id, ofKind: a.kind, undo: info };
      const row = tx
        .insert(approvals)
        .values({
          id: `undo-${a.id}`,
          conversationId: a.conversationId,
          kind: UNDO_KIND,
          action: { of: a.id },
          payload,
          actionHash: hashOf({ kind: UNDO_KIND, payload }),
          equivalenceHash: hashOf({ kind: UNDO_KIND, of: a.id }),
          preview: {
            title: `Undo: ${spec.title}`,
            fields: [],
            reasons: [],
            undoWindowMs: 0,
            irreversible: null,
          },
          basis: a.basis,
          status: 'approved',
          decision: 'once',
          decidedByDeviceId: deviceId,
          decidedAt: now,
          expiresAt: now,
          createdAt: now,
        })
        .onConflictDoNothing()
        .returning()
        .get();
      if (!row) return { result: 'already' };
      tx.insert(outbox)
        .values({
          approvalId: row.id,
          kind: UNDO_KIND,
          payload,
          idempotencyKey: row.id,
          notBefore: now,
        })
        .run();
      appendEvent(tx as unknown as Db, GLOBAL_STREAM, 'approval', withAllowable(row));
      return { result: 'queued', approval: row };
    },
    { behavior: 'immediate' },
  );
}
