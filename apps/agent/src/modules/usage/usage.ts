import { USAGE } from '@rusuban/shared';
import { and, eq, gte, sql } from 'drizzle-orm';
import { clock } from '../../core/clock.ts';
import { localParts, ownerZone, wallToInstant } from '../../core/localtime.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import type { Db } from '../../db/client.ts';
import { usage } from '../../db/schema.ts';

/**
 * Usage (PLAN C14): every gateway request counted per service, model tokens with an estimated
 * cost, call and browser minutes, wakes. A monthly limit on the estimated spend pauses background
 * work (checks, watchers, routines) until the next month or a higher limit; what the owner starts
 * keeps working.
 */

const LIMIT_SETTING = 'usage.limitUsd';
const NOTIFIED_SETTING = 'usage.limitNotified';

/** Composio serves several sources; the tool slug in the path says which one a call was for. */
const COMPOSIO_TOOLKITS: [RegExp, string][] = [
  [/\/GMAIL_/i, 'gmail'],
  [/\/GOOGLECALENDAR_/i, 'calendar'],
  [/\/GOOGLEDRIVE_/i, 'drive'],
];

/** The service a gateway request counts against. */
export function serviceFor(provider: string, path: string): string {
  if (provider === 'composio') {
    for (const [re, service] of COMPOSIO_TOOLKITS) if (re.test(path)) return service;
  }
  return provider;
}

export function recordCall(db: Db, provider: string, path: string): void {
  db.insert(usage)
    .values({ service: serviceFor(provider, path), unit: 'call', units: 1 })
    .run();
}

export function recordUnits(
  db: Db,
  row: { service: string; unit: string; units: number; jobId?: string; costMicros?: number },
): void {
  if (!(row.units > 0)) return;
  db.insert(usage)
    .values({
      service: row.service,
      unit: row.unit,
      units: row.units,
      jobId: row.jobId ?? null,
      costMicros: row.costMicros ?? 0,
    })
    .run();
}

export interface TokenCounts {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
}

/** Estimated cost in micro-dollars, or 0 for a model without a published price here. */
export function modelCostMicros(modelId: string, t: TokenCounts): number {
  const price = USAGE.pricesPerMTok[modelId];
  if (!price) return 0;
  const cached = Math.min(t.cachedInputTokens ?? 0, t.inputTokens ?? 0);
  const fresh = (t.inputTokens ?? 0) - cached;
  // USD per million tokens equals micro-dollars per token.
  return Math.round(
    fresh * price.input + cached * price.cachedInput + (t.outputTokens ?? 0) * price.output,
  );
}

/** Start of the owner's local month containing `now`. */
export function monthStart(db: Db, now = clock.now()): number {
  const tz = ownerZone(db);
  const [y, m] = localParts(now, tz).day.split('-').map(Number);
  return wallToInstant(Date.UTC(y ?? 1970, (m ?? 1) - 1, 1), tz);
}

export function monthKey(db: Db, now = clock.now()): string {
  return localParts(now, ownerZone(db)).day.slice(0, 7);
}

export function spentThisMonthMicros(db: Db): number {
  return (
    db
      .select({ n: sql<number>`coalesce(sum(${usage.costMicros}), 0)` })
      .from(usage)
      .where(gte(usage.at, monthStart(db)))
      .get()?.n ?? 0
  );
}

export function monthlyLimitUsd(db: Db): number | null {
  return getSetting<number>(db, LIMIT_SETTING) ?? null;
}

export function setMonthlyLimit(db: Db, usd: number | null): void {
  setSetting(db, LIMIT_SETTING, usd);
  setSetting(db, NOTIFIED_SETTING, null);
}

export function overLimit(db: Db): boolean {
  const limit = monthlyLimitUsd(db);
  return limit !== null && spentThisMonthMicros(db) >= limit * 1_000_000;
}

/** True the first time in a month the limit stops background work (the owner is told once). */
export function claimLimitNotice(db: Db): boolean {
  const key = monthKey(db);
  if (getSetting<string>(db, NOTIFIED_SETTING) === key) return false;
  setSetting(db, NOTIFIED_SETTING, key);
  return true;
}

export interface ServiceUsage {
  service: string;
  unit: string;
  units: number;
  costMicros: number;
  lastAt: number;
}

export function usageThisMonth(db: Db): {
  since: number;
  services: ServiceUsage[];
  spentMicros: number;
  limitUsd: number | null;
  jobs: { jobId: string; costMicros: number; units: number }[];
} {
  const since = monthStart(db);
  const services = db
    .select({
      service: usage.service,
      unit: usage.unit,
      units: sql<number>`sum(${usage.units})`,
      costMicros: sql<number>`sum(${usage.costMicros})`,
      lastAt: sql<number>`max(${usage.at})`,
    })
    .from(usage)
    .where(gte(usage.at, since))
    .groupBy(usage.service, usage.unit)
    .all();
  const jobs = db
    .select({
      jobId: usage.jobId,
      costMicros: sql<number>`sum(${usage.costMicros})`,
      units: sql<number>`sum(${usage.units})`,
    })
    .from(usage)
    .where(and(gte(usage.at, since), sql`${usage.jobId} is not null`))
    .groupBy(usage.jobId)
    .orderBy(sql`sum(${usage.costMicros}) desc, sum(${usage.units}) desc`)
    .limit(20)
    .all()
    .map((j) => ({ ...j, jobId: j.jobId ?? '' }));
  return {
    since,
    services: services.sort((a, b) => b.costMicros - a.costMicros || b.units - a.units),
    spentMicros: services.reduce((n, s) => n + s.costMicros, 0),
    limitUsd: monthlyLimitUsd(db),
    jobs,
  };
}

/** When a service was last used and how many calls it made this month (Connections). */
export function serviceCalls(db: Db): Map<string, { lastAt: number; calls: number }> {
  const since = monthStart(db);
  const rows = db
    .select({
      service: usage.service,
      lastAt: sql<number>`max(${usage.at})`,
      calls: sql<number>`sum(case when ${usage.at} >= ${since} then ${usage.units} else 0 end)`,
    })
    .from(usage)
    .where(eq(usage.unit, 'call'))
    .groupBy(usage.service)
    .all();
  return new Map(rows.map((r) => [r.service, { lastAt: r.lastAt, calls: r.calls }]));
}
