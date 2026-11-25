import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMoney, parseNumber, validateAmount } from '../src/modules/money/amount.ts';

test('amounts: the model points, code checks the email and the currency', () => {
  const email =
    'We could not charge ₦7,600.00 to your Visa ending 8237. Your refund of $18 is on its way.';
  assert.deepEqual(validateAmount('₦7,600.00', email), { minor: 760_000, currency: 'NGN' });
  assert.deepEqual(validateAmount('$18', email), { minor: 1_800, currency: 'USD' });
  assert.equal(validateAmount('$412', email), null, 'not in the email: never invented');
  assert.equal(validateAmount('18', 'refund of 18 soon'), null, 'no currency anywhere: unknown');
  assert.deepEqual(validateAmount('18', 'refund of 18 EUR soon', null), {
    minor: 1_800,
    currency: 'EUR',
  });
  assert.deepEqual(validateAmount('12,50', 'Erstattung 12,50 €', 'EUR'), {
    minor: 1_250,
    currency: 'EUR',
  });
});

test('amounts: thousands and decimal separators', () => {
  assert.equal(parseNumber('7,600'), 7600);
  assert.equal(parseNumber('1.234,56'), 1234.56);
  assert.equal(parseNumber('1,234.56'), 1234.56);
  assert.equal(parseNumber('12,5'), 12.5);
  assert.equal(formatMoney({ minor: 760_000, currency: 'NGN' }).replace(/\s/g, ' '), 'NGN 7,600');
});

test('money: code applies the thresholds to Jev answers', async () => {
  const { moneyVerdict } = await import('../src/modules/money/scan.ts');
  assert.equal(moneyVerdict({ atStake: 0.9, kind: 'refund_owed', fits: 0.8 }), 'refund_owed');
  assert.equal(
    moneyVerdict({ atStake: 0.6, kind: 'refund_owed', fits: 0.8 }),
    null,
    'not sure enough',
  );
  assert.equal(moneyVerdict({ atStake: 0.9, kind: 'not_money', fits: 0.9 }), null);
  assert.equal(moneyVerdict({ atStake: 0.9, kind: 'warranty', fits: 0.1 }), null, 'unclear fit');
  assert.equal(moneyVerdict({ atStake: null, kind: 'warranty', fits: 0.9 }), null);
  assert.equal(
    moneyVerdict({ atStake: 0.9, kind: 'refund_owed', fits: 0.9, settled: 0.95 }),
    null,
    'already credited: nothing to claim',
  );
});

test('money: the merchant domain comes from the sending address', async () => {
  const { merchantDomain } = await import('../src/modules/money/scan.ts');
  assert.equal(merchantDomain('receipts@e.bolt.eu'), 'bolt.eu');
  assert.equal(merchantDomain('no-reply@mail.spotify.com'), 'spotify.com');
  assert.equal(merchantDomain('help@x.com'), 'x.com');
  assert.equal(merchantDomain('broken'), null);
});

test('a case follows its cards: sent → chase day 3 → day 7 → suggest a call; a no goes back to found', async () => {
  const { setup } = await import('./helpers.ts');
  const { cases } = await import('../src/db/schema.ts');
  const { settled } = await import('../src/approvals/settled.ts');
  const { getCase, moneySummary, noteReply, resolveCase, wireCases } = await import(
    '../src/modules/money/cases.ts'
  );
  const env = setup();
  wireCases(env.db);
  env.db
    .insert(cases)
    .values({
      id: 'c1',
      kind: 'refund_owed',
      merchant: 'Bolt',
      amountMinor: 1800,
      currency: 'USD',
      summary: 'Bolt owes a refund',
      threadId: 't1',
      messageId: 'm1',
      stage: 'drafted',
      approvalId: 'a1',
    })
    .run();
  const card = (id: string) => ({ id, jobId: 'c1' }) as never;
  const day = 24 * 3600 * 1000;

  settled(card('a1'), 'done');
  let c = getCase(env.db, 'c1');
  assert.equal(c?.stage, 'sent');
  assert.ok(c?.sentAt && c.nextChaseAt && Math.abs(c.nextChaseAt - c.sentAt - 3 * day) < 5_000);

  env.db.update(cases).set({ approvalId: 'a2' }).run();
  settled(card('a2'), 'done');
  c = getCase(env.db, 'c1');
  assert.equal(c?.chaseCount, 1);
  assert.ok(c?.nextChaseAt && c.nextChaseAt - Date.now() > 3.9 * day, 'second chase 4 days on');

  env.db.update(cases).set({ approvalId: 'a3' }).run();
  settled(card('a3'), 'done');
  c = getCase(env.db, 'c1');
  assert.equal(c?.chaseCount, 2);
  assert.equal(c?.nextChaseAt, null, 'after two follow-ups: suggest a call instead');

  env.db.update(cases).set({ approvalId: 'a4' }).run();
  settled(card('a4'), 'denied');
  assert.equal(getCase(env.db, 'c1')?.stage, 'sent', 'a declined chase leaves the claim sent');

  assert.equal(noteReply(env.db, 'c1', 'Bolt', Date.now() + 1000)?.stage, 'replied');
  assert.deepEqual(moneySummary(env.db).open, { USD: 1800 });
  resolveCase(env.db, 'c1', { minor: 1800, currency: 'USD' });
  const s = moneySummary(env.db);
  assert.deepEqual(s.recovered, { USD: 1800 });
  assert.equal(s.openCount, 0);
});

test('cases: a trial or price rise needs a price; repeats of one matter fold into one case', async () => {
  const { setup } = await import('./helpers.ts');
  const { cases } = await import('../src/db/schema.ts');
  const { autoDraft, getCase, recheckCases, worthACase } = await import(
    '../src/modules/money/cases.ts'
  );
  assert.equal(worthACase('trial_converting', null), false);
  assert.equal(worthACase('trial_converting', { minor: 100, currency: 'USD' }), true);
  assert.equal(
    worthACase('refund_owed', null),
    true,
    'a refund owed is a case even without the amount',
  );
  assert.equal(autoDraft('refund_owed', { minor: 1, currency: 'USD' }, true), true);
  assert.equal(
    autoDraft('refund_owed', null, true),
    false,
    'no amount: the owner asks for a draft',
  );
  assert.equal(autoDraft('bill_increase', { minor: 1, currency: 'USD' }, true), false);

  const env = setup();
  const base = { merchant: 'Google', merchantDomain: 'google.com', summary: 's', messageId: 'm' };
  env.db
    .insert(cases)
    .values([
      {
        ...base,
        id: 'a',
        kind: 'refund_owed',
        threadId: 't1',
        createdAt: 1000,
        amountMinor: 25333,
        currency: 'NGN',
      },
      {
        ...base,
        id: 'b',
        kind: 'refund_owed',
        threadId: 't2',
        createdAt: 2000,
        amountMinor: 25333,
        currency: 'NGN',
      },
      {
        ...base,
        id: 'c',
        kind: 'trial_converting',
        threadId: 't3',
        createdAt: 3000,
        merchantDomain: 'mem0.ai',
      },
    ])
    .run();
  assert.equal(recheckCases(env.db), 2);
  assert.equal(getCase(env.db, 'a')?.stage, 'found');
  assert.equal(getCase(env.db, 'b')?.stage, 'dismissed');
  assert.equal(getCase(env.db, 'c')?.stage, 'dismissed');
});

test('a case follows an edited claim, and dismissing inside the undo window cancels the send', async () => {
  const { setup } = await import('./helpers.ts');
  const { cases, outbox } = await import('../src/db/schema.ts');
  const { decide, edit, getApproval, propose } = await import('../src/approvals/store.ts');
  const { getCase, setCaseStage, wireCases } = await import('../src/modules/money/cases.ts');
  const env = setup();
  wireCases(env.db);
  const card = propose(env.db, env.config, {
    runId: null,
    toolCallId: null,
    conversationId: null,
    jobId: 'c1',
    kind: 'email.send',
    args: { to: ['help@bolt.eu'], subject: 'Refund', body: 'Please refund my $18.' },
    basis: 'Money back',
    ownerMessageAt: 0,
    gate: { verdict: 'ask', reasons: [] },
  });
  if (card.status !== 'pending_approval') throw new Error('expected a card');
  env.db
    .insert(cases)
    .values({
      id: 'c1',
      kind: 'refund_owed',
      merchant: 'Bolt',
      summary: 's',
      threadId: 't1',
      messageId: 'm1',
      stage: 'drafted',
      approvalId: card.approval.id,
    })
    .run();

  const e = await edit(
    env.db,
    env.config,
    card.approval.id,
    { body: 'Please refund my $18 today.' },
    null,
  );
  if (e.status !== 'pending_approval') throw new Error('expected the edited card');
  assert.equal(e.approval.jobId, 'c1', 'the edited card keeps its case');
  assert.equal(getCase(env.db, 'c1')?.approvalId, e.approval.id, 'the case follows the edit');

  assert.equal(decide(env.db, e.approval.id, 'once', 'phone').ok, true);
  assert.equal(env.db.select().from(outbox).get()?.status, 'queued');
  setCaseStage(env.db, 'c1', 'dismissed', 'Not a case');
  assert.equal(env.db.select().from(outbox).get()?.status, 'cancelled', 'nothing goes out');
  assert.equal(getApproval(env.db, e.approval.id)?.status, 'cancelled');
  assert.equal(getCase(env.db, 'c1')?.approvalId, null);
});

test('amounts: a number must stand alone, and the email’s own currency wins', () => {
  assert.equal(validateAmount('$18', 'Your refund of €180 is processed'), null, '18 is not 180');
  assert.equal(
    validateAmount('$18', 'Your refund of €18 is processed'),
    null,
    'the email says euros',
  );
  assert.deepEqual(validateAmount('18', 'Your refund of €18 is processed', 'USD'), {
    minor: 1_800,
    currency: 'EUR',
  });
  assert.deepEqual(validateAmount('¥1,000', '返金 ¥1,000'), { minor: 1_000, currency: 'JPY' });
});

test('an older card never undoes newer news: a reply stays, a resolved case stays resolved', async () => {
  const { setup } = await import('./helpers.ts');
  const { cases } = await import('../src/db/schema.ts');
  const { applyCardOutcome, getCase, reconcileCases } = await import(
    '../src/modules/money/cases.ts'
  );
  const env = setup();
  const base = { kind: 'refund_owed' as const, merchant: 'Bolt', summary: 's', messageId: 'm' };
  env.db
    .insert(cases)
    .values([
      { ...base, id: 'r', threadId: 't1', stage: 'replied', sentAt: 1, approvalId: 'chase1' },
      { ...base, id: 'z', threadId: 't2', stage: 'resolved', sentAt: 1, approvalId: 'chase2' },
    ])
    .run();
  const card = (id: string, jobId: string) => ({ id, jobId }) as never;
  applyCardOutcome(env.db, card('chase1', 'r'), 'not_run');
  assert.equal(getCase(env.db, 'r')?.stage, 'replied', 'a failed chase keeps the reply');
  applyCardOutcome(env.db, card('chase2', 'z'), 'done');
  assert.equal(
    getCase(env.db, 'z')?.stage,
    'resolved',
    'a late send never reopens a resolved case',
  );
  assert.equal(getCase(env.db, 'z')?.approvalId, null);
  assert.equal(reconcileCases(env.db), 0, 'nothing left to repair');
});

test('amounts: rupees written "Rs."', () => {
  assert.deepEqual(validateAmount('Rs. 500', 'Blue Top Rs. 500 Add to cart'), {
    minor: 50_000,
    currency: 'INR',
  });
});
