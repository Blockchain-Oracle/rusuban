import assert from 'node:assert/strict';
import { test } from 'node:test';
import { payments } from '../src/db/schema.ts';
import {
  createTable,
  fromCsv,
  summaryOf,
  toCsvTable,
  totals,
} from '../src/modules/tables/tables.ts';
import { setup } from './helpers.ts';

function pay(env: ReturnType<typeof setup>, merchant: string, minor: number, currency: string) {
  env.db
    .insert(payments)
    .values({
      id: `p-${merchant}-${minor}`,
      merchant,
      amountMinor: minor,
      currency,
      status: 'paid',
      recurring: true,
      period: 'month',
      occurredAt: Date.now() - 86_400_000,
      messageId: `m-${merchant}-${minor}`,
    } as never)
    .run();
}

test('a table from the payments source has the real amounts, and totals never mix currencies', () => {
  const env = setup();
  pay(env, 'Netflix', 1599, 'USD');
  pay(env, 'Spotify', 1199, 'USD');
  pay(env, 'MTN', 250000, 'NGN');
  const t = createTable(env.db, {
    title: 'My payments',
    conversationId: null,
    source: 'payments',
    chart: { type: 'bar', x: 'merchant', y: 'amount' },
  });
  assert.equal(t.rows.length, 3);
  const netflix = t.rows.find((r) => r.merchant === 'Netflix');
  assert.equal(netflix?.amount, 15.99, 'in the unit people read');
  assert.equal(netflix?._href, '/jobs/money', 'a row opens its record');
  const tot = totals(t).amount ?? '';
  assert.match(tot, /\$27\.98/);
  assert.match(tot, /2,500/);
  assert.match(summaryOf(t), /^3 rows · /);
  assert.deepEqual(t.chart, { type: 'bar', x: 'merchant', y: 'amount' });
});

test('a chart over a column the table lacks, or over text, is dropped', () => {
  const env = setup();
  const t = createTable(env.db, {
    title: 'Findings',
    conversationId: null,
    columns: [
      { key: 'study', label: 'Study', type: 'text' },
      { key: 'effect', label: 'Effect', type: 'number' },
    ],
    rows: [{ study: 'A', effect: 1.2 }],
    chart: { type: 'bar', x: 'study', y: 'study' },
  });
  assert.equal(t.chart, null);
});

test('the CSV saved to Box reads back as the same rows, numbers as numbers', () => {
  const env = setup();
  const t = createTable(env.db, {
    title: 'Mixed',
    conversationId: null,
    columns: [
      { key: 'name', label: 'Name', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'note', label: 'Note', type: 'text' },
    ],
    rows: [
      { name: 'Comma, Inc', amount: 12.5, note: 'said "yes"\non two lines' },
      { name: 'Plain', amount: 3, note: null },
    ],
  });
  const back = fromCsv(toCsvTable(t), t.columns);
  assert.deepEqual(back, [
    { name: 'Comma, Inc', amount: 12.5, note: 'said "yes"\non two lines' },
    { name: 'Plain', amount: 3, note: null },
  ]);
});
