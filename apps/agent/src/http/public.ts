import { MS, STREAM } from '@rusuban/shared';
import { and, count, gt, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { rateLimiter } from 'hono-rate-limiter';
import { recentActivity } from '../core/activity.ts';
import { clock } from '../core/clock.ts';
import { activity, devices } from '../db/schema.ts';
import { toPublic } from '../public/redact.ts';
import { type AppEnv, clientIp, type Deps } from './context.ts';

const RECENT_SCAN = 200;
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

  app.get('/state', (c) => {
    const dayAgo = clock.now() - MS.day;
    const recent = recentActivity(db, RECENT_SCAN)
      .map(toPublic)
      .filter((r) => r !== null)
      .slice(0, RECENT_SHOWN);
    const actions24h =
      db.select({ n: count() }).from(activity).where(gt(activity.at, dayAgo)).get()?.n ?? 0;
    const pairedDevices =
      db
        .select({ n: count() })
        .from(devices)
        .where(and(isNull(devices.revokedAt)))
        .get()?.n ?? 0;
    c.header('cache-control', 'no-store');
    return c.json({
      agent: {
        name: 'Rusuban',
        state: 'awake',
        version: config.RUSUBAN_VERSION,
        awakeSince: startedAt,
      },
      stats: { activity24h: actions24h, pairedDevices },
      recent,
      pollMs: STREAM.publicPollMs,
    });
  });

  return app;
}
