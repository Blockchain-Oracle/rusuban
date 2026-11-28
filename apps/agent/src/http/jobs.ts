import { Hono } from 'hono';
import { gateway } from '../core/gateway.ts';
import { deleteJob, JOB_KINDS, type JobKind } from '../modules/jobs/delete.ts';
import type { AppEnv, Deps } from './context.ts';

/** Delete any job you can see (research, calls, watchers, code tasks, live pages, cases). */
export function jobRoutes({ db, config, log }: Deps) {
  const app = new Hono<AppEnv>();
  app.delete('/jobs/:kind/:id', async (c) => {
    const kind = c.req.param('kind') as JobKind;
    if (!JOB_KINDS.includes(kind)) return c.json({ error: 'bad_request' }, 400);
    const gw = await gateway(db, log).catch(() => null);
    const r = await deleteJob(db, config, gw, kind, c.req.param('id'));
    if (!r.deleted) return c.json({ error: r.error }, r.error === 'not_found' ? 404 : 409);
    return c.json(r);
  });
  return app;
}
