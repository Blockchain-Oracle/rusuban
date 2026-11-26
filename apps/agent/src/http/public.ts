import { MS, STREAM } from '@rusuban/shared';
import { and, count, desc, eq, gt, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { rateLimiter } from 'hono-rate-limiter';
import { clock } from '../core/clock.ts';
import { getSetting } from '../core/settings.ts';
import {
  activity,
  approvals,
  calls,
  cases,
  codeTasks,
  devices,
  errands,
  usage,
  watchers,
} from '../db/schema.ts';
import { formatMoney } from '../modules/money/amount.ts';
import { moneySummary } from '../modules/money/cases.ts';
import { ASK_VERB, type PublicLookups, toPublic } from '../public/redact.ts';
import { type AppEnv, clientIp, type Deps } from './context.ts';

/** The live view names the owner by first name only. */
function ownerFirstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first.slice(0, 40) : null;
}

const RECENT_SCAN = 300;
/** Mail hosts people use: a "merchant" sending from one of these is a person, not a business. */
const FREE_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
]);
/** The site's registrable name only (shop.example.co.uk → example.co.uk): no private subdomains. */
function siteName(host: string): string {
  const parts = host
    .toLowerCase()
    .replace(/^www\./, '')
    .split('.');
  const second = parts.at(-2) ?? '';
  const keep = parts.length > 2 && /^(co|com|org|net|ac|gov|edu)$/.test(second) ? 3 : 2;
  return parts.slice(-keep).join('.');
}
const WAITING_SHOWN = 6;
const RECENT_SHOWN = 30;
const PUBLIC_RATE_PER_MINUTE = 60;

/**
 * The redacted live view (PLAN C17, §2.8.10–11): polled JSON, never a held-open stream, so a
 * judge's open tab doesn't keep the Sprite awake. GET only, any origin, allowlisted fields only.
 */
export function publicRoutes({ db, config }: Deps) {
  const app = new Hono<AppEnv>();
  const startedAt = clock.now();
  app.use('*', cors({ origin: '*', allowMethods: ['GET'] }));
  app.use(
    '*',
    rateLimiter<AppEnv>({
      windowMs: MS.minute,
      limit: PUBLIC_RATE_PER_MINUTE,
      standardHeaders: 'draft-7',
      keyGenerator: (c) => clientIp(c).ip,
    }),
  );

  const look: PublicLookups = {
    // Read per request, so a name changed in Settings shows on the next poll.
    get owner() {
      return ownerFirstName(getSetting<string>(db, 'owner.name')) ?? undefined;
    },
    approvalKind: (id) =>
      id
        ? (db.select({ kind: approvals.kind }).from(approvals).where(eq(approvals.id, id)).get()
            ?.kind ?? null)
        : null,
    caseLine: (id) => {
      const c = id ? db.select().from(cases).where(eq(cases.id, id)).get() : undefined;
      if (!c) return null;
      // Only a business that sent from its own domain is named; a person (free mail, an address
      // in the name) stays "a merchant" (Codex S10 #2).
      const business =
        c.merchantDomain && !FREE_MAIL.has(c.merchantDomain) && !/[@\d]{3,}|@/.test(c.merchant)
          ? c.merchant.slice(0, 40)
          : 'a merchant';
      const amount =
        c.amountMinor !== null && c.currency
          ? ` · ${formatMoney({ minor: c.amountMinor, currency: c.currency })}`
          : '';
      return `${business}${amount}`;
    },
    watcherDomain: (id) => {
      const d = id
        ? db.select({ d: watchers.domain }).from(watchers).where(eq(watchers.id, id)).get()?.d
        : undefined;
      return d ? siteName(d) : null;
    },
  };

  app.get('/state', (c) => {
    const now = clock.now();
    const dayAgo = now - MS.day;
    const weekAgo = now - 7 * MS.day;
    const recent = db
      .select()
      .from(activity)
      .where(ne(activity.kind, 'tick'))
      .orderBy(desc(activity.id))
      .limit(RECENT_SCAN)
      .all()
      .map((r) => toPublic(r, look))
      .filter((r) => r !== null)
      .slice(0, RECENT_SHOWN);
    const n = (q: { n: number } | undefined) => q?.n ?? 0;
    const pending = db
      .select({ kind: approvals.kind, at: approvals.createdAt })
      .from(approvals)
      .where(eq(approvals.status, 'pending'))
      .orderBy(desc(approvals.createdAt))
      .all();
    const m = moneySummary(db);
    const fmt = (rec: Record<string, number>) =>
      Object.entries(rec)
        .filter(([, v]) => v > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([currency, minor]) => formatMoney({ minor, currency }));
    const inbox = getSetting<{ email?: string }>(db, 'agentmail.inbox')?.email ?? null;
    c.header('cache-control', 'no-store');
    return c.json({
      agent: {
        name: 'Rusuban',
        owner: look.owner ?? null,
        state: 'awake',
        version: config.RUSUBAN_VERSION,
        awakeSince: startedAt,
      },
      stats: {
        activity24h: n(
          db
            .select({ n: count() })
            .from(activity)
            .where(
              and(
                gt(activity.at, dayAgo),
                ne(activity.kind, 'tick'),
                eq(activity.hideFromLiveView, false),
              ),
            )
            .get(),
        ),
        wakes24h: n(
          db
            .select({ n: sql<number>`coalesce(sum(${usage.units}), 0)` })
            .from(usage)
            .where(and(eq(usage.service, 'sprite'), eq(usage.unit, 'wake'), gt(usage.at, dayAgo)))
            .get(),
        ),
        decided7d: n(
          db
            .select({ n: count() })
            .from(approvals)
            .where(and(isNotNull(approvals.decidedAt), gt(approvals.decidedAt, weekAgo)))
            .get(),
        ),
        pairedDevices: n(
          db.select({ n: count() }).from(devices).where(isNull(devices.revokedAt)).get(),
        ),
      },
      // Waiting on the owner: the action only, never who or what it says.
      waiting: {
        count: pending.length,
        items: pending
          .slice(0, WAITING_SHOWN)
          .map((p) => ({ ask: ASK_VERB[p.kind] ?? 'do something', at: p.at })),
      },
      money: { openCount: m.openCount, owed: fmt(m.open), recovered: fmt(m.recovered) },
      jobs: {
        watchers: n(
          db.select({ n: count() }).from(watchers).where(eq(watchers.status, 'active')).get(),
        ),
        calls: n(db.select({ n: count() }).from(calls).get()),
        codeTasks: n(db.select({ n: count() }).from(codeTasks).get()),
        errands: n(db.select({ n: count() }).from(errands).get()),
      },
      inbox,
      recent,
      pollMs: STREAM.publicPollMs,
    });
  });

  return app;
}
