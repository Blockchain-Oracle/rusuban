import assert from 'node:assert/strict';
import { test } from 'node:test';

const DAY = 86_400_000;

test('the headline counts only money owed back; price rises and trials come as charges', async () => {
  const { setup } = await import('./helpers.ts');
  const { cases } = await import('../src/db/schema.ts');
  const { moneySummary } = await import('../src/modules/money/cases.ts');
  const { db } = setup();
  const row = (
    id: string,
    kind: string,
    amountMinor: number | null,
    currency: string | null,
    stage = 'found',
  ) =>
    db
      .insert(cases)
      .values({
        id,
        kind: kind as never,
        merchant: id,
        amountMinor,
        currency,
        summary: id,
        threadId: id,
        messageId: id,
        stage: stage as never,
      })
      .run();
  // Abu's real cases on 27 Nov: a ₦253.33 Google Play refund and a ₦7,100 Google AI Pro charge.
  row('play', 'refund_owed', 25333, 'NGN');
  row('aipro', 'bill_increase', 710000, 'NGN');
  row('fly', 'trial_converting', 100, 'USD');
  row('old', 'refund_owed', 9999, 'NGN', 'dismissed');
  const m = moneySummary(db);
  assert.deepEqual(m.open, { NGN: 25333 });
  assert.equal(m.owedCount, 1);
  assert.equal(m.openCount, 3);
  assert.equal(m.comingCount, 2);
  assert.deepEqual(m.coming.map((c) => c.id).sort(), ['aipro', 'fly']);
});

test('a payment keeps only the amount and card written in the email', async () => {
  const { paymentFrom } = await import('../src/modules/money/payments.ts');
  const email = {
    text: 'Thanks for your payment of ₦7,100.00 for Google AI Pro, charged to Mastercard ending 4417 on Nov 3, 2026.',
    senderAddress: 'payments-noreply@google.com',
    messageId: 'm1',
    threadId: 't1',
    at: Date.parse('2026-11-03T10:00:00Z'),
  };
  const base = {
    is_payment: true,
    status: 'paid' as const,
    merchant: 'Google',
    product: 'Google AI Pro',
    amount: '₦7,100.00',
    currency: 'NGN',
    date: 'Nov 3, 2026',
    card_last4: '4417',
    recurring: true,
    period: 'month' as const,
  };
  const p = paymentFrom(base, email);
  assert.ok(typeof p !== 'string');
  assert.equal(p.amountMinor, 710000);
  assert.equal(p.currency, 'NGN');
  assert.equal(p.cardLast4, '4417');
  assert.equal(p.merchantDomain, 'google.com');
  // A card the email doesn't mention is dropped; an amount it doesn't contain voids the payment.
  const noCard = paymentFrom({ ...base, card_last4: '9999' }, email);
  assert.ok(typeof noCard !== 'string' && noCard.cardLast4 === null);
  assert.equal(paymentFrom({ ...base, amount: '₦8,000' }, email), 'no_amount');
  assert.equal(paymentFrom({ ...base, is_payment: false }, email), 'not_payment');
});

test('a bank alert and a receipt for one charge are one payment; a failed charge paid later is linked', async () => {
  const { setup } = await import('./helpers.ts');
  const { listPayments, savePayment } = await import('../src/modules/money/payments.ts');
  const { db } = setup();
  const t = Date.parse('2026-11-03T10:00:00Z');
  const base = {
    product: null,
    amountMinor: 710000,
    currency: 'NGN',
    status: 'paid' as const,
    recurring: false,
    period: null,
    threadId: null,
  };
  savePayment(db, {
    ...base,
    merchant: 'GTBank Debit Alert',
    merchantDomain: 'gtbank.com',
    cardLast4: '4417',
    occurredAt: t,
    messageId: 'bank',
  });
  const r = savePayment(db, {
    ...base,
    merchant: 'Google',
    merchantDomain: 'google.com',
    cardLast4: '4417',
    occurredAt: t + 3_600_000,
    messageId: 'receipt',
  });
  assert.equal(r.twin, true);
  const rows = listPayments(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.merchant, 'Google');
  assert.deepEqual(rows[0]?.sources.sort(), ['bank', 'receipt']);

  // A different card on the same day and amount is a different payment.
  assert.equal(
    savePayment(db, {
      ...base,
      merchant: 'Google',
      merchantDomain: 'google.com',
      cardLast4: '1111',
      occurredAt: t,
      messageId: 'other',
    }).twin,
    false,
  );

  // Failed on the 1st, paid on the 4th: the failure points at the payment that went through.
  const failed = savePayment(db, {
    ...base,
    amountMinor: 500,
    currency: 'USD',
    status: 'failed',
    merchant: 'Fly.io',
    merchantDomain: 'fly.io',
    cardLast4: null,
    occurredAt: t - 3 * DAY,
    messageId: 'f',
  });
  const paid = savePayment(db, {
    ...base,
    amountMinor: 500,
    currency: 'USD',
    merchant: 'Fly.io',
    merchantDomain: 'fly.io',
    cardLast4: null,
    occurredAt: t,
    messageId: 'p',
  });
  assert.equal(listPayments(db).find((x) => x.id === failed.id)?.paidLaterBy, paid.id);
});

test('what keeps charging: labelled subscriptions and a monthly rhythm, with the next charge', async () => {
  const { setup } = await import('./helpers.ts');
  const { savePayment, subscriptions } = await import('../src/modules/money/payments.ts');
  const { db } = setup();
  const t = Date.parse('2026-09-05T10:00:00Z');
  const p = (merchant: string, domain: string, at: number, extra = {}) =>
    savePayment(db, {
      merchant,
      merchantDomain: domain,
      product: null,
      amountMinor: 999,
      currency: 'USD',
      status: 'paid',
      recurring: false,
      period: null,
      cardLast4: null,
      occurredAt: at,
      messageId: `${merchant}-${at}`,
      threadId: null,
      ...extra,
    });
  // Unlabelled, but every ~30 days: a subscription.
  p('Spotify', 'spotify.com', t);
  p('Spotify', 'spotify.com', t + 30 * DAY);
  p('Spotify', 'spotify.com', t + 61 * DAY);
  // Labelled yearly from one receipt.
  p('Notion', 'notion.so', t, { recurring: true, period: 'year' });
  // A one-off purchase: not a subscription.
  p('Bookshop', 'bookshop.org', t);
  const subs = subscriptions(db, t + 62 * DAY);
  assert.deepEqual(subs.map((s) => s.merchant).sort(), ['Notion', 'Spotify']);
  const spotify = subs.find((s) => s.merchant === 'Spotify');
  assert.equal(spotify?.period, 'month');
  assert.equal(spotify?.nextAt, t + 61 * DAY + 30 * DAY);
});

test('a failed charge is linked to the later paid one even when the paid email is read first', async () => {
  const { setup } = await import('./helpers.ts');
  const { listPayments, savePayment } = await import('../src/modules/money/payments.ts');
  const { db } = setup();
  const t = Date.parse('2026-11-10T10:00:00Z');
  const x = {
    merchant: 'X',
    merchantDomain: 'x.com',
    product: 'X Premium',
    amountMinor: 760000,
    currency: 'NGN',
    recurring: true,
    period: null,
    cardLast4: '8237',
    threadId: null,
  };
  // The scan reads newest first: the paid receipt (11 Nov) arrives before the failure (10 Nov).
  const paid = savePayment(db, {
    ...x,
    status: 'paid',
    occurredAt: t + 86_400_000,
    messageId: 'paid',
  });
  const failed = savePayment(db, { ...x, status: 'failed', occurredAt: t, messageId: 'failed' });
  assert.equal(listPayments(db).find((p) => p.id === failed.id)?.paidLaterBy, paid.id);
});

test('test money is not money, and a plan renews even on its first receipt', async () => {
  const { paymentFrom } = await import('../src/modules/money/payments.ts');
  const facts = {
    is_payment: true,
    status: 'paid' as const,
    merchant: 'tegata.testnet',
    product: 'One-off payment',
    amount: '$1.00',
    currency: 'USD',
    date: null,
    card_last4: null,
    recurring: false,
    period: null,
  };
  const email = {
    text: 'You paid $1.00.',
    senderAddress: 'a@b.io',
    messageId: 'm',
    threadId: null,
    at: Date.now(),
  };
  assert.equal(paymentFrom(facts, email), 'test_payment');
  assert.equal(paymentFrom({ ...facts, merchant: '0x4812ab3210' }, email), 'test_payment');
  const oneOff = paymentFrom({ ...facts, merchant: 'Bookshop' }, email);
  assert.ok(typeof oneOff !== 'string' && oneOff.recurring === false);
  const plan = paymentFrom(
    { ...facts, merchant: 'Google', product: 'Google AI Pro (5 TB)' },
    email,
  );
  assert.ok(typeof plan !== 'string' && plan.recurring === true);
});
