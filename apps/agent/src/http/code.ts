import { CODE } from '@rusuban/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { PICKED_REPOS, pickedRepos } from '../approvals/kinds-code.ts';
import { getApproval, viewOf } from '../approvals/store.ts';
import { clock } from '../core/clock.ts';
import { gateway } from '../core/gateway.ts';
import { setSetting } from '../core/settings.ts';
import { codeFiles } from '../db/schema.ts';
import { listRepos, REPO_NAME } from '../integrations/github.ts';
import {
  cancelLogin,
  loginState,
  signOut,
  startLogin,
  WorkshopError,
  workshopConfigured,
  workshopStatus,
} from '../integrations/workshop.ts';
import {
  archiveApp,
  buildApp,
  createApp,
  getApp,
  listApps,
  proposePublish,
  proposeShare,
  publicApp,
  revokeShare,
  sharesFor,
} from '../modules/apps/apps.ts';
import { DATASET_NAMES, DATASETS, snapshot } from '../modules/apps/data.ts';
import { framed } from '../modules/apps/render.ts';
import {
  cancelTask,
  createTask,
  engineChoice,
  getTask,
  listTasks,
  publicTask,
  raiseCard,
  runTask,
  setEngineChoice,
} from '../modules/code/code.ts';
import type { AppEnv, Deps } from './context.ts';

const engineBody = z.union([
  z.object({ engine: z.literal('codex'), auth: z.enum(['chatgpt', 'api_key']) }),
  z.object({ engine: z.literal('claude'), auth: z.literal('api_key') }),
]);
const reposBody = z.object({
  repos: z.array(z.string().regex(REPO_NAME)).max(CODE.maxPickedRepos),
});
const taskBody = z.object({
  repo: z.string().regex(REPO_NAME),
  task: z.string().trim().min(5).max(4_000),
  branch: z.string().trim().max(200).optional(),
});
const appBody = z.object({
  title: z.string().trim().min(2).max(80),
  want: z.string().trim().min(5).max(2_000),
  scopes: z.array(z.enum(DATASET_NAMES)).min(1).max(6),
});

function workshopError(err: unknown): { error: string; status: 502 | 503 } {
  if (err instanceof WorkshopError)
    return { error: err.message, status: err.status === 503 ? 503 : 502 };
  return { error: 'The workshop did not answer. It may be waking; try again.', status: 502 };
}

/** Code tasks, the coding agent's sign-in, the repo picker and mini-apps (PLAN S08). */
export function codeRoutes({ db, config, log }: Deps) {
  const app = new Hono<AppEnv>();
  const gw = () => gateway(db, log);

  // ── Setup: engine, sign-in, repos ────────────────────────────────────────

  app.get('/code/setup', async (c) => {
    const base = {
      configured: workshopConfigured(config),
      choice: engineChoice(db),
      repos: pickedRepos(db),
    };
    if (!base.configured) return c.json({ ...base, workshop: null, workshopError: 'not_set_up' });
    // Lists only need the choice and the repos; asking the workshop would wake its Sprite.
    if (c.req.query('light') === '1')
      return c.json({ ...base, workshop: null, workshopError: null });
    try {
      return c.json({ ...base, workshop: await workshopStatus(config), workshopError: null });
    } catch (err) {
      return c.json({ ...base, workshop: null, workshopError: workshopError(err).error });
    }
  });

  app.put('/code/engine', async (c) => {
    const parsed = engineBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    setEngineChoice(db, parsed.data);
    return c.json({ choice: parsed.data });
  });

  app.post('/code/login/start', async (c) => {
    try {
      return c.json(await startLogin(config));
    } catch (err) {
      const e = workshopError(err);
      return c.json({ error: e.error }, e.status);
    }
  });
  app.get('/code/login', async (c) => {
    try {
      return c.json(await loginState(config));
    } catch (err) {
      const e = workshopError(err);
      return c.json({ error: e.error }, e.status);
    }
  });
  app.post('/code/login/cancel', async (c) => {
    await cancelLogin(config).catch(() => {});
    return c.json({ ok: true });
  });
  app.post('/code/logout', async (c) => {
    try {
      await signOut(config);
      return c.json({ ok: true });
    } catch (err) {
      const e = workshopError(err);
      return c.json({ error: e.error }, e.status);
    }
  });

  app.get('/code/repos/available', async (c) => {
    const client = await gw();
    if (!client?.has('github')) return c.json({ error: 'github_not_connected' }, 409);
    const picked = new Set(pickedRepos(db).map((r) => r.toLowerCase()));
    const repos = await listRepos(client);
    return c.json({
      items: repos.map((r) => ({ ...r, picked: picked.has(r.fullName.toLowerCase()) })),
    });
  });

  /** Only repos the owner can push to, as GitHub lists them right now, can be picked. */
  app.put('/code/repos', async (c) => {
    const parsed = reposBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const client = await gw();
    if (!client?.has('github')) return c.json({ error: 'github_not_connected' }, 409);
    const known = new Map(
      (await listRepos(client)).map((r) => [r.fullName.toLowerCase(), r.fullName]),
    );
    const repos = [...new Set(parsed.data.repos.map((r) => r.toLowerCase()))]
      .map((r) => known.get(r))
      .filter((r): r is string => Boolean(r));
    setSetting(db, PICKED_REPOS, repos);
    return c.json({ repos });
  });

  // ── Code tasks ───────────────────────────────────────────────────────────

  app.get('/code/tasks', (c) => c.json({ items: listTasks(db).map(publicTask) }));

  app.get('/code/tasks/:id', (c) => {
    const t = getTask(db, c.req.param('id'));
    if (!t) return c.json({ error: 'not_found' }, 404);
    const files = db
      .select({ path: codeFiles.path, status: codeFiles.status, binary: codeFiles.binary })
      .from(codeFiles)
      .where(eq(codeFiles.taskId, t.id))
      .all();
    return c.json({
      task: publicTask(t),
      diff: t.diff,
      files,
      approval: t.approvalId ? viewOf(getApproval(db, t.approvalId)) : null,
    });
  });

  app.post('/code/tasks', async (c) => {
    const parsed = taskBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const r = createTask(db, config, parsed.data);
    if (!r.ok) return c.json({ error: r.error }, 409);
    void gw().then((client) => runTask(db, config, client, r.task.id, log));
    return c.json(publicTask(r.task), 201);
  });

  app.post('/code/tasks/:id/cancel', async (c) => {
    const t = await cancelTask(db, config, c.req.param('id'));
    return t ? c.json(publicTask(t)) : c.json({ error: 'not_found' }, 404);
  });

  /** Asks again after a "no" (the owner looked at the diff again). */
  app.post('/code/tasks/:id/card', async (c) => {
    const client = await gw();
    if (!client) return c.json({ error: 'gateway_unavailable' }, 503);
    // The owner's own tap: a "no" given before it doesn't block this card (Codex S08 #17).
    const id = await raiseCard(db, config, client, c.req.param('id'), clock.now());
    return id ? c.json({ approvalId: id }) : c.json({ error: 'not_ready' }, 409);
  });

  // ── Mini-apps ────────────────────────────────────────────────────────────

  app.get('/mini-apps/datasets', (c) =>
    c.json({ items: DATASET_NAMES.map((name) => ({ name, label: DATASETS[name].label })) }),
  );

  app.get('/mini-apps', (c) => c.json({ items: listApps(db).map(publicApp) }));

  app.get('/mini-apps/:id', (c) => {
    const a = getApp(db, c.req.param('id'));
    if (!a || a.status === 'archived') return c.json({ error: 'not_found' }, 404);
    const preview = c.req.query('preview') === '1' || !a.publishedHtml;
    const html = preview ? a.draftHtml : a.publishedHtml;
    const scopes = preview ? a.scopes : (a.publishedScopes ?? []);
    return c.json({
      app: publicApp(a),
      preview,
      doc: html ? framed(html, snapshot(db, scopes)) : null,
      approval: a.approvalId ? viewOf(getApproval(db, a.approvalId)) : null,
      shares: sharesFor(db, a.id).map((s) => ({
        id: s.id,
        status: s.status,
        version: s.version,
        views: s.views,
        url: s.token && config.PUBLIC_URL ? `${config.PUBLIC_URL}/s/${s.token}` : null,
        createdAt: s.createdAt,
      })),
    });
  });

  app.post('/mini-apps', async (c) => {
    const parsed = appBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const r = createApp(db, config, parsed.data);
    if (!r.ok) return c.json({ error: r.error }, 409);
    void gw().then((client) => buildApp(db, config, client, r.app.id, log));
    return c.json(publicApp(r.app), 201);
  });

  app.post('/mini-apps/:id/rebuild', async (c) => {
    const body = z
      .object({
        want: z.string().trim().min(5).max(2_000),
        scopes: z.array(z.enum(DATASET_NAMES)).min(1).max(6).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    const a = getApp(db, c.req.param('id'));
    if (!body.success || !a) return c.json({ error: 'bad_request' }, 400);
    const r = createApp(db, config, {
      title: a.title,
      want: body.data.want,
      scopes: body.data.scopes ?? a.scopes,
      appId: a.id,
    });
    if (!r.ok) return c.json({ error: r.error }, 409);
    void gw().then((client) => buildApp(db, config, client, a.id, log));
    return c.json(publicApp(r.app));
  });

  app.post('/mini-apps/:id/publish', async (c) => {
    const id = await proposePublish(db, config, await gw(), c.req.param('id'), clock.now());
    return id ? c.json({ approvalId: id }) : c.json({ error: 'nothing_to_publish' }, 409);
  });

  app.post('/mini-apps/:id/share', async (c) => {
    const client = await gw();
    if (!client) return c.json({ error: 'gateway_unavailable' }, 503);
    const r = await proposeShare(db, config, client, c.req.param('id'));
    return 'error' in r ? c.json(r, 409) : c.json(r);
  });

  app.post('/mini-apps/:id/shares/:shareId/revoke', (c) =>
    revokeShare(db, c.req.param('id'), c.req.param('shareId'))
      ? c.json({ ok: true })
      : c.json({ error: 'not_found' }, 404),
  );

  app.post('/mini-apps/:id/archive', (c) => {
    const a = archiveApp(db, c.req.param('id'));
    return a ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404);
  });

  return app;
}
