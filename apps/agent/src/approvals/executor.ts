import { acquireLease, type GatewayClient, GatewayError } from '@rusuban/sprites';
import { and, asc, eq, lte } from 'drizzle-orm';
import type { Config } from '../config.ts';
import { recordActivity } from '../core/activity.ts';
import { clock } from '../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../core/events.ts';
import { gateway } from '../core/gateway.ts';
import { sendsHeld } from '../core/hold.ts';
import type { Db } from '../db/client.ts';
import { approvals, outbox, sideEffects } from '../db/schema.ts';
import { ComposioError } from '../integrations/composio.ts';
import { hashOf } from './canonical.ts';
import { actionKind, callError, NotRunError, withAllowable } from './kinds.ts';
import type { Approval } from './store.ts';

/**
 * The executor (PLAN §2.4.7, §2.8.3, §2.8.9). It is not a model tool. It claims a due outbox row,
 * consumes the approval with compare-and-set, re-checks the content hash, runs the stored call
 * exactly once and never retries. A failure after the request left is "May have run".
 */

export type Outcome = 'done' | 'not_run' | 'uncertain';
type OutcomeListener = (approval: Approval, outcome: Outcome) => void;
const listeners: OutcomeListener[] = [];

/** Chat continuation subscribes here (an outcome becomes an event message, §2.3). */
export function onOutcome(fn: OutcomeListener): void {
  listeners.push(fn);
}

export const UNDO_KIND = 'undo';
const OUTBOX_BATCH = 10;

export interface ExecutorDeps {
  db: Db;
  config: Config;
  log: (m: string) => void;
}

type OutboxRow = typeof outbox.$inferSelect;

function claim(db: Db, row: OutboxRow): { o: OutboxRow; a: Approval } | null {
  const now = clock.now();
  return db.transaction(
    (tx) => {
      const o = tx
        .update(outbox)
        .set({ status: 'sending', claimedAt: now })
        .where(and(eq(outbox.id, row.id), eq(outbox.status, 'queued')))
        .returning()
        .get();
      if (!o?.approvalId) return null;
      const a = tx
        .update(approvals)
        .set({ status: 'consumed', consumedAt: now })
        .where(and(eq(approvals.id, o.approvalId), eq(approvals.status, 'approved')))
        .returning()
        .get();
      if (!a) {
        tx.update(outbox)
          .set({ status: 'cancelled', error: 'approval no longer approved' })
          .where(eq(outbox.id, o.id))
          .run();
        return null;
      }
      return { o, a };
    },
    { behavior: 'immediate' },
  );
}

function classify(err: unknown): { outcome: Outcome; message: string } {
  if (err instanceof ComposioError) return { outcome: 'not_run', message: err.message };
  if (err instanceof NotRunError) return { outcome: 'not_run', message: err.message };
  if (err instanceof GatewayError) {
    // Refused before reaching the provider, or a provider 4xx: nothing happened.
    if (['endpoint_not_allowed', 'not_connected', 'not_in_sprite'].includes(err.kind))
      return {
        outcome: 'not_run',
        message: callError(`${err.message} ${err.bodySnippet ?? ''}`.trim()),
      };
    if (err.status !== undefined && err.status < 500)
      return {
        outcome: 'not_run',
        message: callError(`${err.message} ${err.bodySnippet ?? ''}`.trim()),
      };
    return { outcome: 'uncertain', message: err.message };
  }
  // Anything else happened somewhere after we started: assume it may have run.
  return { outcome: 'uncertain', message: String(err) };
}

function finish(
  db: Db,
  o: OutboxRow,
  a: Approval,
  outcome: Outcome,
  data: {
    result?: Record<string, unknown>;
    error?: string;
    externalRef?: string;
    undo?: Record<string, unknown>;
  },
): Approval {
  const now = clock.now();
  const updated = db.transaction(
    (tx) => {
      tx.update(outbox)
        .set({
          status: outcome === 'done' ? 'sent' : outcome === 'uncertain' ? 'uncertain' : 'failed',
          sentAt: outcome === 'done' ? now : null,
          result: data.result ?? null,
          error: data.error ?? null,
        })
        .where(eq(outbox.id, o.id))
        .run();
      const row = tx
        .update(approvals)
        .set({
          status: outcome,
          result: data.result ?? (data.error ? { error: data.error } : null),
          undo: data.undo ? { ...data.undo, ofKind: a.kind } : null,
        })
        .where(eq(approvals.id, a.id))
        .returning()
        .get();
      if (outcome === 'done') {
        tx.insert(sideEffects)
          .values({
            outboxId: o.id,
            kind: a.kind,
            externalRef: data.externalRef ?? null,
            detail: data.result ?? {},
          })
          .run();
      }
      return row;
    },
    { behavior: 'immediate' },
  );
  const title = (a.preview as { title?: string }).title ?? a.kind;
  recordActivity(db, {
    kind: a.kind === UNDO_KIND ? 'undo' : 'action',
    title:
      outcome === 'done'
        ? title
        : outcome === 'uncertain'
          ? `May have run: ${title}`
          : `Not done: ${title}`,
    startedBy: a.decision === 'auto' ? 'routine' : 'you',
    basis: a.basis ?? undefined,
    outcome,
    detail: { approvalId: a.id, ...(data.error ? { error: data.error } : {}) },
    runId: a.runId ?? undefined,
  });
  appendEvent(db, GLOBAL_STREAM, 'approval', withAllowable(updated));
  for (const fn of listeners) fn(updated, outcome);
  return updated;
}

async function runOne(
  deps: ExecutorDeps,
  gw: GatewayClient | null,
  row: OutboxRow,
): Promise<boolean> {
  const claimed = claim(deps.db, row);
  if (!claimed) return false;
  const { o, a } = claimed;
  // Fault injection (§2.8.17): prove "May have run" by dying between consume and result.
  if (
    process.env.RUSUBAN_FAULT === 'crash-after-consume' &&
    deps.config.NODE_ENV !== 'production'
  ) {
    process.exit(70);
  }
  if (!gw) {
    finish(deps.db, o, a, 'not_run', { error: 'connector gateway unavailable' });
    return true;
  }
  const ctx = { gw, config: deps.config, db: deps.db };
  try {
    if (a.kind === UNDO_KIND) {
      const p = a.payload as { of: string; ofKind: string; undo: Record<string, unknown> };
      const spec = actionKind(p.ofKind);
      if (!spec.compensate) throw new Error(`${p.ofKind} has no undo`);
      const result = await spec.compensate(p.undo, ctx);
      finish(deps.db, o, a, 'done', { result });
      deps.db
        .update(approvals)
        .set({ undo: { ...(p.undo ?? {}), undone: true, ofKind: p.ofKind } })
        .where(eq(approvals.id, p.of))
        .run();
      return true;
    }
    // §2.8.9: the payload sent is the payload approved, byte for byte.
    if (hashOf({ kind: a.kind, payload: o.payload }) !== a.actionHash) {
      finish(deps.db, o, a, 'not_run', { error: 'content changed after approval' });
      return true;
    }
    const spec = actionKind(a.kind);
    const changed = spec.revalidate
      ? await spec.revalidate(o.payload as Record<string, unknown>, ctx)
      : null;
    if (changed) {
      finish(deps.db, o, a, 'not_run', { error: `Not sent: ${changed}.` });
      return true;
    }
    const done = await spec.execute(o.payload as Record<string, unknown>, ctx);
    finish(deps.db, o, a, 'done', done);
  } catch (err) {
    const { outcome, message } = classify(err);
    finish(deps.db, o, a, outcome, { error: message });
  }
  return true;
}

/** Runs every send whose undo window has ended. Called on every drain and when a window ends. */
export async function processOutbox(
  deps: ExecutorDeps,
  /** Tests pass a gateway; on the Sprite it is discovered. */
  gwOverride?: GatewayClient | null,
): Promise<number> {
  // Right after a cold start, nothing leaves until the Rewind check has run (§2.8.1).
  if (sendsHeld()) return 0;
  const due = deps.db
    .select()
    .from(outbox)
    .where(and(eq(outbox.status, 'queued'), lte(outbox.notBefore, clock.now())))
    .orderBy(asc(outbox.id))
    .limit(OUTBOX_BATCH)
    .all();
  if (!due.length) return 0;
  const gw = gwOverride !== undefined ? gwOverride : await gateway(deps.db, deps.log);
  let n = 0;
  for (const row of due) if (await runOne(deps, gw, row)) n++;
  return n;
}

/**
 * Holds a lease from the decision until the send (§2.8.4) and fires the drain when the undo window
 * ends; the tick sweeper catches anything a pause froze.
 */
export function armSend(
  kick: (reason: string) => Promise<unknown>,
  sendAt: number,
  log: (m: string) => void,
): void {
  void (async () => {
    const lease = await acquireLease('send', log);
    try {
      await new Promise((r) => setTimeout(r, Math.max(0, sendAt - clock.now()) + 50));
      await kick('outbox');
    } finally {
      await lease.release();
    }
  })().catch((err) => log(`[executor] armSend: ${String(err)}`));
}
