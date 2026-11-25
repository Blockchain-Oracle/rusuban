import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGatewayClient } from '@rusuban/sprites';
import { eq } from 'drizzle-orm';
import { processOutbox } from '../src/approvals/executor.ts';
import { type GateDeps, gate, missingTerms } from '../src/approvals/gate.ts';
import { actionKind } from '../src/approvals/kinds.ts';
import { decide, getApproval, propose } from '../src/approvals/store.ts';
import {
  continueAfter,
  ensureConversation,
  historyTainted,
  type MessageRow,
} from '../src/brain/runs.ts';
import { messages, rules, runs, timers } from '../src/db/schema.ts';
import { freezeClock, setup } from './helpers.ts';

const ASK = { verdict: 'ask' as const, reasons: [] };
const ok = (data: unknown) =>
  new Response(JSON.stringify({ data, successful: true, error: null }), { status: 200 });

/** A Composio-like gateway whose answers can change between calls. */
function gwWith(answer: (slug: string) => unknown) {
  const calls: string[] = [];
  const gw = createGatewayClient(
    {
      connections: [
        {
          provider: 'custom_api',
          display_name: 'composio',
          gateway_base_url: 'https://gw.test/c',
          scopes: [],
        },
      ],
    },
    async (url) => {
      const slug = String(url).split('/').pop() ?? '';
      calls.push(slug);
      return ok(answer(slug));
    },
  );
  return { gw, calls };
}

test('#7 a deny rule beats the always-ask floor', async () => {
  const env = setup();
  env.db
    .insert(rules)
    .values({ scope: 'global', kind: 'calendar.delete', target: '*', effect: 'deny' })
    .run();
  const deps: GateDeps = {
    db: env.db,
    knownRecipient: async () => true,
    ownerAsked: async () => 1,
  };
  const r = await gate(
    {
      spec: actionKind('calendar.delete'),
      args: { eventId: 'e1' },
      conversationId: null,
      ownerText: 'x',
      untrustedSeen: false,
    },
    deps,
  );
  assert.equal(r.verdict, 'deny');
});

test('#6 typed addresses must match exactly; calendar dates must be ones the owner wrote', () => {
  const send = actionKind('email.send');
  assert.deepEqual(missingTerms(send, {}, ['dana@evil.com'], 'email dana@example.com'), [
    'dana@evil.com',
  ]);
  assert.deepEqual(missingTerms(send, {}, ['dana@example.com'], 'email dana@example.com'), []);
  const create = actionKind('calendar.create');
  // 2026-12-04 is a Friday.
  assert.deepEqual(
    missingTerms(create, { start: '2026-12-04T10:00:00+01:00' }, [], 'lunch on friday'),
    [],
  );
  assert.equal(
    missingTerms(create, { start: '2026-12-04T10:00:00+01:00' }, [], 'lunch on monday').length,
    1,
  );
});

test('#5 "already done" counts the decision time, not the proposal time', () => {
  const env = setup();
  const t = freezeClock(1_000_000);
  try {
    const base = {
      conversationId: 'c',
      kind: 'email.send',
      args: { to: ['a@example.com'], subject: 's', body: 'b' },
      basis: null,
      gate: ASK,
    };
    const a = propose(env.db, env.config, {
      ...base,
      runId: 'r1',
      toolCallId: 't1',
      ownerMessageAt: 0,
    });
    if (a.status !== 'pending_approval') throw new Error('pending expected');
    t.set(2_000_000); // the owner writes again at 2_000_000 - 1, then approves A
    decide(env.db, a.approval.id, 'once', 'd');
    const again = propose(env.db, env.config, {
      ...base,
      runId: 'r2',
      toolCallId: 't2',
      ownerMessageAt: 1_999_999,
    });
    assert.equal(again.status, 'already_done');
  } finally {
    t.restore();
  }
});

test('#2 a reply card shows who Gmail says it goes to, and binds the send to it', async () => {
  const env = setup();
  const ctx = {
    gw: gwWith((slug) =>
      slug === 'GMAIL_GET_PROFILE'
        ? { emailAddress: 'owner@example.com' }
        : {
            messages: [
              {
                messageId: 'm1',
                sender: 'Dana <dana@example.com>',
                to: 'owner@example.com',
                subject: 'Lunch?',
              },
            ],
          },
    ).gw,
    config: { ...env.config, COMPOSIO_ACCOUNTS: { gmail: 'ca_g' } },
  };
  const resolved = await actionKind('email.reply').resolve?.(
    { threadId: 'th1', body: 'Yes!' },
    ctx,
  );
  assert.equal(resolved?.target, 'dana@example.com');
  assert.deepEqual(
    resolved?.fields.map((f) => f.label),
    ['To', 'Thread', 'Message'],
  );
  assert.equal((resolved?.binding as { lastMessageId?: string } | undefined)?.lastMessageId, 'm1');
});

test('#3 a thread that got a newer message after approval is not sent', async () => {
  const env = setup();
  const t = freezeClock(Date.now());
  try {
    let last = 'm1';
    const { gw, calls } = gwWith((slug) =>
      slug === 'GMAIL_GET_PROFILE'
        ? { emailAddress: 'owner@example.com' }
        : {
            messages: [
              {
                messageId: last,
                sender: 'dana@example.com',
                to: 'owner@example.com',
                subject: 'Lunch?',
              },
            ],
          },
    );
    const config = { ...env.config, COMPOSIO_ACCOUNTS: { gmail: 'ca_g' } };
    const resolved = await actionKind('email.reply').resolve?.(
      { threadId: 'th1', body: 'Yes!' },
      { gw, config },
    );
    const p = propose(env.db, config, {
      runId: 'r',
      toolCallId: 't',
      conversationId: 'c',
      kind: 'email.reply',
      args: { threadId: 'th1', body: 'Yes!' },
      basis: null,
      ownerMessageAt: 0,
      gate: ASK,
      resolved,
    });
    if (p.status !== 'pending_approval') throw new Error('pending expected');
    decide(env.db, p.approval.id, 'once', 'd');
    last = 'm2'; // Dana wrote again while the card waited
    t.set(Date.now() + 60_000);
    await processOutbox({ db: env.db, config, log: () => {} }, gw);
    assert.equal(getApproval(env.db, p.approval.id)?.status, 'not_run');
    assert.ok(!calls.includes('GMAIL_REPLY_TO_THREAD'), 'nothing was sent');
  } finally {
    t.restore();
  }
});

test('#4 read-tool output earlier in the conversation taints later runs', () => {
  const row = (parts: unknown[]) => ({ role: 'assistant', parts }) as unknown as MessageRow;
  assert.equal(historyTainted([row([{ type: 'text', text: 'hi' }])]), false);
  assert.equal(historyTainted([row([{ type: 'tool-gmail_search', output: '…' }])]), true);
});

test('#11 an outcome adds an event and a code-written line, and starts no run', () => {
  const env = setup();
  const conversationId = ensureConversation(env.db, 'c-out');
  const p = propose(env.db, env.config, {
    runId: null,
    toolCallId: null,
    conversationId,
    kind: 'email.send',
    args: { to: ['a@example.com'], subject: 's', body: 'b' },
    basis: null,
    ownerMessageAt: 0,
    gate: ASK,
  });
  if (p.status !== 'pending_approval') throw new Error('pending expected');
  continueAfter(env.db, () => undefined, p.approval, 'denied');
  const rows = env.db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .all();
  assert.deepEqual(
    rows.map((m) => m.role),
    ['user', 'assistant'],
  );
  assert.match(JSON.stringify(rows[1]?.parts), /Nothing was sent/);
  assert.equal(env.db.select().from(runs).all().length, 0, 'no model run');
});

test('#15 an "always allow" rule card gets its reminder and expiry timers', () => {
  const env = setup();
  const p = propose(env.db, env.config, {
    runId: 'r',
    toolCallId: 't',
    conversationId: 'c',
    kind: 'email.send',
    args: { to: ['a@example.com'], subject: 's', body: 'b' },
    basis: null,
    ownerMessageAt: 0,
    gate: ASK,
  });
  if (p.status !== 'pending_approval') throw new Error('pending expected');
  const d = decide(env.db, p.approval.id, 'always', 'phone');
  assert.ok(d.ok && d.ruleCard);
  if (!d.ok || !d.ruleCard) return;
  const ruleCardId = d.ruleCard.id;
  const kinds = env.db
    .select()
    .from(timers)
    .where(eq(timers.ref, ruleCardId))
    .all()
    .map((t) => t.kind)
    .sort();
  assert.deepEqual(kinds, ['approval.expire', 'approval.remind']);
});
