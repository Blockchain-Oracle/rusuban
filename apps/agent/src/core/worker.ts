import { randomUUID } from 'node:crypto';
import { APPROVAL } from '@rusuban/shared';
import { withLease } from '@rusuban/sprites';
import { and, eq, lt, sql } from 'drizzle-orm';
import type { Config } from '../config.ts';
import type { Db } from '../db/client.ts';
import { approvals, hookReplays, inboxEvents, outbox, runs } from '../db/schema.ts';
import { recordActivity } from './activity.ts';
import { clock } from './clock.ts';
import { whenReady } from './hold.ts';
import { ensureSystemTimers } from './system-timers.ts';
import {
  abandonTimer,
  claimDueTimers,
  failTimer,
  finishTimer,
  releaseClaims,
  type TimerRow,
} from './timers.ts';

/**
 * The in-process worker (PLAN §2.1). Handlers only write rows; the worker does the work, and
 * only while something woke the Sprite (a client request, a QStash tick, a webhook). Every drain
 * holds a Tasks-API lease so the Sprite never pauses mid-run.
 */

export interface WorkerContext {
  db: Db;
  config: Config;
  log: (msg: string) => void;
  /** Starts (or folds into) a drain; set by createWorker. */
  kick?: (reason: string) => Promise<unknown>;
}

/** Returns the next due time for a recurring timer, or undefined when it is done. */
export type TimerHandler = (timer: TimerRow, ctx: WorkerContext) => Promise<number | undefined>;

const timerHandlers = new Map<string, TimerHandler>();

/**
 * How the Routines screen steers timers (PLAN C13, C14): a switched-off routine or background work
 * over the monthly limit is skipped, an owner-set interval replaces the handler's own, and every
 * run lands in the history. Set once by the routines module.
 */
export interface TimerPolicy {
  skip(timer: TimerRow, ctx: WorkerContext): { reason: string; next: number } | null;
  /** Background drain steps that wait (e.g. over the monthly limit). */
  skipStep?(name: string, ctx: WorkerContext): boolean;
  adjustNext(timer: TimerRow, next: number | undefined, ctx: WorkerContext): number | undefined;
  record(
    timer: TimerRow,
    outcome: 'ok' | 'failed' | 'skipped',
    ms: number,
    note: string | null,
    ctx: WorkerContext,
  ): void;
}
let policy: TimerPolicy | undefined;

export function setTimerPolicy(p: TimerPolicy): void {
  policy = p;
}

export function onTimer(kind: string, handler: TimerHandler): void {
  timerHandlers.set(kind, handler);
}

/** Work every drain does after the due timers (e.g. the outbox); returns how many it ran. */
export type DrainStep = (ctx: WorkerContext) => Promise<number>;
const drainSteps = new Map<string, DrainStep>();

export function onDrain(name: string, step: DrainStep): void {
  drainSteps.set(name, step);
}

export interface DrainResult {
  ran: number;
  failed: number;
  swept: number;
}

const CLAIM_BATCH = 20;

export function createWorker(ctx: WorkerContext) {
  const workerId = `w-${randomUUID().slice(0, 8)}`;
  let running: Promise<DrainResult> | undefined;
  /** The drain pass doing work right now (not one waiting at the gate). */
  let inPass: Promise<void> | null = null;
  /** Reasons that arrived while a drain was running; read again after it (lease included) ends. */
  const pending = new Set<string>();

  async function runTimer(timer: TimerRow): Promise<boolean> {
    const handler = timerHandlers.get(timer.kind);
    if (!handler) {
      abandonTimer(ctx.db, timer.id, 'no handler for this kind');
      ctx.log(`[worker] no handler for timer kind ${timer.kind}`);
      return false;
    }
    const skip = policy?.skip(timer, ctx);
    if (skip) {
      finishTimer(ctx.db, timer.id, skip.next);
      policy?.record(timer, 'skipped', 0, skip.reason, ctx);
      return true;
    }
    const started = clock.now();
    try {
      const next = await handler(timer, ctx);
      finishTimer(ctx.db, timer.id, policy ? policy.adjustNext(timer, next, ctx) : next);
      policy?.record(timer, 'ok', clock.now() - started, null, ctx);
      return true;
    } catch (err) {
      failTimer(ctx.db, timer, String(err));
      policy?.record(timer, 'failed', clock.now() - started, String(err).slice(0, 300), ctx);
      ctx.log(`[worker] timer ${timer.kind}/${timer.ref} failed: ${String(err)}`);
      return false;
    }
  }

  async function drainOnce(reasons: Set<string>): Promise<DrainResult> {
    // Housekeeping timers that gave up (or were never created) come back on every drain.
    ensureSystemTimers(ctx.db);
    const result: DrainResult = { ran: 0, failed: 0, swept: sweep(ctx.db) };
    for (;;) {
      const due = claimDueTimers(ctx.db, workerId, CLAIM_BATCH);
      if (due.length === 0) break;
      for (const timer of due) {
        if (await runTimer(timer)) result.ran++;
        else result.failed++;
      }
    }
    for (const [name, step] of drainSteps) {
      if (policy?.skipStep?.(name, ctx)) continue;
      try {
        result.ran += await step(ctx);
      } catch (err) {
        result.failed++;
        ctx.log(`[worker] drain step ${name} failed: ${String(err)}`);
      }
    }
    if (reasons.has('tick')) {
      recordActivity(ctx.db, {
        kind: 'tick',
        title:
          result.ran + result.failed === 0
            ? 'Checked in: nothing due'
            : `Checked in: ${result.ran} done${result.failed ? `, ${result.failed} failed` : ''}`,
        startedBy: 'nobody',
        outcome: result.failed ? 'failed' : 'done',
        detail: { ...result },
      });
    }
    return result;
  }

  /**
   * Starts a drain, or folds this request into the one already running. A request that lands
   * while the drain is finishing (even during the lease release) is kept and drained right after,
   * so no wake is lost and a folded tick still records its check-in.
   */
  function kick(reason: string): Promise<DrainResult> {
    pending.add(reason);
    if (running) return running;
    running = (async () => {
      const total: DrainResult = { ran: 0, failed: 0, swept: 0 };
      while (pending.size > 0) {
        // Nothing runs while the boot Rewind check or a Rewind in progress holds the gate.
        await whenReady();
        let passDone = () => {};
        inPass = new Promise<void>((r) => {
          passDone = r;
        });
        await withLease(
          'rusuban-worker',
          async () => {
            while (pending.size > 0) {
              const reasons = new Set(pending);
              pending.clear();
              try {
                const r = await drainOnce(reasons);
                total.ran += r.ran;
                total.failed += r.failed;
                total.swept += r.swept;
              } catch (err) {
                // One bad pass is logged and counted; it never strands the reasons behind it.
                total.failed++;
                ctx.log(`[worker] drain pass failed: ${String(err)}`);
              }
            }
          },
          ctx.log,
        ).finally(() => {
          inPass = null;
          passDone();
        });
      }
      return total;
    })().finally(() => {
      running = undefined;
    });
    return running;
  }

  ctx.kick = kick;
  /** Resolves when no drain pass is in flight (a Rewind waits for this before its manifest). */
  const idle = async (): Promise<void> => {
    while (inPass) await inPass;
  };
  return { kick, workerId, idle };
}

/**
 * Runs on every drain (PLAN §2.5, §2.8.4): a warm pause never restarts the process, so boot
 * recovery alone cannot catch a send frozen mid-flight. Returns how many rows it changed.
 */
export function sweep(db: Db): number {
  const now = clock.now();
  const stale = db
    .update(outbox)
    .set({ status: 'uncertain', error: 'stuck while sending (paused or crashed)' })
    .where(and(eq(outbox.status, 'sending'), lt(outbox.claimedAt, now - APPROVAL.sendingStaleMs)))
    .run().changes;
  const replays = db.delete(hookReplays).where(lt(hookReplays.expiresAt, now)).run().changes;
  return stale + replays + markUncertainApprovals(db);
}

/**
 * Boot recovery (PLAN §2.1), on every cold start: runs that were running are interrupted, sends
 * that were in flight may have run, and claims from the dead process are released.
 */
export function recoverAtBoot(db: Db): {
  interrupted: number;
  uncertain: number;
  released: number;
  /** Conversations whose run was cut off; the run engine re-answers them. */
  conversations: string[];
} {
  const now = clock.now();
  const cut = db
    .update(runs)
    .set({ status: 'interrupted', endedAt: now, error: 'process restarted' })
    .where(eq(runs.status, 'running'))
    .returning({ conversationId: runs.conversationId })
    .all();
  const interrupted = cut.length;
  const conversations = cut.map((r) => r.conversationId).filter((c): c is string => Boolean(c));
  const uncertain = db
    .update(outbox)
    .set({ status: 'uncertain', error: 'process restarted while sending' })
    .where(eq(outbox.status, 'sending'))
    .run().changes;
  markUncertainApprovals(db);
  const released =
    releaseClaims(db) +
    db
      .update(inboxEvents)
      .set({ claimedAt: null })
      .where(sql`processed_at is null and claimed_at is not null`)
      .run().changes;
  if (interrupted + uncertain > 0) {
    recordActivity(db, {
      kind: 'recovery',
      title: `Recovered after a restart: ${interrupted} run(s) interrupted, ${uncertain} send(s) may have run`,
      startedBy: 'system',
      outcome: uncertain ? 'uncertain' : 'info',
      detail: { interrupted, uncertain, released },
    });
  }
  return { interrupted, uncertain, released, conversations };
}

/** A send that may have run leaves its card saying so ("May have run"), never "consumed". */
function markUncertainApprovals(db: Db): number {
  return db
    .update(approvals)
    .set({ status: 'uncertain', result: { error: 'interrupted while sending: it may have run' } })
    .where(
      sql`status = 'consumed' and id in (select approval_id from outbox where status = 'uncertain')`,
    )
    .run().changes;
}
