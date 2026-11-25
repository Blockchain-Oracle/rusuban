import { createHash } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { WORKSHOP } from '@rusuban/shared';
import { bodyHash, precheck, verifyRequest, WORKSHOP_AUTH } from '@rusuban/sprites';
import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import { loadConfig, pathsFor } from './config.ts';
import {
  activeJob,
  BusyError,
  cancelJob,
  follow,
  forgetJob,
  gateways,
  jobInfo,
  jobMetaSchema,
  jobResult,
  pruneUploads,
  recoverJobs,
  startJob,
} from './jobs.ts';
import { account, cancelLogin, loginView, logout, startLogin } from './login.ts';
import { run } from './proc.ts';

/**
 * The workshop service (PLAN S08, §2.1, §2.8.5) on the rusuban-workshop Sprite. It runs coding
 * agents on repo copies and builds mini-apps; it has no GitHub, mail or payment connector, so
 * nothing it runs can push, send or spend. Its URL is public and every route but /health needs a
 * request signed by the agent.
 */

const config = loadConfig();
const paths = pathsFor(config);
const log = (msg: string) => console.log(`[workshop] ${msg}`);
const ctx = { config, paths, log };
const seen = new Map<string, number>();

const app = new Hono<{ Variables: { body: Uint8Array } }>();

app.get('/health', (c) =>
  c.json({ ok: true, service: 'rusuban-workshop', version: config.RUSUBAN_VERSION }),
);

/** When this process started: requests signed earlier are refused (the replay cache is new). */
const startedAt = Date.now();

/** Reads the body up to `limit` bytes; null past that, without buffering the rest. */
async function readCapped(req: Request, limit: number): Promise<Uint8Array | null> {
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

app.use('*', async (c, next) => {
  if (!config.WORKSHOP_SECRET)
    return c.json({ error: 'The workshop has no signing secret yet.' }, 503);
  const url = new URL(c.req.url);
  const ts = c.req.header(WORKSHOP_AUTH.tsHeader);
  const sig = c.req.header(WORKSHOP_AUTH.sigHeader);
  // Refused before a single body byte is read: unsigned, malformed or old requests.
  if (!precheck({ ts, sig }, Date.now(), startedAt).ok)
    return c.json({ error: 'Not signed by your agent.' }, 401);
  const isUpload = c.req.method === 'PUT' && url.pathname.startsWith('/uploads/');
  const limit = isUpload ? WORKSHOP.maxRepoBytes : 2 * 1024 * 1024;
  if (Number(c.req.header('content-length') ?? 0) > limit)
    return c.json({ error: 'Too large.' }, 413);
  const body = c.req.method === 'GET' ? new Uint8Array() : await readCapped(c.req.raw, limit);
  if (!body) return c.json({ error: 'Too large.' }, 413);
  const verdict = verifyRequest(
    config.WORKSHOP_SECRET,
    { method: c.req.method, path: url.pathname + url.search, ts, sig, bodySha: bodyHash(body) },
    seen,
    Date.now(),
    startedAt,
  );
  if (!verdict.ok) return c.json({ error: 'Not signed by your agent.' }, 401);
  c.set('body', body);
  await next();
});

async function version(cmd: string): Promise<string | null> {
  const r = await run(cmd, ['--version'], { timeoutMs: 15_000 });
  return r.code === 0 ? (r.stdout.trim().split('\n')[0] ?? null) : null;
}

app.get('/status', async (c) => {
  const [codex, claude, gw, acct] = await Promise.all([
    version('codex'),
    version('claude'),
    gateways(),
    account(paths),
  ]);
  return c.json({
    version: config.RUSUBAN_VERSION,
    busy: activeJob(),
    engines: {
      codex: {
        installed: Boolean(codex),
        version: codex,
        chatgpt: acct,
        apiKey: Boolean(gw.openai),
      },
      claude: { installed: Boolean(claude), version: claude, apiKey: Boolean(gw.anthropic) },
    },
    login: loginView(),
  });
});

app.post('/login/start', async (c) => c.json(await startLogin(paths)));
app.post('/login/cancel', (c) => {
  cancelLogin();
  return c.json(loginView());
});
app.get('/login', async (c) => c.json({ login: loginView(), account: await account(paths) }));
app.post('/logout', async (c) => {
  await logout(paths);
  return c.json({ ok: true });
});

/** The repo tarball, stored under its own hash; a job names it by that hash. */
app.put('/uploads/:sha', async (c) => {
  const sha = c.req.param('sha');
  const body = c.get('body');
  if (!/^[a-f0-9]{64}$/.test(sha) || createHash('sha256').update(body).digest('hex') !== sha)
    return c.json({ error: 'Upload does not match its hash.' }, 400);
  await mkdir(paths.uploads, { recursive: true });
  const tmp = join(paths.uploads, `${sha}.part`);
  await writeFile(tmp, body);
  await rename(tmp, join(paths.uploads, `${sha}.tgz`));
  return c.json({ ok: true, bytes: body.length });
});

app.post('/jobs', async (c) => {
  let meta: ReturnType<typeof jobMetaSchema.parse>;
  try {
    meta = jobMetaSchema.parse(JSON.parse(Buffer.from(c.get('body')).toString('utf8')));
  } catch {
    return c.json({ error: 'Bad job.' }, 400);
  }
  try {
    await startJob(ctx, meta);
    return c.json({ id: meta.id }, 202);
  } catch (err) {
    if (err instanceof BusyError) return c.json({ error: err.message, busy: err.jobId }, 409);
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.get('/jobs/:id', async (c) => {
  const info = await jobInfo(paths, c.req.param('id'));
  return info ? c.json(info) : c.json({ error: 'Unknown job.' }, 404);
});

app.get('/jobs/:id/result', async (c) => {
  const result = await jobResult(paths, c.req.param('id'));
  return result ? c.json(result) : c.json({ error: 'Not finished.' }, 404);
});

app.post('/jobs/:id/cancel', (c) => c.json({ cancelled: cancelJob(c.req.param('id')) }));
app.post('/jobs/:id/forget', async (c) =>
  c.json({ forgotten: await forgetJob(paths, c.req.param('id')) }),
);

/** Steps as NDJSON: everything after `after`, then live until the job ends. */
app.get('/jobs/:id/events', async (c) => {
  const id = c.req.param('id');
  const after = Number(c.req.query('after') ?? 0) || 0;
  c.header('content-type', 'application/x-ndjson');
  c.header('cache-control', 'no-store');
  c.header('x-accel-buffering', 'no');
  return stream(c, async (s) => {
    let ended = false;
    const lines: string[] = [];
    let wake: (() => void) | null = null;
    const push = (line: string) => {
      lines.push(line);
      wake?.();
    };
    const stopFollowing = await follow(
      paths,
      id,
      after,
      (e) => push(`${JSON.stringify(e)}\n`),
      () => {
        ended = true;
        wake?.();
      },
    );
    if (stopFollowing === false) {
      await s.write(`${JSON.stringify({ type: 'unknown' })}\n`);
      return;
    }
    s.onAbort(() => {
      stopFollowing();
      ended = true;
      wake?.();
    });
    const ping = setInterval(
      () => push(`${JSON.stringify({ type: 'ping', at: Date.now() })}\n`),
      15_000,
    );
    try {
      while (!s.aborted) {
        while (lines.length) await s.write(lines.shift() as string);
        if (ended) break;
        await new Promise<void>((r) => {
          wake = r;
        });
        wake = null;
      }
    } finally {
      clearInterval(ping);
      stopFollowing();
    }
  });
});

const recovered = await recoverJobs(paths);
await pruneUploads(paths);
await mkdir(paths.codexHome, { recursive: true, mode: 0o700 });
serve({ fetch: app.fetch, port: config.PORT }, (info) => {
  log(
    `listening on :${info.port} (version ${config.RUSUBAN_VERSION}${recovered ? `, ${recovered} interrupted job(s) marked failed` : ''}${config.WORKSHOP_SECRET ? '' : ', NO SIGNING SECRET'})`,
  );
});
