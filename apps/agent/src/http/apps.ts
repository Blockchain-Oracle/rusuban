import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { gateway } from '../core/gateway.ts';
import { scheduleTimer } from '../core/timers.ts';
import { items } from '../db/schema.ts';
import { isBuiltInToolkit, sourceOfToolkit } from '../integrations/composio.ts';
import { pollApp } from '../modules/linked/feed.ts';
import {
  activeApp,
  cancelLink,
  catalogView,
  disconnectApp,
  type LinkedApp,
  linkedApp,
  listLinked,
  maxConnected,
  refreshLink,
  startLink,
} from '../modules/linked/linked.ts';
import { labelForTool } from '../modules/linked/policy.ts';
import type { AppEnv, Deps } from './context.ts';

/**
 * You → Apps: the catalogue (search and categories), connecting an app (its own sign-in page,
 * then this agent watches the account turn live), Check now, and Disconnect and forget.
 */

/** Shelves for browsing; Composio's own category ids (checked live), in the order people need them. */
/** Shelves under You → Apps, by Composio's category ids (its category names, slugged). */
export const APP_CATEGORIES = [
  { id: 'email', name: 'Email' },
  { id: 'productivity', name: 'Productivity' },
  { id: 'team-chat', name: 'Messaging' },
  { id: 'documents', name: 'Docs' },
  { id: 'file-management-&-storage', name: 'Files' },
  { id: 'scheduling-&-booking', name: 'Calendar & booking' },
  { id: 'developer-tools', name: 'Developer' },
  { id: 'crm', name: 'CRM' },
  { id: 'social-media-accounts', name: 'Social' },
] as const;

const SLUG = /^[a-z0-9_]{2,60}$/;
/** Where a finished sign-in may send the browser: our own site and app, or a local build. */
const CALLBACK_HOSTS = /^(?:[\w-]+\.)*(?:rusuban\.xyz|sslip\.io|localhost|127\.0\.0\.1)$/;

function okCallback(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (
      (u.protocol === 'https:' || (local && u.protocol === 'http:')) &&
      CALLBACK_HOSTS.test(u.hostname)
    )
      return u.toString();
  } catch {}
  return undefined;
}

/** A row as the app sees it (the account id stays on the agent). */
export function appView(db: Deps['db'], a: LinkedApp) {
  const n = db
    .select({ n: sql<number>`count(*)` })
    .from(items)
    .where(sql`${items.source} = ${a.slug}`)
    .get()?.n;
  return {
    slug: a.slug,
    name: a.name,
    logo: a.logo,
    status: a.status,
    statusReason: a.statusReason,
    categories: a.categories,
    startedAt: a.startedAt,
    connectedAt: a.connectedAt,
    redirectUrl: a.status === 'linking' ? a.redirectUrl : null,
    feed: a.feed
      ? {
          watches: a.feed.tool ? labelForTool(a.slug, a.feed.tool) : null,
          lastAt: a.feed.lastAt,
          error: a.feed.lastError === 'no_feed' ? null : a.feed.lastError,
          none: a.feed.lastError === 'no_feed',
        }
      : null,
    items: n ?? 0,
  };
}

export function appsRoutes({ db, config, worker, log }: Deps) {
  const app = new Hono<AppEnv>();
  const kick = (why: string) => void worker.kick(why).catch((e) => log(`[worker] ${String(e)}`));
  const gw = () => gateway(db, log);

  app.get('/apps', (c) =>
    c.json({
      items: listLinked(db).map((a) => appView(db, a)),
      limit: maxConnected(config),
      categories: APP_CATEGORIES,
    }),
  );

  app.get('/apps/catalog', async (c) => {
    const client = await gw();
    if (!client?.has('composio')) return c.json({ error: 'composio_not_connected' }, 503);
    const category = c.req.query('category');
    const page = await catalogView(db, client, config, {
      search: c.req.query('search')?.slice(0, 80),
      cursor: c.req.query('cursor') ?? null,
      category: APP_CATEGORIES.some((x) => x.id === category) ? category : undefined,
    });
    return c.json(page);
  });

  app.post('/apps/:slug/link', async (c) => {
    const slug = c.req.param('slug');
    if (!SLUG.test(slug)) return c.json({ error: 'bad_request' }, 400);
    const body = z
      .object({ callback: z.string().max(300).optional(), reconnect: z.boolean().optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    const client = await gw();
    if (!client?.has('composio')) return c.json({ error: 'composio_not_connected' }, 503);
    const r = await startLink(
      db,
      client,
      config,
      slug,
      okCallback(body.success ? body.data.callback : undefined),
      { reconnect: body.success ? body.data.reconnect : false },
    );
    if ('refused' in r) return c.json({ error: r.refused }, 409);
    if (r.app.status === 'active') kick('apps.connected');
    return c.json({ app: appView(db, r.app) });
  });

  // The app polls this while the sign-in page is open; it also asks Composio each time.
  app.get('/apps/:slug', async (c) => {
    const slug = c.req.param('slug');
    if (!SLUG.test(slug)) return c.json({ error: 'bad_request' }, 400);
    const client = await gw();
    const row = client
      ? await refreshLink(db, client, config, slug).catch(() => linkedApp(db, slug))
      : linkedApp(db, slug);
    if (!row) return c.json({ error: 'not_found' }, 404);
    if (row.status === 'active') kick('apps.connected');
    return c.json({ app: appView(db, row) });
  });

  app.post('/apps/:slug/cancel', async (c) => {
    const client = await gw();
    const ok = client ? await cancelLink(db, client, c.req.param('slug')) : false;
    return c.json({ ok });
  });

  app.post('/apps/:slug/check', async (c) => {
    const row = activeApp(db, c.req.param('slug'));
    const client = await gw();
    if (!row || !client) return c.json({ error: 'not_connected' }, 409);
    // Gmail, Calendar and Drive check on their own pollers.
    if (isBuiltInToolkit(row.slug)) {
      scheduleTimer(db, { kind: `poll.${sourceOfToolkit(row.slug)}`, dueAt: Date.now() });
      kick('apps.check');
      return c.json({ made: 0, app: appView(db, row) });
    }
    try {
      const made = await pollApp(db, client, config, row);
      if (made) kick('apps.check');
      return c.json({ made, app: appView(db, activeApp(db, row.slug) ?? row) });
    } catch (err) {
      return c.json({ error: 'check_failed', detail: String(err).slice(0, 300) }, 502);
    }
  });

  app.post('/apps/:slug/disconnect', async (c) => {
    const slug = c.req.param('slug');
    const body = z.object({ confirm: z.string() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success || body.data.confirm !== slug) return c.json({ error: 'bad_request' }, 400);
    const r = await disconnectApp(db, await gw(), config, slug);
    return r ? c.json(r) : c.json({ error: 'not_found' }, 404);
  });

  return app;
}
