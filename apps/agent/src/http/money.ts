import { Hono } from 'hono';
import { z } from 'zod';
import { getApproval, viewOf } from '../approvals/store.ts';
import { loadBrain } from '../brain/models.ts';
import { clock } from '../core/clock.ts';
import { gateway } from '../core/gateway.ts';
import { ownerZone } from '../core/localtime.ts';
import { getSetting } from '../core/settings.ts';
import { scheduleTimer } from '../core/timers.ts';
import { callsForCase } from '../modules/calls/store.ts';
import { currencyOf, parseNumber, toMinor } from '../modules/money/amount.ts';
import {
  caseTimeline,
  draftMessage,
  getCase,
  listCases,
  moneySummary,
  resolveCase,
  setCaseStage,
} from '../modules/money/cases.ts';
import { listPayments, paidThisMonth, subscriptions } from '../modules/money/payments.ts';
import type { AppEnv, Deps } from './context.ts';

const resolveBody = z.object({ amount: z.string().trim().max(40).optional() });
const which = z.enum(['open', 'closed', 'all']).catch('all');

/** Money back: the Money card, the list, a case, and its actions. */
export function moneyRoutes({ db, config, worker, log }: Deps) {
  const app = new Hono<AppEnv>();

  app.get('/money', (c) =>
    c.json({
      ...moneySummary(db),
      lastScanAt: getSetting<number>(db, 'money.scan.lastAt'),
      scanning: Boolean(getSetting(db, 'money.scan.resume')),
    }),
  );

  // Payments: every charge, failure, refund and renewal found in Gmail, and what keeps charging.
  app.get('/payments', (c) =>
    c.json({
      items: listPayments(db),
      subscriptions: subscriptions(db),
      paidThisMonth: paidThisMonth(db, ownerZone(db)),
      // No Gmail, nothing to read: the app says so instead of an empty list.
      gmail: Boolean(config.COMPOSIO_ACCOUNTS.gmail),
      lastScanAt: getSetting<number>(db, 'payments.scan.lastAt'),
      scanning: Boolean(getSetting(db, 'payments.scan.resume')),
    }),
  );

  app.get('/cases', (c) => c.json({ items: listCases(db, which.parse(c.req.query('which'))) }));

  app.get('/cases/:id', (c) => {
    const row = getCase(db, c.req.param('id'));
    if (!row) return c.json({ error: 'not_found' }, 404);
    return c.json({
      case: row,
      timeline: caseTimeline(db, row.id).map((e) => ({ ...e, detail: publicDetail(e.detail) })),
      approval: row.approvalId ? viewOf(getApproval(db, row.approvalId)) : null,
      calls: callsForCase(db, row.id).map((k) => ({
        id: k.id,
        status: k.status,
        createdAt: k.createdAt,
        summary: k.summary,
      })),
    });
  });

  /** Mark resolved, optionally with what came back ("18", "₦7,600"); the case currency is the default. */
  app.post('/cases/:id/resolve', async (c) => {
    const parsed = resolveBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const row = getCase(db, c.req.param('id'));
    if (!row) return c.json({ error: 'not_found' }, 404);
    const raw = parsed.data.amount;
    const value = raw ? parseNumber(raw.match(/\d[\d,.\s]*\d|\d/)?.[0] ?? '') : null;
    const currency = (raw ? currencyOf(raw, row.currency) : null) ?? row.currency;
    if (raw && (value === null || !currency)) return c.json({ error: 'bad_amount' }, 400);
    // What came back is counted in the case's own currency; a different one would corrupt totals.
    if (row.currency && currency && currency !== row.currency)
      return c.json({ error: 'currency_mismatch', currency: row.currency }, 400);
    const money = value !== null && currency ? { minor: toMinor(value, currency), currency } : null;
    return c.json(resolveCase(db, row.id, money));
  });

  app.post('/cases/:id/dismiss', (c) => {
    const row = setCaseStage(db, c.req.param('id'), 'dismissed', 'You said this is not a case');
    return row ? c.json(row) : c.json({ error: 'not_found' }, 404);
  });

  app.post('/cases/:id/reopen', (c) => {
    const row = setCaseStage(db, c.req.param('id'), 'found', 'Reopened');
    return row ? c.json(row) : c.json({ error: 'not_found' }, 404);
  });

  /** A new claim card for a case without one (after a "no", or when the first draft failed). */
  app.post('/cases/:id/draft', async (c) => {
    const row = getCase(db, c.req.param('id'));
    if (!row) return c.json({ error: 'not_found' }, 404);
    if (row.approvalId) return c.json({ error: 'already_drafted' }, 409);
    const gw = await gateway(db, log);
    if (!gw) return c.json({ error: 'gateway_unavailable' }, 503);
    const brain = await loadBrain(db, config, log);
    const result = await draftMessage(
      { db, config, gw, fast: brain?.fast ?? null, drafter: brain?.drafter ?? null, log },
      row,
      row.sentAt ? 'chase' : 'claim',
    );
    return result === 'drafted'
      ? c.json(getCase(db, row.id))
      : c.json({ error: result }, result === 'busy' ? 409 : 422);
  });

  /** "Scan my inbox": the scanner runs on the next drain, which this request starts. */
  app.post('/money/scan', async (c) => {
    scheduleTimer(db, { kind: 'money.scan', dueAt: clock.now() });
    scheduleTimer(db, { kind: 'payments.scan', dueAt: clock.now() });
    void worker.kick('money.scan');
    return c.json({ ok: true }, 202);
  });

  return app;
}

/** The stored email copy stays on the agent; the app gets who, what and when. */
function publicDetail(d: Record<string, unknown>): Record<string, unknown> {
  const email = d.email as
    | { from?: string; subject?: string; date?: string; text?: string }
    | undefined;
  if (!email) return d;
  return {
    ...d,
    email: {
      from: email.from,
      subject: email.subject,
      date: email.date,
      text: email.text?.slice(0, 4_000),
    },
  };
}
