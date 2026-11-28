import { HTTP, MS } from '@rusuban/shared';
import { insideSprite } from '@rusuban/sprites';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { clock } from './core/clock.ts';
import { usage } from './db/schema.ts';
import { apiRoutes } from './http/api.ts';
import type { AppEnv, Deps } from './http/context.ts';
import { exportLinkRoutes } from './http/exports.ts';
import { hookRoutes } from './http/hooks.ts';
import { internalRoutes } from './http/internal.ts';
import { pairRoutes } from './http/pair.ts';
import { paperLinkRoutes } from './http/papers.ts';
import { publicRoutes } from './http/public.ts';
import { tableDownloadRoutes } from './http/tables.ts';
import { voiceBrainRoutes } from './http/voice.ts';
import { activeShare } from './modules/apps/apps.ts';
import { framed, SHARE_CSP } from './modules/apps/render.ts';
import { UPLOAD_MAX_BYTES } from './modules/uploads/uploads.ts';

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

  // Attached files get a larger limit of their own; everything else stays small.
  const smallBodies = bodyLimit({
    maxSize: HTTP.bodyLimitBytes,
    onError: (c) => c.json({ error: 'too_large' }, 413),
  });
  const fileBodies = bodyLimit({
    maxSize: UPLOAD_MAX_BYTES + 64 * 1024,
    onError: (c) => c.json({ error: 'too_large' }, 413),
  });
  app.use('*', (c, next) =>
    c.req.method === 'POST' &&
    (c.req.path === '/api/files' || /^\/api\/papers\/folders\/[\w-]+\/upload$/.test(c.req.path))
      ? fileBodies(c, next)
      : smallBodies(c, next),
  );

  const appCors = cors({
    origin: config.WEB_ORIGINS,
    allowHeaders: ['Authorization', 'Content-Type', 'Last-Event-ID'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // The CSV export names its file in this header; the web app reads it across origins.
    exposeHeaders: ['Content-Disposition'],
    maxAge: 600,
  });
  app.use('/api/*', appCors);
  app.use('/pair', appCors);

  // Any app request also drains due work; it never delays the response.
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

  /**
   * A shared mini-app: read-only, the frozen snapshot the share card approved,
   * served with a sandbox CSP so the page has an opaque origin and no network.
   */
  app.get('/s/:token', (c) => {
    const share = activeShare(db, c.req.param('token'));
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    if (!share) return c.text('This link was turned off or never existed.', 404);
    c.header('Content-Security-Policy', SHARE_CSP);
    return c.html(framed(share.html, share.link.snapshot));
  });

  app.route('/pair', pairRoutes(deps));
  app.route('/api', apiRoutes(deps));
  app.route('/public', publicRoutes(deps));
  // A table's download link (signed, ten minutes): what a phone opens in its browser.
  app.route('/', tableDownloadRoutes(deps));
  // A paper's PDF and its reader (signed, ten minutes): what the app frames and phones open.
  app.route('/', paperLinkRoutes(deps));
  // A research brief or a call's transcript as a PDF (signed, ten minutes).
  app.route('/', exportLinkRoutes(deps));
  app.route('/hooks', hookRoutes(deps));
  // ElevenLabs reaches the brain behind voice here (it proves itself with its secret).
  app.route('/voice', voiceBrainRoutes(deps));
  app.route('/internal', internalRoutes(deps));

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  app.onError((err, c) => {
    deps.log(`[agent] unhandled ${err.stack ?? String(err)}`);
    return c.json({ error: 'internal_error' }, 500);
  });

  return app;
}
