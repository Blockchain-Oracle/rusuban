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

  assert.equal(noteReply(env.db, 't1', 'Bolt', Date.now() + 1000)?.stage, 'replied');
  assert.deepEqual(moneySummary(env.db).open, { USD: 1800 });
  resolveCase(env.db, 'c1', { minor: 1800, currency: 'USD' });
  const s = moneySummary(env.db);
  assert.deepEqual(s.recovered, { USD: 1800 });
  assert.equal(s.openCount, 0);
});
