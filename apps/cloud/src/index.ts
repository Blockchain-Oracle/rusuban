import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { type HttpBindings, serve } from '@hono/node-server';
import { type Context, Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { CLOUD, loadConfig } from './config.ts';
import { ensureTryInbox, routeTryInbox, sendMail } from './mail.ts';
import { normalEmail, Store, type Workspace } from './store.ts';
import {
  deleteWorkspace,
  ensureRunning,
  internal,
  isRunning,
  restart,
  runningCount,
  stop,
  sweep,
} from './workspaces.ts';

/**
 * Rusuban Cloud's hub, on its own Sprite. It gives a visitor their own agent with no setup (a
 * 24-hour trial they can keep with their email), signs anyone in by email to the agent that is
 * theirs (Cloud or self-hosted), passes each workspace its requests, mail and ticks, and holds
 * the limits. It never reads a workspace's data: each one is the agent's own process and folder.
 */

const cfg = loadConfig();
const store = new Store(cfg.DATA_ROOT);
const log = (m: string) => console.log(m);
type Env = { Bindings: HttpBindings };

// ── Owner commands (run on the Sprite with `sprite exec`) ─────────────────────
const [command, ...args] = process.argv.slice(2);
if (command === 'register') {
  // register <email> <agent-url>: an agent on its own Sprite that trusts this hub's owner secret.
  const [email, url] = args;
  if (!email?.includes('@') || !url?.startsWith('https://')) {
    console.error('usage: hub.mjs register <email> <https://agent-url>');
    process.exit(1);
  }
  store.state.directory[normalEmail(email)] = { kind: 'agent', url: url.replace(/\/+$/, '') };
  store.save();
  console.log('registered');
  process.exit(0);
}
if (command === 'drop-warm') {
  // After a deploy: the ready-made workspace ran the old agent; the next start makes a new one.
  for (const w of Object.values(store.state.workspaces))
    if (w.kind === 'warm') {
      rmSync(join(cfg.DATA_ROOT, 'w', w.id), { recursive: true, force: true });
      delete store.state.workspaces[w.id];
    }
  store.save();
  process.exit(0);
}
if (command === 'list') {
  for (const w of Object.values(store.state.workspaces))
    console.log(`${w.id} ${w.kind}${w.expiredAt ? ' (ended)' : ''} ${w.email ? 'with email' : ''}`);
  console.log(`${Object.keys(store.state.directory).length} sign-in entries`);
  process.exit(0);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const ipOf = (c: Context<Env>) =>
  c.req.header('fly-client-ip') ??
  c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
  c.env?.incoming?.socket?.remoteAddress ??
  'unknown';
const maskEmail = (e: string) => {
  const [user = '', domain = ''] = e.split('@');
  return `${user.slice(0, 1)}…@${domain}`;
};
const recent = (xs: number[] | undefined, windowMs: number) =>
  (xs ?? []).filter((t) => t > Date.now() - windowMs);

const agentUrlOf = (ws: Workspace) => `${cfg.PUBLIC_URL}/w/${ws.id}`;
const liveTrials = () =>
  Object.values(store.state.workspaces).filter((w) => w.kind === 'trial' && !w.expiredAt).length;
const info = (ws: Workspace) => ({
  id: ws.id,
  deleting: Boolean(ws.deleting) && !ws.deletedAt,
  deleted: Boolean(ws.deletedAt),
  kind: ws.kind === 'kept' ? 'kept' : 'trial',
  endsAt: ws.kind === 'kept' ? null : ws.endsAt,
  ended: Boolean(ws.expiredAt) || Boolean(ws.endsAt && ws.endsAt < Date.now()),
  tryInbox: store.state.tryInbox?.email ?? null,
  tryCode: ws.code,
  email: ws.email ? maskEmail(ws.email) : null,
});

// ── Warm pool: one workspace already started, so "Try it now" is ready in a moment ──
let warming: Promise<void> | null = null;
function keepOneWarm(): void {
  if (warming) return;
  const warm = Object.values(store.state.workspaces).find((w) => w.kind === 'warm');
  warming = (async () => {
    const ws = warm ?? store.newWorkspace('warm');
    await ensureRunning(cfg, store, ws);
  })()
    .catch((err) => log(`[warm] ${String(err)}`))
    .finally(() => {
      warming = null;
    });
}

const app = new Hono<Env>();
const hubCors = cors({
  origin: cfg.WEB_ORIGINS,
  allowHeaders: ['Authorization', 'Content-Type'],
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  maxAge: 600,
});
for (const p of ['/try', '/login/*', '/keep/*', '/w/:id/_hub']) app.use(p, hubCors);

app.get('/health', (c) =>
  c.json({
    ok: true,
    name: 'rusuban-cloud',
    version: cfg.RUSUBAN_VERSION,
    running: runningCount(),
    liveTrials: liveTrials(),
    tryInbox: Boolean(store.state.tryInbox),
  }),
);

// ── Try it now ────────────────────────────────────────────────────────────────
const tryBody = z.object({
  name: z.string().trim().min(1).max(60).default('Web browser'),
  platform: z.enum(['ios', 'android', 'web']).default('web'),
  timezone: z.string().max(60).default('UTC'),
});

app.post('/try', async (c) => {
  // Read the body first: from here to the reservation nothing awaits, so two requests at once
  // can't both pass the limits.
  const body = tryBody.safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json({ error: 'bad_request' }, 400);
  const ip = ipOf(c);
  const starts = recent(store.state.trialStarts[ip], 24 * 60 * 60_000);
  if (starts.length >= CLOUD.trialsPerIpPerDay) return c.json({ error: 'too_many_from_here' }, 429);
  if (liveTrials() >= CLOUD.liveTrialsMax) return c.json({ error: 'trials_full' }, 503);
  let tz = body.data.timezone;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    tz = 'UTC';
  }
  // The warm workspace becomes this visitor's; a fresh one starts warming for the next.
  const warm = Object.values(store.state.workspaces).find((w) => w.kind === 'warm');
  const ws = warm ?? store.newWorkspace('trial', tz);
  ws.kind = 'trial';
  ws.timezone = tz;
  ws.createdAt = Date.now();
  ws.endsAt = Date.now() + CLOUD.trialMs;
  ws.lastSeen = Date.now();
  store.state.trialStarts[ip] = [...starts, Date.now()];
  store.save();
  // How long each part of a start takes, in the log (a slow "Try it now" is the first thing a
  // visitor meets).
  const t0 = Date.now();
  let tReady = t0;
  try {
    // A warm process started before it had an end time or timezone: restart it with them.
    if (warm) await restart(cfg, store, ws);
    else await ensureRunning(cfg, store, ws);
    tReady = Date.now();
    const minted = await internal<{ token: string }>(cfg, store, ws, '/mint', {
      name: body.data.name,
      platform: body.data.platform,
      via: 'try',
    });
    if (minted.status !== 201 || !minted.json?.token) throw new Error(`mint ${minted.status}`);
    log(
      `[try] ${ws.id}: ${warm ? 'warm' : 'cold'} ready ${tReady - t0} ms, minted ${Date.now() - tReady} ms`,
    );
    keepOneWarm();
    return c.json({ agentUrl: agentUrlOf(ws), token: minted.json.token, ...info(ws) }, 201);
  } catch (err) {
    log(`[try] ${ws.id}: ${String(err)}`);
    // A start that failed doesn't use up one of the address's trials.
    const mine = store.state.trialStarts[ip] ?? [];
    store.state.trialStarts[ip] = mine.slice(0, -1);
    store.save();
    return c.json({ error: 'start_failed' }, 503);
  }
});

// ── Email codes (sign in, keep) ───────────────────────────────────────────────
const emailBody = z.object({ email: z.string().trim().email().max(320) });
const verifyBody = emailBody.extend({
  code: z.string().regex(/^\d{6}$/),
  name: z.string().trim().min(1).max(60).default('Web browser'),
  platform: z.enum(['ios', 'android', 'web']).default('web'),
});
const ipTries = new Map<string, number[]>();

async function sendCode(
  email: string,
  purpose: 'login' | 'keep',
  workspaceId?: string,
): Promise<'sent' | 'too_many' | 'mail_failed'> {
  const prev = store.state.codes[email];
  const sentAt = recent(prev?.sentAt, 10 * 60_000);
  if (sentAt.length >= CLOUD.codesPerEmailPer10Min) return 'too_many';
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  store.state.codes[email] = {
    hash: sha(`${email}:${code}`),
    expiresAt: Date.now() + CLOUD.codeTtlMs,
    tries: 0,
    purpose,
    workspaceId,
    sentAt: [...sentAt, Date.now()],
  };
  store.save();
  const ok = await sendMail(
    store,
    email,
    `${code} is your Rusuban code`,
    `Your code is ${code}. It works once, for 10 minutes.\n\n${
      purpose === 'keep'
        ? 'Enter it to keep your Rusuban agent with this email.'
        : 'Enter it to sign in to your Rusuban agent.'
    }\n\nIf you didn't ask for this, ignore this email: nothing happens without the code.`,
  ).catch(() => false);
  return ok ? 'sent' : 'mail_failed';
}

function checkCode(
  email: string,
  code: string,
  purpose: 'login' | 'keep',
): 'ok' | 'wrong' | 'expired' | 'none' {
  const p = store.state.codes[email];
  if (!p || p.purpose !== purpose) return 'none';
  if (p.expiresAt < Date.now() || p.tries >= CLOUD.codeTries) return 'expired';
  if (!same(p.hash, sha(`${email}:${code}`))) {
    p.tries++;
    store.save();
    return p.tries >= CLOUD.codeTries ? 'expired' : 'wrong';
  }
  delete store.state.codes[email];
  store.save();
  return 'ok';
}

function limitIp(c: Context<Env>): boolean {
  const ip = ipOf(c);
  const tries = recent(ipTries.get(ip), 10 * 60_000);
  ipTries.set(ip, [...tries, Date.now()]);
  return tries.length >= CLOUD.loginsPerIpPer10Min;
}

app.post('/login/start', async (c) => {
  if (limitIp(c)) return c.json({ error: 'too_many' }, 429);
  const parsed = emailBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'bad_email' }, 400);
  const email = normalEmail(parsed.data.email);
  const entry = store.entryFor(email);
  if (!entry) return c.json({ error: 'no_agent' }, 404);
  if (entry.kind === 'workspace' && store.workspace(entry.id)?.expiredAt)
    return c.json({ error: 'no_agent' }, 404);
  const r = await sendCode(email, 'login');
  if (r === 'too_many') return c.json({ error: 'too_many' }, 429);
  if (r === 'mail_failed') return c.json({ error: 'mail_failed' }, 502);
  return c.json({ sent: true, to: maskEmail(email) });
});

app.post('/login/verify', async (c) => {
  if (limitIp(c)) return c.json({ error: 'too_many' }, 429);
  const parsed = verifyBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
  const email = normalEmail(parsed.data.email);
  const verdict = checkCode(email, parsed.data.code, 'login');
  if (verdict !== 'ok')
    return c.json({ error: verdict === 'wrong' ? 'wrong_code' : 'code_expired' }, 401);
  const entry = store.entryFor(email);
  if (!entry) return c.json({ error: 'no_agent' }, 404);
  const device = { name: parsed.data.name, platform: parsed.data.platform, via: 'email' };
  try {
    if (entry.kind === 'workspace') {
      const ws = store.workspace(entry.id);
      if (!ws || ws.expiredAt) return c.json({ error: 'no_agent' }, 404);
      const minted = await internal<{ token: string }>(cfg, store, ws, '/mint', device);
      if (minted.status !== 201 || !minted.json?.token) throw new Error(`mint ${minted.status}`);
      return c.json({ agentUrl: agentUrlOf(ws), token: minted.json.token });
    }
    const res = await fetch(`${entry.url}/internal/mint`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-secret': cfg.OWNER_SECRET },
      body: JSON.stringify(device),
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => null)) as { token?: string } | null;
    if (res.status !== 201 || !json?.token) throw new Error(`agent mint ${res.status}`);
    return c.json({ agentUrl: entry.url, token: json.token });
  } catch (err) {
    log(`[login] ${String(err)}`);
    return c.json({ error: 'agent_unreachable' }, 502);
  }
});

/** The caller holds a device token for this workspace (asked of the workspace itself). */
async function ownsWorkspace(c: Context<Env>, ws: Workspace): Promise<boolean> {
  const auth = c.req.header('authorization');
  if (!auth?.startsWith('Bearer ')) return false;
  const port = await ensureRunning(cfg, store, ws);
  const res = await fetch(`http://127.0.0.1:${port}/api/whoami`, {
    headers: { authorization: auth },
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => null)) as { device?: { role?: string } } | null;
  return res.ok && json?.device?.role === 'owner';
}

const keepStart = emailBody.extend({ id: z.string().min(4).max(40) });
const keepVerify = keepStart.extend({ code: z.string().regex(/^\d{6}$/) });

app.post('/keep/start', async (c) => {
  if (limitIp(c)) return c.json({ error: 'too_many' }, 429);
  const parsed = keepStart.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'bad_email' }, 400);
  const ws = store.workspace(parsed.data.id);
  if (!ws || ws.expiredAt || ws.kind === 'warm') return c.json({ error: 'not_found' }, 404);
  if (!(await ownsWorkspace(c, ws))) return c.json({ error: 'unauthorized' }, 401);
  const email = normalEmail(parsed.data.email);
  const taken = store.entryFor(email);
  if (taken && !(taken.kind === 'workspace' && taken.id === ws.id))
    return c.json({ error: 'email_taken' }, 409);
  const r = await sendCode(email, 'keep', ws.id);
  if (r === 'too_many') return c.json({ error: 'too_many' }, 429);
  if (r === 'mail_failed') return c.json({ error: 'mail_failed' }, 502);
  return c.json({ sent: true, to: maskEmail(email) });
});

app.post('/keep/verify', async (c) => {
  if (limitIp(c)) return c.json({ error: 'too_many' }, 429);
  const parsed = keepVerify.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
  const ws = store.workspace(parsed.data.id);
  if (!ws || ws.expiredAt || ws.kind === 'warm') return c.json({ error: 'not_found' }, 404);
  if (!(await ownsWorkspace(c, ws))) return c.json({ error: 'unauthorized' }, 401);
  const email = normalEmail(parsed.data.email);
  const pending = store.state.codes[email];
  if (pending?.workspaceId !== ws.id) return c.json({ error: 'code_expired' }, 401);
  const verdict = checkCode(email, parsed.data.code, 'keep');
  if (verdict !== 'ok')
    return c.json({ error: verdict === 'wrong' ? 'wrong_code' : 'code_expired' }, 401);
  ws.kind = 'kept';
  ws.endsAt = null;
  ws.email = email;
  store.state.directory[email] = { kind: 'workspace', id: ws.id };
  store.save();
  // Settings come from the environment: restart so it runs as a kept agent with its own cap.
  await restart(cfg, store, ws).catch((err) => log(`[keep] restart ${String(err)}`));
  return c.json({ kept: true, ...info(ws) });
});

// ── Owner only: sign-in entries for agents on their own Sprites ───────────────
const registerBody = z.object({
  email: z.string().trim().email().max(320),
  url: z.string().url().startsWith('https://'),
});
/**
 * Through the running hub (it holds the state in memory; a second process writing the file
 * would be overwritten by the hub's next save). Only with the owner secret.
 */
app.post('/admin/register', async (c) => {
  if (!same(c.req.header('x-hub-secret') ?? '', cfg.OWNER_SECRET))
    return c.json({ error: 'not_found' }, 404);
  const parsed = registerBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
  store.state.directory[normalEmail(parsed.data.email)] = {
    kind: 'agent',
    url: parsed.data.url.replace(/\/+$/, ''),
  };
  store.save();
  return c.json({ registered: true });
});

// ── Confirming by email ──────────────────────────────────────────────────────
/**
 * A code that confirms something a stolen device token must not grant itself ("always allow"
 * with no second device to confirm on). The agent makes the code and keeps only its hash; the
 * hub sends it to the email it signs that agent in with, and to nowhere else.
 */
const confirmBody = z.object({
  code: z.string().regex(/^\d{6}$/),
  what: z.string().trim().min(3).max(160),
});
const confirmSent = new Map<string, number[]>();
async function sendConfirm(
  email: string,
  code: string,
  what: string,
): Promise<'sent' | 'too_many' | 'mail_failed'> {
  const sent = recent(confirmSent.get(email), 10 * 60_000);
  if (sent.length >= CLOUD.codesPerEmailPer10Min) return 'too_many';
  confirmSent.set(email, [...sent, Date.now()]);
  const ok = await sendMail(
    store,
    email,
    `${code} confirms a change to your Rusuban agent`,
    `Your code is ${code}. It works once, for 10 minutes.\n\nEnter it in Rusuban to confirm: ${what}\n\nIf you didn't ask for this, ignore this email: nothing changes without the code.`,
  ).catch(() => false);
  return ok ? 'sent' : 'mail_failed';
}

app.post('/w/:id/_hub/confirm-mail', async (c) => {
  const ws = store.workspace(c.req.param('id'));
  if (!ws || ws.kind === 'warm' || ws.deleting) return c.json({ error: 'not_found' }, 404);
  if (!same(c.req.header('x-workspace-secret') ?? '', ws.secret))
    return c.json({ error: 'forbidden' }, 403);
  const body = confirmBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: 'bad_request' }, 400);
  if (!ws.email) return c.json({ error: 'no_email' }, 409);
  const r = await sendConfirm(ws.email, body.data.code, body.data.what);
  return r === 'sent' ? c.json({ sent: true }) : c.json({ error: r }, r === 'too_many' ? 429 : 502);
});

/** The owner's own agent (it holds the hub's owner secret): to the email it signs in with. */
app.post('/owner/confirm-mail', async (c) => {
  if (!same(c.req.header('x-hub-secret') ?? '', cfg.OWNER_SECRET))
    return c.json({ error: 'not_found' }, 404);
  const body = confirmBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: 'bad_request' }, 400);
  const own = cfg.OWNER_AGENT_URL?.replace(/\/+$/, '');
  const email = Object.entries(store.state.directory).find(
    ([, e]) => e.kind === 'agent' && own && e.url === own,
  )?.[0];
  if (!email) return c.json({ error: 'no_email' }, 409);
  const r = await sendConfirm(email, body.data.code, body.data.what);
  return r === 'sent' ? c.json({ sent: true }) : c.json({ error: r }, r === 'too_many' ? 429 : 502);
});

// ── Workspaces ────────────────────────────────────────────────────────────────
/** Trial or kept, when it ends, its try-inbox address and code (the app's trial pill). */
app.get('/w/:id/_hub', (c) => {
  const ws = store.workspace(c.req.param('id'));
  if (!ws || ws.kind === 'warm') return c.json({ error: 'not_found' }, 404);
  return c.json(info(ws));
});

const ended = (c: Context<Env>) =>
  c.json({ error: 'trial_ended' }, 410, {
    'access-control-allow-origin': cfg.WEB_ORIGINS.includes(c.req.header('origin') ?? '')
      ? (c.req.header('origin') as string)
      : '',
  });

/**
 * The owner deleted their Cloud agent (You → Settings): asked by the agent itself with this
 * workspace's own secret. Everything stops at once; "deleted" follows once Composio is done.
 */
app.post('/w/:id/_hub/delete', (c) => {
  const ws = store.workspace(c.req.param('id'));
  if (!ws || ws.kind === 'warm') return c.json({ error: 'not_found' }, 404);
  if (!same(c.req.header('x-workspace-secret') ?? '', ws.secret))
    return c.json({ error: 'forbidden' }, 403);
  deleteWorkspace(cfg, store, ws);
  log(`[delete] ${ws.id}: deleting`);
  return c.json(info(ws), 202);
});

app.all('/w/:id/*', async (c) => {
  const id = c.req.param('id');
  const ws = store.workspace(id);
  if (!ws || ws.kind === 'warm') return c.json({ error: 'not_found' }, 404);
  // Deleted (or being deleted): never woken again; every device signs out on this answer.
  if (ws.deleting) {
    const origin = cfg.WEB_ORIGINS.includes(c.req.header('origin') ?? '')
      ? (c.req.header('origin') as string)
      : '';
    // A browser asks first (preflight); it must be let through, or the app never sees the 410.
    if (c.req.method === 'OPTIONS')
      return c.body(null, 204, {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-max-age': '600',
      });
    return c.json({ error: 'deleted' }, 410, { 'access-control-allow-origin': origin });
  }
  if (ws.expiredAt || (ws.endsAt && ws.endsAt < Date.now())) return ended(c);
  const url = new URL(c.req.url);
  const raw = url.pathname.slice(`/w/${id}`.length) || '/';
  // Hub-only routes are reached from here, never from outside: judged on the decoded, resolved
  // path (no %69nternal, //internal or /x/../internal), which is also what is forwarded.
  let rest: string;
  try {
    rest = new URL(decodeURIComponent(raw).replace(/\/{2,}/g, '/'), 'http://w').pathname;
  } catch {
    return c.json({ error: 'not_found' }, 404);
  }
  if (/^\/(internal|hooks)(\/|$)/i.test(rest)) return c.json({ error: 'not_found' }, 404);
  let port: number;
  const t0 = Date.now();
  try {
    port = await ensureRunning(cfg, store, ws);
  } catch (err) {
    log(`[proxy] start ${id}: ${String(err)}`);
    return c.json({ error: 'waking' }, 503);
  }
  if (Date.now() - t0 > 3_000) log(`[proxy] ${id}: waited ${Date.now() - t0} ms to start`);
  ws.lastSeen = Date.now();
  const headers = new Headers(c.req.raw.headers);
  headers.delete('host');
  const method = c.req.method;
  const res = await fetch(`http://127.0.0.1:${port}${rest}${url.search}`, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : c.req.raw.body,
    duplex: 'half',
    redirect: 'manual',
    signal: c.req.raw.signal,
  }).catch(() => null);
  // Streams stay open on purpose; anything else this slow is worth knowing about.
  if (!rest.includes('/stream') && Date.now() - t0 > 5_000)
    // Long path segments (share-link tokens, ids) never reach the log.
    log(`[proxy] ${id}: ${method} ${rest.replace(/[\w-]{16,}/g, '…')} took ${Date.now() - t0} ms`);
  if (!res) return c.json({ error: 'waking' }, 503);
  const out = new Headers(res.headers);
  // fetch already decoded the body; the length and encoding no longer describe it.
  out.delete('content-encoding');
  out.delete('content-length');
  return new Response(res.body, { status: res.status, headers: out });
});

// ── Wake-up: the owner's agent passes its 5-minute tick on ───────────────────
app.post('/hooks/tick', async (c) => {
  if (!same(c.req.header('x-hub-secret') ?? '', cfg.OWNER_SECRET))
    return c.json({ error: 'not_found' }, 404);
  void wake().catch((err) => log(`[tick] ${String(err)}`));
  return c.json({ accepted: true }, 202);
});

async function wake(): Promise<void> {
  sweep(cfg, store);
  await routeTryInbox(cfg, store, log).catch((err) => log(`[inbox] ${String(err)}`));
  // Every live workspace gets its tick in turn (watchers, routines, the brief): the ones running
  // now, plus the longest-waiting few that have to be started for it. Kept agents always count;
  // trials while they last.
  const now = Date.now();
  const due = Object.values(store.state.workspaces)
    .filter(
      (w) =>
        w.kind !== 'warm' &&
        !w.expiredAt &&
        (w.kind === 'kept' || now - w.lastSeen < CLOUD.tickWithinMs),
    )
    .sort((a, b) => (a.tickedAt ?? 0) - (b.tickedAt ?? 0));
  let starts = 0;
  for (const ws of due) {
    if (!isRunning(ws.id) && starts++ >= CLOUD.tickStartsMax) continue;
    ws.tickedAt = now;
    await internal(cfg, store, ws, '/tick', {}).catch((err) =>
      log(`[tick] ${ws.id}: ${String(err)}`),
    );
  }
  store.save();
}

app.notFound((c) => c.json({ error: 'not_found' }, 404));
app.onError((err, c) => {
  log(`[hub] ${err.stack ?? String(err)}`);
  return c.json({ error: 'internal_error' }, 500);
});

const server = serve({ fetch: app.fetch, port: cfg.PORT }, (i) => {
  log(`[hub] rusuban-cloud ${cfg.RUSUBAN_VERSION} on :${i.port}`);
  void ensureTryInbox(store).catch((err) => log(`[inbox] ${String(err)}`));
  keepOneWarm();
});
setInterval(() => sweep(cfg, store), 60_000).unref();
setInterval(
  () => void routeTryInbox(cfg, store, log).catch(() => undefined),
  CLOUD.inboxPollMs,
).unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    for (const id of Object.keys(store.state.workspaces)) stop(id);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 4_000).unref();
  });
