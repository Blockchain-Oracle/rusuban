import { createReadStream, existsSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { Hono } from 'hono';
import { z } from 'zod';
import { getApproval, viewOf } from '../approvals/store.ts';
import { gateway } from '../core/gateway.ts';
import type { CaseKind } from '../db/schema.ts';
import { callApproval, draftCall } from '../modules/calls/calls.ts';
import { recordingFile } from '../modules/calls/follow-up.ts';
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

/** Phone calls. */
export function callRoutes({ db, config, log }: Deps) {
  const app = new Hono<AppEnv>();

  app.get('/calls', (c) => c.json({ items: listCalls(db) }));

  app.get('/calls/:id', (c) => {
    const row = getCall(db, c.req.param('id'));
    if (!row) return c.json({ error: 'not_found' }, 404);
    return c.json({ call: row, approval: viewOf(callApproval(db, row)) });
  });

  /**
   * Call again (no answer, voicemail, they said no, or it failed): a new call card with the same
   * business, number, goal and limits, in the same chat. It rings only after the owner's OK.
   */
  app.post('/calls/:id/again', async (c) => {
    const row = getCall(db, c.req.param('id'));
    if (!row) return c.json({ error: 'not_found' }, 404);
    if (['awaiting_ok', 'dialing', 'in_progress', 'processing'].includes(row.status))
      return c.json({ error: 'still_running', status: row.status }, 409);
    const gw = await gateway(db, log);
    if (!gw) return c.json({ error: 'no_gateway' }, 503);
    const first = row.approvalId ? getApproval(db, row.approvalId) : undefined;
    const topic = String(
      (first?.action as { topic?: string } | undefined)?.topic ?? row.goal,
    ).slice(0, 120);
    const r = await draftCall(
      { db, config, gw },
      {
        to: row.toNumber,
        business: row.business,
        topic,
        goal: row.goal,
        mayAgree: row.mayAgree,
        caseId: row.caseId,
        conversationId: row.conversationId,
        basis: `You asked to call ${row.business} again`,
        ownerMessageAt: Date.now(),
        untrustedSeen: true,
      },
    );
    if (r.status === 'no_number') return c.json({ error: 'no_outbound_number' }, 409);
    if (r.status !== 'pending_approval') return c.json({ error: r.status }, 409);
    return c.json({ call: r.call, approval: viewOf(r.approval) }, 201);
  });

  /**
   * The call's recording, kept on this agent. Ranges are served (206), so a phone's player can
   * seek without fetching the whole file; the web app fetches it once and plays it locally.
   */
  app.get('/calls/:id/recording', (c) => {
    const row = getCall(db, c.req.param('id'));
    const file = row ? recordingFile(config, row.id) : null;
    if (row?.recording !== 'saved' || !file || !existsSync(file))
      return c.json({ error: 'not_found' }, 404);
    const size = statSync(file).size;
    const headers: Record<string, string> = {
      'content-type': 'audio/mpeg',
      'accept-ranges': 'bytes',
      'cache-control': 'private, max-age=3600',
    };
    const m = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '');
    if (!m || (!m[1] && !m[2])) {
      headers['content-length'] = String(size);
      return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers });
    }
    // "bytes=100-" from 100 to the end; "bytes=-500" the last 500 bytes.
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size)
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
    headers['content-length'] = String(end - start + 1);
    return new Response(Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream, {
      status: 206,
      headers,
    });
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
