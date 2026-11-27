import { Hono } from 'hono';
import { z } from 'zod';
import { clock } from '../core/clock.ts';
import { isCloud } from '../core/mode.ts';
import { scheduleTimer } from '../core/timers.ts';
import { publicPage } from '../integrations/web.ts';
import { currencyOf, type Money, parseNumber, toMinor } from '../modules/money/amount.ts';
import {
  createWatcher,
  getWatcher,
  listWatchers,
  updateWatcher,
  watcherHitsFor,
} from '../modules/watchers/watchers.ts';
import type { AppEnv, Deps } from './context.ts';

/** Active watchers at once: fewer on Rusuban Cloud's shared credits (3 on a trial). */
export const maxActiveWatchers = () =>
  isCloud() ? (process.env.WORKSPACE_KIND === 'kept' ? 10 : 3) : 25;

const newBody = z.object({
  url: z.string().trim().min(8).max(2_000),
  want: z.string().trim().min(2).max(300),
  kind: z.enum(['price_below', 'in_stock', 'change', 'match']),
  target: z.string().trim().max(40).optional(),
  cadenceMinutes: z
    .number()
    .int()
    .min(15)
    .max(7 * 24 * 60)
    .optional(),
});

/** "$120", "120 USD", "₦45,000": a target price the owner typed. */
export function parseTarget(raw: string | undefined, fallbackCurrency?: string): Money | null {
  if (!raw) return null;
  const value = parseNumber(raw.match(/\d[\d,.\s]*\d|\d/)?.[0] ?? '');
  const currency = currencyOf(raw, fallbackCurrency ?? null);
  return value !== null && currency ? { minor: toMinor(value, currency), currency } : null;
}

/** Watchers. */
export function watcherRoutes({ db, worker }: Deps) {
  const app = new Hono<AppEnv>();

  app.get('/watchers', (c) => c.json({ items: listWatchers(db) }));

  app.get('/watchers/:id', (c) => {
    const w = getWatcher(db, c.req.param('id'));
    return w
      ? c.json({ watcher: w, hits: watcherHitsFor(db, w.id) })
      : c.json({ error: 'not_found' }, 404);
  });

  app.post('/watchers', async (c) => {
    const parsed = newBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    if (listWatchers(db).filter((w) => w.status === 'active').length >= maxActiveWatchers())
      return c.json({ error: 'too_many_watchers' }, 409);
    const target = parseTarget(parsed.data.target);
    if (parsed.data.kind === 'price_below' && !target) return c.json({ error: 'bad_target' }, 400);
    if (!(await publicPage(parsed.data.url))) return c.json({ error: 'bad_url' }, 400);
    try {
      const w = createWatcher(db, { ...parsed.data, target });
      void worker.kick('watcher.new');
      return c.json(w, 201);
    } catch (err) {
      return c.json({ error: 'bad_url', detail: String(err).slice(0, 200) }, 400);
    }
  });

  for (const [path, status] of [
    ['pause', 'paused'],
    ['resume', 'active'],
    ['stop', 'done'],
  ] as const) {
    app.post(`/watchers/:id/${path}`, (c) => {
      // Resuming counts against the same cap as creating.
      if (
        status === 'active' &&
        getWatcher(db, c.req.param('id'))?.status !== 'active' &&
        listWatchers(db).filter((x) => x.status === 'active').length >= maxActiveWatchers()
      )
        return c.json({ error: 'too_many_watchers' }, 409);
      const w = updateWatcher(db, c.req.param('id'), { status });
      if (!w) return c.json({ error: 'not_found' }, 404);
      if (status === 'active')
        scheduleTimer(db, { kind: 'watcher.check', ref: w.id, dueAt: clock.now() });
      return c.json(w);
    });
  }

  app.post('/watchers/:id/check', (c) => {
    const w = getWatcher(db, c.req.param('id'));
    if (!w) return c.json({ error: 'not_found' }, 404);
    // "Check now" at most once a minute: each look costs a page read.
    if (w.lastCheckedAt && clock.now() - w.lastCheckedAt < 60_000)
      return c.json({ error: 'too_soon' }, 429);
    scheduleTimer(db, { kind: 'watcher.check', ref: w.id, dueAt: clock.now() });
    void worker.kick('watcher.check');
    return c.json({ ok: true }, 202);
  });

  return app;
}
