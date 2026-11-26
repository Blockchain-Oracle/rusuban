import { Hono } from 'hono';
import { z } from 'zod';
import { viewOf } from '../approvals/store.ts';
import { gateway } from '../core/gateway.ts';
import type { CaseKind } from '../db/schema.ts';
import { callApproval, draftCall } from '../modules/calls/calls.ts';
import { getCall, listCalls } from '../modules/calls/store.ts';
import { formatMoney } from '../modules/money/amount.ts';
import { getCase } from '../modules/money/cases.ts';
import type { AppEnv, Deps } from './context.ts';

const callBody = z.object({ to: z.string().trim().min(7).max(25) });

/** What a case call asks for and may accept, in code's words (never the merchant's). */
const CASE_GOAL: Record<CaseKind, { topic: string; goal: string; mayAgree: string }> = {
  refund_owed: {
    topic: 'a refund',
    goal: 'get the refund they owe paid, and a reference number',
    mayAgree: 'a refund or credit to the original payment method',
  },
  duplicate_charge: {
    topic: 'a duplicate charge',
    goal: 'get the duplicate charge refunded, and a reference number',
    mayAgree: 'a refund of the extra charge to the original payment method',
  },
  delay_claim: {
    topic: 'a delay claim',
    goal: 'claim the compensation owed for the delay or cancellation, and a reference number',
    mayAgree: 'compensation or a refund to the original payment method',
  },
  bill_increase: {
    topic: 'a price increase',
    goal: 'ask them to keep the old price, or cancel before the new price applies',
    mayAgree: 'keeping the old price, or cancelling the subscription',
  },
  trial_converting: {
    topic: 'a trial that is about to bill',
    goal: 'cancel before the trial turns into a paid plan, and get a confirmation',
    mayAgree: 'cancelling the subscription before any charge',
  },
  warranty: {
    topic: 'a warranty claim',
    goal: 'arrange a repair, replacement or refund under the warranty',
    mayAgree: 'a repair, a replacement or a refund',
  },
};

/** Phone calls (PLAN S06, surfaces §5). */
export function callRoutes({ db, config, log }: Deps) {
  const app = new Hono<AppEnv>();

  app.get('/calls', (c) => c.json({ items: listCalls(db) }));

  app.get('/calls/:id', (c) => {
    const row = getCall(db, c.req.param('id'));
    if (!row) return c.json({ error: 'not_found' }, 404);
    return c.json({ call: row, approval: viewOf(callApproval(db, row)) });
  });

  /** "Call them" on a money-back case: a call card the owner checks and approves. */
  app.post('/cases/:id/call', async (c) => {
    const parsed = callBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_number' }, 400);
    const k = getCase(db, c.req.param('id'));
    if (!k) return c.json({ error: 'not_found' }, 404);
    const gw = await gateway(db, log);
    if (!gw?.has('elevenlabs')) return c.json({ error: 'calls_not_connected' }, 503);
    const g = CASE_GOAL[k.kind];
    const amount =
      k.amountMinor !== null && k.currency
        ? ` (${formatMoney({ minor: k.amountMinor, currency: k.currency })})`
        : '';
    try {
      const r = await draftCall(
        { db, config, gw },
        {
          to: parsed.data.to,
          business: k.merchant,
          topic: g.topic,
          goal: `${g.goal}${amount}`,
          mayAgree: g.mayAgree,
          caseId: k.id,
          basis: 'You asked Rusuban to call them about this money-back case',
          ownerMessageAt: Date.now(),
          untrustedSeen: true,
        },
      );
      if (r.status === 'no_number') return c.json({ error: 'no_outbound_number' }, 409);
      if (r.status !== 'pending_approval') return c.json({ error: r.status }, 409);
      return c.json({ call: r.call, approval: viewOf(r.approval) }, 201);
    } catch (err) {
      return c.json({ error: 'bad_request', detail: String(err).slice(0, 200) }, 400);
    }
  });

  return app;
}
