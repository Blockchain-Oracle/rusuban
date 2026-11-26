import { Hono } from 'hono';
import { z } from 'zod';
import { armSend } from '../approvals/executor.ts';
import { ACTION_KINDS } from '../approvals/kinds.ts';
import {
  decide,
  edit,
  getApproval,
  pendingApprovals,
  recentApprovals,
} from '../approvals/store.ts';
import { undo } from '../approvals/undo.ts';
import { continueAfter } from '../brain/runs.ts';
import { recordActivity } from '../core/activity.ts';
import { gateway } from '../core/gateway.ts';
import type { AppEnv, Deps } from './context.ts';

const decideBody = z.object({
  decision: z.enum(['once', 'conversation', 'always', 'deny', 'handled']),
});
const editBody = z.object({ args: z.record(z.string(), z.unknown()) });
const RECENT = 50;

/**
 * Whether a card may be turned into a rule ("Allow in this chat", "Always allow"): only action
 * kinds off the always-ask floor. The app shows those two choices only when this is true.
 */
function allowable(a: { kind: string; action: unknown }): boolean {
  const spec = ACTION_KINDS.get(a.kind);
  if (!spec) return false;
  try {
    return !spec.floor?.(a.action as never);
  } catch {
    return false;
  }
}

const withAllowable = <T extends { kind: string; action: unknown }>(a: T) => ({
  ...a,
  allowable: allowable(a),
});

/** Owner decisions on approval cards (PLAN §2.4, C4). Every write is compare-and-set. */
export function approvalRoutes({ db, config, worker, log }: Deps) {
  const app = new Hono<AppEnv>();
  const kick = (reason: string) => worker.kick(reason);

  app.get('/approvals', (c) =>
    c.json({
      items: (c.req.query('status') === 'recent'
        ? recentApprovals(db, RECENT)
        : pendingApprovals(db)
      ).map(withAllowable),
    }),
  );

  app.get('/approvals/:id', (c) => {
    const a = getApproval(db, c.req.param('id'));
    return a ? c.json(withAllowable(a)) : c.json({ error: 'not_found' }, 404);
  });

  app.post('/approvals/:id/decide', async (c) => {
    const parsed = decideBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const device = c.get('device');
    const decision = parsed.data.decision;
    if (decision === 'conversation' || decision === 'always') {
      const card = getApproval(db, c.req.param('id'));
      if (card && !allowable(card)) return c.json({ error: 'locked' }, 409);
    }
    const result = decide(db, c.req.param('id'), decision, device.id);
    if (!result.ok)
      return c.json({ error: result.reason }, result.reason === 'not_found' ? 404 : 409);
    const a = result.approval;
    const title = (a.preview as { title?: string }).title ?? a.kind;
    recordActivity(db, {
      kind: 'approval_decided',
      title: a.status === 'denied' ? `Said no: ${title}` : `Approved: ${title}`,
      startedBy: 'you',
      outcome: 'info',
      basis: a.basis ?? undefined,
      detail: { approvalId: a.id, decision: a.decision, deviceId: device.id },
    });
    if (result.sendAt) armSend(kick, result.sendAt, log);
    if (a.status === 'denied') continueAfter(db, kick, a, 'denied');
    return c.json({
      approval: a,
      sendAt: result.sendAt ?? null,
      ruleCard: result.ruleCard ?? null,
    });
  });

  app.post('/approvals/:id/edit', async (c) => {
    const parsed = editBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    try {
      const gw = await gateway(db, log);
      const result = await edit(
        db,
        config,
        c.req.param('id'),
        parsed.data.args,
        // Kinds bound to stored rows (visitor replies, code PRs) look them up again (S10 #11).
        gw ? { gw, config, db } : null,
      );
      if (result.status === 'not_pending') return c.json({ error: 'not_pending' }, 409);
      if (result.status === 'target_gone') return c.json({ error: 'target_gone' }, 409);
      return c.json(result);
    } catch (err) {
      return c.json({ error: 'invalid_fields', detail: String(err).slice(0, 300) }, 400);
    }
  });

  app.post('/approvals/:id/undo', (c) => {
    const result = undo(db, c.req.param('id'), c.get('device').id);
    if (result.result === 'queued') void kick('undo');
    if (result.result === 'cancelled') continueAfter(db, kick, result.approval, 'cancelled');
    return c.json(result, result.result === 'not_possible' ? 409 : 200);
  });

  return app;
}
