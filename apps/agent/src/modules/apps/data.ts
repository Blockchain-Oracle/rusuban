import { CODE } from '@rusuban/shared';
import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { activity, calls, cases, codeTasks, items, payments, watchers } from '../../db/schema.ts';
import { subscriptions } from '../money/payments.ts';

/**
 * What a mini-app may see. Each dataset is a fixed, read-only projection of
 * Rusuban's own records: no phone numbers, no message bodies, no ids that act on anything. The
 * builder gets only the shape and a made-up sample; the real rows reach the page in the app (and
 * in a share link, as the snapshot the owner approved).
 */

interface Dataset {
  /** Plain words for the publish and share cards. */
  label: string;
  schema: Record<string, string>;
  sample: () => Record<string, unknown>[];
  read: (db: Db) => Record<string, unknown>[];
}

const DAY = 86_400_000;
const t0 = Date.UTC(2026, 10, 1);

export const DATASETS = {
  money: {
    label: 'Money back: merchants, amounts, stages and dates',
    schema: {
      merchant: 'string — who owes or charged the money',
      kind: 'string — refund_owed | bill_increase | trial_converting | duplicate_charge | delay_claim | warranty | other',
      stage: 'string — found | drafted | sent | replied | resolved | dismissed',
      amountMinor: 'number | null — amount at stake in minor units (cents)',
      currency: 'string | null — ISO code, e.g. USD',
      recoveredMinor: 'number | null — money actually recovered, minor units',
      openedAt: 'number — epoch ms',
      resolvedAt: 'number | null — epoch ms',
    },
    sample: () => [
      {
        merchant: 'Example Air',
        kind: 'delay_claim',
        stage: 'sent',
        amountMinor: 25000,
        currency: 'EUR',
        recoveredMinor: null,
        openedAt: t0,
        resolvedAt: null,
      },
      {
        merchant: 'Sample Streaming',
        kind: 'bill_increase',
        stage: 'resolved',
        amountMinor: 300,
        currency: 'USD',
        recoveredMinor: 300,
        openedAt: t0 + 2 * DAY,
        resolvedAt: t0 + 9 * DAY,
      },
      {
        merchant: 'Demo Shop',
        kind: 'refund_owed',
        stage: 'found',
        amountMinor: 4599,
        currency: 'USD',
        recoveredMinor: null,
        openedAt: t0 + 5 * DAY,
        resolvedAt: null,
      },
    ],
    read: (db) =>
      db
        .select()
        .from(cases)
        .orderBy(desc(cases.createdAt))
        .limit(CODE.appRowLimit)
        .all()
        .map((c) => ({
          merchant: c.merchant,
          kind: c.kind,
          stage: c.stage,
          amountMinor: c.amountMinor,
          currency: c.currency,
          recoveredMinor: c.recoveredMinor,
          openedAt: c.createdAt,
          resolvedAt: c.resolvedAt,
        })),
  },
  calls: {
    label: 'Phone calls: businesses, goals, status and outcomes (no numbers)',
    schema: {
      business: 'string',
      goal: 'string — what the call was for',
      status:
        'string — awaiting_ok | dialing | in_progress | done | failed | not_placed | uncertain',
      summary: 'string | null — what happened on the call',
      startedAt: 'number | null — epoch ms',
      durationSecs: 'number | null',
    },
    sample: () => [
      {
        business: 'Example Pharmacy',
        goal: 'Ask if they stock a product',
        status: 'done',
        summary: 'They have it in stock until Friday.',
        startedAt: t0,
        durationSecs: 94,
      },
      {
        business: 'Sample Airline',
        goal: 'Chase a refund',
        status: 'failed',
        summary: null,
        startedAt: t0 + DAY,
        durationSecs: null,
      },
    ],
    read: (db) =>
      db
        .select()
        .from(calls)
        .orderBy(desc(calls.createdAt))
        .limit(CODE.appRowLimit)
        .all()
        .map((c) => ({
          business: c.business,
          goal: c.goal,
          status: c.status,
          summary: c.summary,
          startedAt: c.startedAt,
          durationSecs: c.durationSecs,
        })),
  },
  watchers: {
    label: 'Watchers: pages, targets and latest readings',
    schema: {
      title: 'string',
      domain: 'string',
      kind: 'string — price_below | in_stock | changed | match',
      status: 'string — active | paused | done',
      targetMinor: 'number | null',
      currency: 'string | null',
      priceMinor: 'number | null — latest price seen',
      inStock: 'boolean | null',
      hits: 'number',
      lastCheckedAt: 'number | null — epoch ms',
    },
    sample: () => [
      {
        title: 'Rain jacket',
        domain: 'shop.example',
        kind: 'price_below',
        status: 'active',
        targetMinor: 12000,
        currency: 'USD',
        priceMinor: 12999,
        inStock: true,
        hits: 0,
        lastCheckedAt: t0,
      },
      {
        title: 'Concert tickets',
        domain: 'tickets.example',
        kind: 'in_stock',
        status: 'active',
        targetMinor: null,
        currency: null,
        priceMinor: null,
        inStock: false,
        hits: 2,
        lastCheckedAt: t0 + DAY,
      },
    ],
    read: (db) =>
      db
        .select()
        .from(watchers)
        .orderBy(desc(watchers.updatedAt))
        .limit(CODE.appRowLimit)
        .all()
        .map((w) => {
          const v = (w.lastValue ?? {}) as { price?: { minor?: number }; inStock?: boolean | null };
          return {
            title: w.title ?? w.domain,
            domain: w.domain,
            kind: w.kind,
            status: w.status,
            targetMinor: w.targetMinor,
            currency: w.currency,
            priceMinor: v.price?.minor ?? null,
            inStock: v.inStock ?? null,
            hits: w.hitCount,
            lastCheckedAt: w.lastCheckedAt,
          };
        }),
  },
  needs_you: {
    label: 'Needs-you items: titles, senders, sources and why they matter',
    schema: {
      title: 'string',
      sender: 'string | null — a person or company name',
      source: 'string — gmail | calendar | drive | slack | box | agentmail | watcher',
      occurredAt: 'number — epoch ms',
      urgency: 'number | null — 0 to 1',
      why: 'string | null — one line on why it needs the owner',
    },
    sample: () => [
      {
        title: 'Can we move Thursday?',
        sender: 'A colleague',
        source: 'gmail',
        occurredAt: t0,
        urgency: 0.8,
        why: 'Asks you to pick a new time',
      },
      {
        title: 'Quarterly review',
        sender: null,
        source: 'calendar',
        occurredAt: t0 + DAY,
        urgency: 0.5,
        why: 'Starts tomorrow at 10:00',
      },
    ],
    read: (db) =>
      db
        .select()
        .from(items)
        .where(and(eq(items.bucket, 'needs_you'), eq(items.status, 'open')))
        .orderBy(desc(items.occurredAt))
        .limit(CODE.appRowLimit)
        .all()
        .map((i) => ({
          title: i.title,
          sender: i.sender,
          source: i.source,
          occurredAt: i.occurredAt,
          urgency: i.urgency,
          why: i.why,
        })),
  },
  activity: {
    label: 'Activity: what your agent did and how it went',
    schema: {
      at: 'number — epoch ms',
      kind: 'string — e.g. email.send, triage, call.place',
      title: 'string',
      outcome: 'string — done | failed | not_run | uncertain | info',
      startedBy: 'string — you | routine | item | nobody | system',
    },
    sample: () => [
      { at: t0, kind: 'email.send', title: 'Sent a reply', outcome: 'done', startedBy: 'you' },
      {
        at: t0 + 3_600_000,
        kind: 'triage',
        title: 'Sorted 12 new emails',
        outcome: 'info',
        startedBy: 'routine',
      },
    ],
    read: (db) =>
      db
        .select()
        .from(activity)
        .where(eq(activity.hideFromLiveView, false))
        .orderBy(desc(activity.id))
        .limit(CODE.appRowLimit)
        .all()
        .map((a) => ({
          at: a.at,
          kind: a.kind,
          title: a.title,
          outcome: a.outcome,
          startedBy: a.startedBy,
        })),
  },
  code: {
    label: 'Code tasks: repos, status and pull requests',
    schema: {
      repo: 'string — owner/name',
      status:
        'string — queued | running | ready | no_changes | failed | cancelled | pr_open | pr_closed',
      files: 'number | null',
      additions: 'number | null',
      deletions: 'number | null',
      prUrl: 'string | null',
      createdAt: 'number — epoch ms',
    },
    sample: () => [
      {
        repo: 'someone/example-app',
        status: 'pr_open',
        files: 3,
        additions: 42,
        deletions: 5,
        prUrl: 'https://github.com/someone/example-app/pull/7',
        createdAt: t0,
      },
    ],
    read: (db) =>
      db
        .select()
        .from(codeTasks)
        .orderBy(desc(codeTasks.createdAt))
        .limit(CODE.appRowLimit)
        .all()
        .map((t) => ({
          repo: t.repo,
          status: t.status,
          files: t.stat?.files ?? null,
          additions: t.stat?.additions ?? null,
          deletions: t.stat?.deletions ?? null,
          prUrl: t.prUrl,
          createdAt: t.createdAt,
        })),
  },
  payments: {
    label: 'Payments: merchants, amounts, dates, card last 4 and status',
    schema: {
      merchant: 'string',
      product: 'string | null — plan or product',
      amountMinor:
        'number — minor units: cents for USD/EUR/NGN (divide by 100), whole units for JPY/KRW',
      currency: 'string — ISO code',
      status: 'string — paid | failed | refunded | upcoming',
      recurring: 'boolean',
      period: 'string | null — week | month | year',
      cardLast4: 'string | null',
      at: 'number — epoch ms',
      paidLater: 'boolean — a failed payment that went through later',
    },
    sample: () => [
      {
        merchant: 'Sample Streaming',
        product: 'Premium',
        amountMinor: 1299,
        currency: 'USD',
        status: 'paid',
        recurring: true,
        period: 'month',
        cardLast4: '4242',
        at: t0,
        paidLater: false,
      },
      {
        merchant: 'Demo Cloud',
        product: null,
        amountMinor: 500,
        currency: 'USD',
        status: 'failed',
        recurring: true,
        period: 'month',
        cardLast4: '4242',
        at: t0 + 3 * DAY,
        paidLater: true,
      },
    ],
    read: (db) =>
      db
        .select()
        .from(payments)
        .orderBy(desc(payments.occurredAt))
        .limit(CODE.appRowLimit)
        .all()
        .map((p) => ({
          merchant: p.merchant,
          product: p.product,
          amountMinor: p.amountMinor,
          currency: p.currency,
          status: p.status,
          recurring: p.recurring,
          period: p.period,
          cardLast4: p.cardLast4,
          at: p.occurredAt,
          paidLater: Boolean(p.paidLaterBy),
        })),
  },
  subscriptions: {
    label: 'Subscriptions: what keeps charging, how much and when next',
    schema: {
      merchant: 'string',
      product: 'string | null',
      amountMinor:
        'number — minor units: cents for USD/EUR/NGN (divide by 100), whole units for JPY/KRW',
      currency: 'string — ISO code',
      period: 'string | null — week | month | year',
      lastPaidAt: 'number | null — epoch ms',
      nextAt: 'number | null — epoch ms, the next expected charge',
      payments: 'number — charges seen',
    },
    sample: () => [
      {
        merchant: 'Sample Streaming',
        product: 'Premium',
        amountMinor: 1299,
        currency: 'USD',
        period: 'month',
        lastPaidAt: t0,
        nextAt: t0 + 30 * DAY,
        payments: 3,
      },
    ],
    read: (db) => subscriptions(db).map((s) => ({ ...s, merchantDomain: undefined })),
  },
} satisfies Record<string, Dataset>;

export type DatasetName = keyof typeof DATASETS;
export const DATASET_NAMES = Object.keys(DATASETS) as [DatasetName, ...DatasetName[]];

export function isDataset(s: string): s is DatasetName {
  return Object.hasOwn(DATASETS, s);
}

export function scopeText(scopes: string[]): string {
  return scopes
    .filter(isDataset)
    .map((s) => DATASETS[s].label)
    .join('; ');
}

/** The builder's view: field shapes and made-up rows, keyed by dataset. */
export function schemaFor(scopes: string[]): {
  schema: Record<string, unknown>;
  sample: Record<string, unknown>;
} {
  const schema: Record<string, unknown> = {};
  const sample: Record<string, unknown> = {};
  for (const s of scopes.filter(isDataset)) {
    schema[s] = {
      description: DATASETS[s].label,
      rowFields: DATASETS[s].schema,
      type: 'array of rows',
    };
    sample[s] = DATASETS[s].sample();
  }
  return { schema, sample };
}

/** The real rows for the page, read fresh (in the app) or frozen into a share link. */
export function snapshot(db: Db, scopes: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = { generatedAt: Date.now() };
  for (const s of scopes.filter(isDataset)) out[s] = DATASETS[s].read(db);
  return out;
}

export function countsText(snap: Record<string, unknown>): string {
  return Object.entries(snap)
    .filter(([k, v]) => k !== 'generatedAt' && Array.isArray(v))
    .map(([k, v]) => `${(v as unknown[]).length} ${k.replace('_', '-')} rows`)
    .join(', ');
}
