import { Hono } from 'hono';
import { z } from 'zod';
import { getResearch, listResearch, startResearch } from '../modules/research/research.ts';
import type { AppEnv, Deps } from './context.ts';

/** At most this many research jobs at once (each reads several sources with the brain). */
const MAX_RUNNING = 2;

/** Research: start one (Work → Research), list them, open one with its sources and quotes. */
export function researchRoutes({ db, config, log }: Deps) {
  const app = new Hono<AppEnv>();

  app.get('/research', (c) => c.json({ items: listResearch(db) }));

  app.get('/research/:id', (c) => {
    const r = getResearch(db, c.req.param('id'));
    return r ? c.json(r) : c.json({ error: 'not_found' }, 404);
  });

  app.post('/research', async (c) => {
    const body = z
      .object({ question: z.string().trim().min(8).max(500) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    if (listResearch(db, 20).filter((r) => r.status === 'running').length >= MAX_RUNNING)
      return c.json({ error: 'busy' }, 429);
    const id = startResearch(db, config, { question: body.data.question }, log);
    return c.json({ id }, 201);
  });

  /** A research that didn't finish, run again: same question, same thread, a fresh page. */
  app.post('/research/:id/retry', (c) => {
    const r = getResearch(db, c.req.param('id'));
    if (!r) return c.json({ error: 'not_found' }, 404);
    if (r.status === 'running') return c.json({ error: 'still_running' }, 409);
    if (listResearch(db, 20).filter((x) => x.status === 'running').length >= MAX_RUNNING)
      return c.json({ error: 'busy' }, 429);
    const id = startResearch(
      db,
      config,
      { question: r.question, conversationId: r.conversationId },
      log,
    );
    return c.json({ id }, 201);
  });

  return app;
}
