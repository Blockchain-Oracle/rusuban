import { desc } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { calls, cases, payments, watchers } from '../../db/schema.ts';
import { toMajor } from '../money/amount.ts';
import { subscriptions } from '../money/payments.ts';

/**
 * What a table can show, read by code from the owner's own records (never figures the model
 * typed): each row keeps a link to its record, so tapping it opens the real thing. Amounts are
 * in the unit people read, with their currency; dates are ISO, so a Sheet types them.
 */

export type ColumnType = 'text' | 'number' | 'money' | 'date';
export interface Column {
  key: string;
  label: string;
  type: ColumnType;
}
export type Row = Record<string, string | number | null> & { _href?: string | null };

export interface SourceRows {
  columns: Column[];
  rows: Row[];
}

const iso = (at: number | null | undefined) => (at ? new Date(at).toISOString() : null);
const LIMIT = 2_000;

export const TABLE_SOURCES = {
  subscriptions: {
    label: 'What keeps charging you, how much and when next',
    read: (db: Db): SourceRows => ({
      columns: [
        { key: 'merchant', label: 'Merchant', type: 'text' },
        { key: 'product', label: 'Plan', type: 'text' },
        { key: 'amount', label: 'Amount', type: 'money' },
        { key: 'currency', label: 'Currency', type: 'text' },
        { key: 'period', label: 'Every', type: 'text' },
        { key: 'nextAt', label: 'Next charge', type: 'date' },
        { key: 'payments', label: 'Charges seen', type: 'number' },
      ],
      rows: subscriptions(db).map((s) => ({
        merchant: s.merchant,
        product: s.product,
        amount: toMajor(s.amountMinor, s.currency),
        currency: s.currency,
        period: s.period,
        nextAt: iso(s.nextAt),
        payments: s.payments,
        _href: '/jobs/money',
      })),
    }),
  },
  payments: {
    label: 'Payments: who, how much, when, and whether it went through',
    read: (db: Db): SourceRows => ({
      columns: [
        { key: 'at', label: 'Date', type: 'date' },
        { key: 'merchant', label: 'Merchant', type: 'text' },
        { key: 'product', label: 'Plan', type: 'text' },
        { key: 'amount', label: 'Amount', type: 'money' },
        { key: 'currency', label: 'Currency', type: 'text' },
        { key: 'status', label: 'Status', type: 'text' },
      ],
      rows: db
        .select()
        .from(payments)
        .orderBy(desc(payments.occurredAt))
        .limit(LIMIT)
        .all()
        .map((p) => ({
          at: iso(p.occurredAt),
          merchant: p.merchant,
          product: p.product,
          amount: toMajor(p.amountMinor, p.currency),
          currency: p.currency,
          status: p.status,
          _href: '/jobs/money',
        })),
    }),
  },
  money_back: {
    label: 'Money owed back to you: refunds, double charges, claims',
    read: (db: Db): SourceRows => ({
      columns: [
        { key: 'merchant', label: 'Merchant', type: 'text' },
        { key: 'kind', label: 'What', type: 'text' },
        { key: 'stage', label: 'Stage', type: 'text' },
        { key: 'amount', label: 'Amount', type: 'money' },
        { key: 'currency', label: 'Currency', type: 'text' },
        { key: 'recovered', label: 'Recovered', type: 'money' },
        { key: 'openedAt', label: 'Found', type: 'date' },
      ],
      rows: db
        .select()
        .from(cases)
        .orderBy(desc(cases.createdAt))
        .limit(LIMIT)
        .all()
        .map((k) => ({
          merchant: k.merchant,
          kind: k.kind.replace(/_/g, ' '),
          stage: k.stage,
          amount: k.amountMinor !== null && k.currency ? toMajor(k.amountMinor, k.currency) : null,
          currency: k.currency,
          recovered:
            k.recoveredMinor !== null && k.currency ? toMajor(k.recoveredMinor, k.currency) : null,
          openedAt: iso(k.createdAt),
          _href: `/case/${k.id}`,
        })),
    }),
  },
  calls: {
    label: 'Calls made for you and how they ended',
    read: (db: Db): SourceRows => ({
      columns: [
        { key: 'at', label: 'Date', type: 'date' },
        { key: 'business', label: 'Business', type: 'text' },
        { key: 'goal', label: 'Goal', type: 'text' },
        { key: 'status', label: 'Status', type: 'text' },
        { key: 'minutes', label: 'Minutes', type: 'number' },
      ],
      rows: db
        .select()
        .from(calls)
        .orderBy(desc(calls.createdAt))
        .limit(LIMIT)
        .all()
        .map((c) => ({
          at: iso(c.startedAt ?? c.createdAt),
          business: c.business,
          goal: c.goal,
          status: c.status,
          minutes: c.durationSecs ? Math.round((c.durationSecs / 60) * 10) / 10 : null,
          _href: `/call/${c.id}`,
        })),
    }),
  },
  watchers: {
    label: 'Pages watched for you and what they show now',
    read: (db: Db): SourceRows => ({
      columns: [
        { key: 'title', label: 'Watching', type: 'text' },
        { key: 'want', label: 'Tell you when', type: 'text' },
        { key: 'status', label: 'Status', type: 'text' },
        { key: 'lastCheckedAt', label: 'Last checked', type: 'date' },
      ],
      rows: db
        .select()
        .from(watchers)
        .orderBy(desc(watchers.createdAt))
        .limit(LIMIT)
        .all()
        .map((w) => ({
          title: w.title ?? w.url,
          want: w.want,
          status: w.status,
          lastCheckedAt: iso(w.lastCheckedAt),
          _href: `/watcher/${w.id}`,
        })),
    }),
  },
} as const;

export type TableSource = keyof typeof TABLE_SOURCES;
export const TABLE_SOURCE_NAMES = Object.keys(TABLE_SOURCES) as [TableSource, ...TableSource[]];
