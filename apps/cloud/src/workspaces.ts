import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { forgetComposioUser } from './composio.ts';
import { CLOUD, type HubConfig } from './config.ts';
import type { Store, Workspace } from './store.ts';

/**
 * Workspace processes: each workspace is the agent's own bundle running with its own folder,
 * port and settings (MODE=cloud). Started on the first request, stopped after 20 idle minutes,
 * and a trial's folder is deleted when it ends. Isolation is by process and folder: no shared
 * database, no multi-tenant queries.
 */

interface Running {
  child: ChildProcess;
  port: number;
  ready: Promise<void>;
}

const running = new Map<string, Running>();
const starting = new Map<string, Promise<number>>();
/** Ports held until their process has really exited (a stopped one may still answer /health). */
const reserved = new Set<number>();

const folderOf = (cfg: HubConfig, id: string) => join(cfg.DATA_ROOT, 'w', id);

function freePort(): number {
  let p: number = CLOUD.firstPort;
  while (reserved.has(p)) p++;
  return p;
}

function envFor(cfg: HubConfig, ws: Workspace, port: number, inbox: string | null) {
  const kept = ws.kind === 'kept';
  return {
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME ?? '/home/sprite',
    NODE_ENV: 'production',
    MODE: 'cloud',
    PORT: String(port),
    DATA_DIR: folderOf(cfg, ws.id),
    PUBLIC_URL: `${cfg.PUBLIC_URL}/w/${ws.id}`,
    WEB_ORIGINS: cfg.WEB_ORIGINS.join(','),
    RUSUBAN_VERSION: cfg.RUSUBAN_VERSION,
    BRAIN_PROVIDER: 'openai',
    OWNER_TIMEZONE: ws.timezone,
    WORKSPACE_ID: ws.id,
    WORKSPACE_KIND: kept ? 'kept' : 'trial',
    ...(ws.endsAt ? { TRIAL_ENDS_AT: String(ws.endsAt) } : {}),
    ...(inbox ? { TRY_INBOX: inbox } : {}),
    TRY_CODE: ws.code,
    CAP_MONTHLY_USD: String(kept ? CLOUD.keptCapUsd : CLOUD.trialCapUsd),
    COMPOSIO_USER_ID: `ws-${ws.id}`,
    HUB_SECRET: ws.secret,
    HUB_URL: cfg.PUBLIC_URL,
  };
}

async function waitReady(port: number, child: ChildProcess): Promise<void> {
  const until = Date.now() + CLOUD.readyTimeoutMs;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`workspace exited (${child.exitCode})`);
    const ok = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(2_000),
    })
      .then((r) => r.ok)
      .catch(() => false);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('workspace did not start in time');
}

/** The port of the workspace's running process, starting it first when needed. */
export async function ensureRunning(cfg: HubConfig, store: Store, ws: Workspace): Promise<number> {
  // A deleted or ended workspace never starts again (a tick or a request already on its way
  // when it was deleted can't bring it back).
  if (ws.deleting || ws.expiredAt) throw new Error('workspace ended');
  const r = running.get(ws.id);
  if (r) {
    await r.ready;
    return r.port;
  }
  const already = starting.get(ws.id);
  if (already) return already;
  const start = (async () => {
    const dir = folderOf(cfg, ws.id);
    mkdirSync(dir, { recursive: true });
    const port = freePort();
    reserved.add(port);
    const log = openSync(join(dir, 'agent.log'), 'a');
    let child: ChildProcess;
    try {
      child = spawn(process.execPath, [join(cfg.AGENT_DIR, 'server.mjs')], {
        cwd: cfg.AGENT_DIR,
        env: envFor(cfg, ws, port, store.state.tryInbox?.email ?? null),
        stdio: ['ignore', log, log],
      });
    } finally {
      // The child has its own copy of the log file; ours would leak with every start.
      closeSync(log);
    }
    const ready = waitReady(port, child);
    running.set(ws.id, { child, port, ready });
    child.on('exit', () => {
      reserved.delete(port);
      if (running.get(ws.id)?.child === child) running.delete(ws.id);
    });
    try {
      await ready;
    } catch (err) {
      child.kill('SIGKILL');
      running.delete(ws.id);
      throw err;
    }
    return port;
  })().finally(() => starting.delete(ws.id));
  starting.set(ws.id, start);
  return start;
}

export function stop(id: string): void {
  const r = running.get(id);
  if (!r) return;
  r.child.kill('SIGTERM');
  running.delete(id);
}

/**
 * The owner deletes their Cloud agent (trial or kept): it stops at once and can't start again,
 * its folder goes, its email no longer signs in, codes waiting for it are void, and its connected
 * apps are deleted at Composio by the sweep (retried until done). The record stays, emptied, so
 * every device can learn it's gone.
 */
export function deleteWorkspace(cfg: HubConfig, store: Store, ws: Workspace): void {
  const now = Date.now();
  ws.deleting = ws.deleting ?? now;
  ws.expiredAt = ws.expiredAt ?? now;
  if (ws.appsForgotten === undefined || ws.appsForgotten === true) ws.appsForgotten = false;
  // The agent asked for this mid-request (the app is waiting on its answer): it stops a moment
  // later. From now the proxy refuses everything new; the sweep finishes it after a restart.
  setTimeout(() => {
    stop(ws.id);
    rmSync(folderOf(cfg, ws.id), { recursive: true, force: true });
  }, 3_000);
  for (const [email, entry] of Object.entries(store.state.directory))
    if (entry.kind === 'workspace' && entry.id === ws.id) delete store.state.directory[email];
  for (const [key, code] of Object.entries(store.state.codes))
    if (code.workspaceId === ws.id) delete store.state.codes[key];
  ws.email = null;
  store.save();
}

/** Restarts a workspace so it picks up new settings (a trial kept). */
export async function restart(cfg: HubConfig, store: Store, ws: Workspace): Promise<number> {
  // A start still in progress settles first (a warm workspace may be mid-boot when claimed).
  await starting.get(ws.id)?.catch(() => undefined);
  const r = running.get(ws.id);
  if (r) {
    const exited = new Promise<void>((res) => r.child.once('exit', () => res()));
    stop(ws.id);
    await Promise.race([exited, new Promise((res) => setTimeout(res, 6_000))]);
  }
  return ensureRunning(cfg, store, ws);
}

export const isRunning = (id: string) => running.has(id);
export const runningCount = () => running.size;

/** Calls a workspace's hub-only route. */
export async function internal<T>(
  cfg: HubConfig,
  store: Store,
  ws: Workspace,
  path: string,
  body: unknown,
): Promise<{ status: number; json: T | null }> {
  const port = await ensureRunning(cfg, store, ws);
  const res = await fetch(`http://127.0.0.1:${port}/internal${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-secret': ws.secret },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as T | null };
}

/**
 * Housekeeping, every minute: idle processes stop; trials past their end stop and their folder
 * is deleted (the record stays, so the app can say the trial ended).
 */
const forgetting = new Set<string>();

export function sweep(cfg: HubConfig, store: Store): void {
  const now = Date.now();
  let changed = false;
  for (const ws of Object.values(store.state.workspaces)) {
    if (ws.kind === 'trial' && ws.endsAt && ws.endsAt < now && !ws.expiredAt) {
      stop(ws.id);
      rmSync(folderOf(cfg, ws.id), { recursive: true, force: true });
      ws.expiredAt = now;
      ws.appsForgotten = false;
      changed = true;
      continue;
    }
    // A deletion is finished in order: the process has stopped, then its folder is gone, then
    // its Composio accounts; only then does the app say "gone". Each step is checked again on
    // every sweep, so a hub restart mid-way still finishes it.
    if (ws.deleting && !ws.deletedAt) {
      if (running.has(ws.id)) {
        if (now - ws.deleting > 10_000) stop(ws.id);
      } else if (existsSync(folderOf(cfg, ws.id))) {
        rmSync(folderOf(cfg, ws.id), { recursive: true, force: true });
      } else if (ws.appsForgotten) {
        ws.deletedAt = now;
        changed = true;
      }
    }
    // Its connected apps (Notion, Outlook…) are deleted at Composio too, retried until done,
    // once its process has stopped (nothing can link a new one meanwhile).
    if (
      ws.expiredAt &&
      ws.appsForgotten === false &&
      !forgetting.has(ws.id) &&
      !running.has(ws.id)
    ) {
      forgetting.add(ws.id);
      void forgetComposioUser(`ws-${ws.id}`)
        .then((done) => {
          if (done) {
            ws.appsForgotten = true;
            store.save();
          }
        })
        .catch(() => undefined)
        .finally(() => forgetting.delete(ws.id));
    }
    const ticking = ws.tickedAt !== undefined && now - ws.tickedAt < CLOUD.tickGraceMs;
    if (
      ws.kind !== 'warm' &&
      running.has(ws.id) &&
      !ticking &&
      now - ws.lastSeen > CLOUD.idleStopMs
    )
      stop(ws.id);
  }
  if (changed) store.save();
}
