import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createGatewayClient } from '@rusuban/sprites';
import { eq } from 'drizzle-orm';
import { hashOf } from '../src/approvals/canonical.ts';
import { processOutbox } from '../src/approvals/executor.ts';
import { type GateDeps, gate } from '../src/approvals/gate.ts';
import { actionKind } from '../src/approvals/kinds.ts';
import { decide, edit, expireApproval, getApproval, propose } from '../src/approvals/store.ts';
import { undo } from '../src/approvals/undo.ts';
import { recoverAtBoot } from '../src/core/worker.ts';
import { openDb } from '../src/db/client.ts';
import { outbox, rules } from '../src/db/schema.ts';
import { freezeClock, setup } from './helpers.ts';

const EMAIL = {
  to: ['dana@example.com'],
  subject: 'Running late',
  body: "I'll be 10 minutes late.",
};
const ASK = { verdict: 'ask' as const, reasons: [] };

function proposeEmail(env: ReturnType<typeof setup>, overrides: Record<string, unknown> = {}) {
  return propose(env.db, env.config, {
    runId: 'run-1',
    toolCallId: `call-${Math.random()}`,
    conversationId: 'c1',
    kind: 'email.send',
    args: { ...EMAIL, ...overrides },
    basis: 'email dana that I will be 10 minutes late',
    ownerMessageAt: 0,
    gate: ASK,
  });
}

/** A gateway whose Composio answers like the real envelope; records the calls it got. */
function fakeGateway(reply: (slug: string, args: Record<string, unknown>) => Response) {
  const calls: { slug: string; args: Record<string, unknown> }[] = [];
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
    async (url, init) => {
      const slug = String(url).split('/').pop() ?? '';
      const body = JSON.parse(String(init?.body ?? '{}')) as { arguments: Record<string, unknown> };
      calls.push({ slug, args: body.arguments });
      return reply(slug, body.arguments);
    },
  );
  return { gw, calls };
}
const ok = (data: unknown) =>
  new Response(JSON.stringify({ data, successful: true, error: null, log_id: 'log' }), {
    status: 200,
  });

const deps = (env: ReturnType<typeof setup>) => ({
  db: env.db,
  config: { ...env.config, COMPOSIO_ACCOUNTS: { gmail: 'ca_g', googlecalendar: 'ca_c' } },
  log: () => {},
});

test('canonical hash ignores key order, whitespace and email case', () => {
  const a = hashOf({ kind: 'email.send', payload: { to: ['Dana@Example.com'], subject: ' Hi ' } });
  const b = hashOf({ payload: { subject: 'Hi', to: ['dana@example.com'] }, kind: 'email.send' });
  assert.equal(a, b);
  assert.notEqual(
    a,
    hashOf({ kind: 'email.send', payload: { to: ['dana@example.com'], subject: 'Hey' } }),
  );
});

test('floor kinds always ask, even when a rule allows them', async () => {
  const env = setup();
  env.db
    .insert(rules)
    .values({ scope: 'global', kind: 'calendar.*', target: '*', effect: 'allow' })
    .run();
  const gdeps: GateDeps = {
    db: env.db,
    knownRecipient: async () => true,
    ownerAsked: async () => 1,
  };
  const del = await gate(
    {
      spec: actionKind('calendar.delete'),
      args: { eventId: 'e1' },
      conversationId: null,
      ownerText: 'delete it',
      untrustedSeen: false,
    },
    gdeps,
  );
  assert.equal(del.verdict, 'ask');
  const decline = await gate(
    {
      spec: actionKind('calendar.decline'),
      args: { eventId: 'e1' },
      conversationId: null,
      ownerText: 'decline it',
      untrustedSeen: false,
    },
    gdeps,
  );
  assert.equal(decline.verdict, 'run', 'a non-floor kind under an allow rule may run');
});

test('allow rules still ask on untrusted content, unknown recipients or a mismatch', async () => {
  const env = setup();
  env.db
    .insert(rules)
    .values({ scope: 'global', kind: 'email.send', target: '*', effect: 'allow' })
    .run();
  const base = { spec: actionKind('email.send'), args: EMAIL, conversationId: null };
  const yes: GateDeps = {
    db: env.db,
    knownRecipient: async () => true,
    ownerAsked: async () => 0.95,
  };
  assert.equal(
    (await gate({ ...base, ownerText: 'email dana I am late', untrustedSeen: false }, yes)).verdict,
    'run',
  );
  assert.equal(
    (await gate({ ...base, ownerText: 'email dana I am late', untrustedSeen: true }, yes)).verdict,
    'ask',
  );
  assert.equal(
    (
      await gate(
        { ...base, ownerText: 'email dana', untrustedSeen: false },
        { ...yes, knownRecipient: async () => false },
      )
    ).verdict,
    'ask',
  );
  assert.equal(
    (await gate({ ...base, ownerText: 'email bob', untrustedSeen: false }, yes)).verdict,
    'ask',
  );
  assert.equal(
    (
      await gate(
        { ...base, ownerText: 'email dana', untrustedSeen: false },
        { ...yes, ownerAsked: async () => null },
      )
    ).verdict,
    'ask',
    'fails closed when Jev cannot answer',
  );
});

test('same tool call re-proposed: same content reuses, different content fails loudly', () => {
  const env = setup();
  const args = {
    runId: 'r',
    toolCallId: 't',
    conversationId: 'c1',
    kind: 'email.send',
    basis: null,
    ownerMessageAt: 0,
    gate: ASK,
  };
  const first = propose(env.db, env.config, { ...args, args: EMAIL });
  const again = propose(env.db, env.config, { ...args, args: EMAIL });
  assert.equal(first.status, 'pending_approval');
  assert.equal(again.status === 'pending_approval' && again.reused, true);
  assert.throws(() => propose(env.db, env.config, { ...args, args: { ...EMAIL, body: 'other' } }));
});

test('no duplicate while pending; no re-ask after a "no" until the owner writes again', () => {
  const env = setup();
  const first = proposeEmail(env);
  assert.equal(first.status, 'pending_approval');
  const dup = proposeEmail(env);
  assert.equal(dup.status === 'pending_approval' && dup.reused, true, 'pending twin is reused');
  if (first.status !== 'pending_approval') return;
  assert.equal(decide(env.db, first.approval.id, 'deny', 'dev1').ok, true);
  assert.equal(proposeEmail(env).status, 'already_declined');
  const later = propose(env.db, env.config, {
    runId: 'run-2',
    toolCallId: 'x',
    conversationId: 'c1',
    kind: 'email.send',
    args: EMAIL,
    basis: null,
    ownerMessageAt: Date.now() + 1,
    gate: ASK,
  });
  assert.equal(later.status, 'pending_approval', 'a new owner message may ask again');
});

test('decide is compare-and-set: a second decision is refused', () => {
  const env = setup();
  const p = proposeEmail(env);
  assert.equal(p.status, 'pending_approval');
  if (p.status !== 'pending_approval') return;
  const one = decide(env.db, p.approval.id, 'once', 'dev1');
  assert.equal(one.ok, true);
  const two = decide(env.db, p.approval.id, 'deny', 'dev2');
  assert.deepEqual(two, { ok: false, reason: 'not_pending' });
  assert.equal(env.db.select().from(outbox).all().length, 1, 'exactly one send queued');
});

test('edit supersedes the old card and the new one carries the edit', async () => {
  const env = setup();
  const p = proposeEmail(env);
  if (p.status !== 'pending_approval') throw new Error('expected pending');
  // email.send has no server-side target lookup, so no gateway context is needed.
  const e = await edit(
    env.db,
    env.config,
    p.approval.id,
    { body: "I'll be 15 minutes late." },
    null,
  );
  assert.equal(e.status, 'pending_approval');
  if (e.status !== 'pending_approval') return;
  assert.equal(getApproval(env.db, p.approval.id)?.status, 'superseded');
  assert.equal(e.approval.supersedesId, p.approval.id);
  assert.equal((e.approval.payload as { body: string }).body, "I'll be 15 minutes late.");
});

test('"always" approves once and opens a rule card only another device can confirm', () => {
  const env = setup();
  const p = proposeEmail(env);
  if (p.status !== 'pending_approval') throw new Error('expected pending');
  const d = decide(env.db, p.approval.id, 'always', 'phone');
  assert.ok(d.ok && d.ruleCard);
  if (!d.ok || !d.ruleCard) return;
  assert.deepEqual(decide(env.db, d.ruleCard.id, 'once', 'phone'), {
    ok: false,
    reason: 'same_device',
  });
  assert.equal(env.db.select().from(rules).all().length, 0);
  assert.equal(decide(env.db, d.ruleCard.id, 'once', 'laptop').ok, true);
  assert.equal(env.db.select().from(rules).all().length, 1);
});

test('the window holds the send; undo inside it cancels; nothing is sent', async () => {
  const env = setup();
  const t = freezeClock(Date.now());
  try {
    const p = proposeEmail(env);
    if (p.status !== 'pending_approval') throw new Error('expected pending');
    decide(env.db, p.approval.id, 'once', 'dev1');
    const { gw, calls } = fakeGateway(() => ok({ id: 'm1' }));
    assert.equal(await processOutbox(deps(env), gw), 0, 'not before the 20 s window ends');
    assert.equal(undo(env.db, p.approval.id, 'dev1').result, 'cancelled');
    t.set(Date.now() + 60_000);
    assert.equal(await processOutbox(deps(env), gw), 0);
    assert.equal(calls.length, 0, 'nothing reached Gmail');
    assert.equal(getApproval(env.db, p.approval.id)?.status, 'cancelled');
  } finally {
    t.restore();
  }
});

test('after the window it sends exactly the approved payload, once', async () => {
  const env = setup();
  const t = freezeClock(Date.now());
  try {
    const p = proposeEmail(env);
    if (p.status !== 'pending_approval') throw new Error('expected pending');
    decide(env.db, p.approval.id, 'once', 'dev1');
    t.set(Date.now() + 21_000);
    const { gw, calls } = fakeGateway(() => ok({ id: 'm1', threadId: 'th1' }));
    assert.equal(await processOutbox(deps(env), gw), 1);
    assert.equal(await processOutbox(deps(env), gw), 0, 'never twice');
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.slug, 'GMAIL_SEND_EMAIL');
    assert.equal(calls[0]?.args.recipient_email, 'dana@example.com');
    assert.equal(calls[0]?.args.body, EMAIL.body);
    const done = getApproval(env.db, p.approval.id);
    assert.equal(done?.status, 'done');
    assert.equal(
      undo(env.db, p.approval.id, 'dev1').result,
      'not_possible',
      'a sent email cannot be unsent',
    );
  } finally {
    t.restore();
  }
});

test('a timeout after the request left is "May have run"; a provider refusal is "not run"', async () => {
  for (const [reply, expected] of [
    [() => new Response('upstream boom', { status: 502 }), 'uncertain'],
    [
      () =>
        new Response(JSON.stringify({ successful: false, error: 'invalid recipient' }), {
          status: 200,
        }),
      'not_run',
    ],
  ] as const) {
    const env = setup();
    const t = freezeClock(Date.now());
    try {
      const p = proposeEmail(env);
      if (p.status !== 'pending_approval') throw new Error('expected pending');
      decide(env.db, p.approval.id, 'once', 'dev1');
      t.set(Date.now() + 21_000);
      await processOutbox(deps(env), fakeGateway(reply).gw);
      assert.equal(getApproval(env.db, p.approval.id)?.status, expected);
    } finally {
      t.restore();
    }
  }
});

test('undo after a reversible send queues the compensation once (double tap safe)', async () => {
  const env = setup();
  const t = freezeClock(Date.now());
  try {
    // Made the way the agent makes it: bound to the calendar account when it's drafted.
    const p = propose(env.db, env.config, {
      runId: 'r',
      toolCallId: 't',
      conversationId: 'c1',
      kind: 'calendar.create',
      args: {
        title: 'Lunch',
        start: '2026-12-01T12:00:00+01:00',
        end: '2026-12-01T13:00:00+01:00',
      },
      basis: null,
      ownerMessageAt: 0,
      gate: ASK,
      resolved: { binding: { calendarAccount: 'ca_c' }, fields: [] },
    });
    if (p.status !== 'pending_approval') throw new Error('expected pending');
    decide(env.db, p.approval.id, 'once', 'dev1');
    const { gw, calls } = fakeGateway((slug) =>
      ok(slug === 'GOOGLECALENDAR_CREATE_EVENT' ? { id: 'ev1' } : {}),
    );
    await processOutbox(deps(env), gw);
    assert.equal(undo(env.db, p.approval.id, 'dev1').result, 'queued');
    assert.equal(undo(env.db, p.approval.id, 'dev1').result, 'already');
    await processOutbox(deps(env), gw);
    assert.deepEqual(
      calls.map((c) => c.slug),
      ['GOOGLECALENDAR_CREATE_EVENT', 'GOOGLECALENDAR_DELETE_EVENT'],
    );
    assert.equal(calls[1]?.args.event_id, 'ev1');
  } finally {
    t.restore();
  }
});

test('a calendar card with no account binding (made before the check) is never sent', async () => {
  const env = setup();
  const p = propose(env.db, env.config, {
    runId: 'r2',
    toolCallId: 't2',
    conversationId: 'c1',
    kind: 'calendar.create',
    args: {
      title: 'Old card',
      start: '2026-12-01T12:00:00+01:00',
      end: '2026-12-01T13:00:00+01:00',
    },
    basis: null,
    ownerMessageAt: 0,
    gate: ASK,
  });
  if (p.status !== 'pending_approval') throw new Error('expected pending');
  decide(env.db, p.approval.id, 'once', 'dev1');
  const { gw, calls } = fakeGateway(() => ok({ id: 'ev9' }));
  await processOutbox(deps(env), gw);
  assert.equal(calls.length, 0, 'nothing reached Google Calendar');
});

test('expiry: nothing is sent and the card says so', () => {
  const env = setup();
  const p = proposeEmail(env);
  if (p.status !== 'pending_approval') throw new Error('expected pending');
  assert.equal(expireApproval(env.db, p.approval.id), true);
  assert.equal(getApproval(env.db, p.approval.id)?.status, 'expired');
  assert.deepEqual(decide(env.db, p.approval.id, 'once', 'd'), {
    ok: false,
    reason: 'not_pending',
  });
});

test('a crash between consume and send leaves "May have run" after restart (fault injection)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rusuban-crash-'));
  const file = join(dir, 'rusuban.db');
  const res = spawnSync(
    process.execPath,
    [join(import.meta.dirname, 'fixtures', 'crash-send.ts'), file],
    {
      env: { ...process.env, RUSUBAN_FAULT: 'crash-after-consume', NODE_ENV: 'test' },
      encoding: 'utf8',
    },
  );
  assert.equal(res.status, 70, `the child should die mid-send: ${res.stderr}`);
  const db = openDb(file);
  const row = db.select().from(outbox).where(eq(outbox.status, 'sending')).get();
  assert.ok(row, 'the send was claimed when the process died');
  recoverAtBoot(db);
  const approval = getApproval(db, row.approvalId ?? '');
  assert.equal(approval?.status, 'uncertain');
  db.$client.close();
});
