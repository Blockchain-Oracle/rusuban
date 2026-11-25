import { HTTP, MS } from '@rusuban/shared';
import { insideSprite } from '@rusuban/sprites';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { clock } from './core/clock.ts';
import { usage } from './db/schema.ts';
import { apiRoutes } from './http/api.ts';
import type { AppEnv, Deps } from './http/context.ts';
import { hookRoutes } from './http/hooks.ts';
import { pairRoutes } from './http/pair.ts';
import { publicRoutes } from './http/public.ts';

/** A request after this much silence means the Sprite had gone to sleep (it idles out at ~30 s). */
const WAKE_GAP_MS = MS.minute;

/** Builds the HTTP app: /health, /pair, /api (device token), /public (redacted), /hooks (signed). */
export function createApp(deps: Deps) {
  const { config, db, worker } = deps;
  const startedAt = new Date();
  let lastRequestAt = 0;
  const app = new Hono<AppEnv>();

  // Wakes are counted from gaps between requests (a warm wake sends no event), for the heatmap.
  app.use('*', async (_c, next) => {
    const now = clock.now();
    if (now - lastRequestAt > WAKE_GAP_MS) {
      db.insert(usage).values({ service: 'sprite', unit: 'wake', units: 1, at: now }).run();
    }
    lastRequestAt = now;
    await next();
  });

  app.use(
    '*',
    bodyLimit({
      maxSize: HTTP.bodyLimitBytes,
      onError: (c) => c.json({ error: 'too_large' }, 413),
    }),
  );

  const appCors = cors({
    origin: config.WEB_ORIGINS,
    allowHeaders: ['Authorization', 'Content-Type', 'Last-Event-ID'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    maxAge: 600,
  });
  app.use('/api/*', appCors);
  app.use('/pair', appCors);

  // Any app request also drains due work (PLAN §2.5); it never delays the response.
  app.use('/api/*', async (_c, next) => {
    await next();
    void worker.kick('request').catch((err) => deps.log(`[worker] ${String(err)}`));
  });

  app.get('/health', (c) =>
    c.json({
      ok: true,
      name: 'rusuban-agent',
      version: config.RUSUBAN_VERSION,
      startedAt: startedAt.toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      insideSprite: insideSprite(),
    }),
  );

  app.route('/pair', pairRoutes(deps));
  app.route('/api', apiRoutes(deps));
  app.route('/public', publicRoutes(deps));
  app.route('/hooks', hookRoutes(deps));

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  app.onError((err, c) => {
    deps.log(`[agent] unhandled ${err.stack ?? String(err)}`);
    return c.json({ error: 'internal_error' }, 500);
  });

  return app;
}
