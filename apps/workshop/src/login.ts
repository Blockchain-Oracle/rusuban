import { type ChildProcess, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WORKSHOP } from '@rusuban/shared';
import { acquireLease, type Lease } from '@rusuban/sprites';
import type { Paths } from './config.ts';
import { baseEnv, run, stripAnsi } from './proc.ts';

/**
 * "Sign in with your ChatGPT subscription" (PLAN S08). The workshop runs
 * `codex login --device-auth`; the app shows the link and one-time code Codex prints; the owner
 * approves at OpenAI; Codex writes its sign-in to this Sprite's own Codex home. The token never
 * leaves the workshop: the agent and the app only ever see the link, the code and the state.
 */

export type LoginView =
  | { state: 'idle' }
  | { state: 'starting' }
  | { state: 'waiting'; url: string; code: string; expiresAt: number }
  | { state: 'signed_in' }
  | { state: 'failed'; error: string };

export interface Account {
  signedIn: boolean;
  /** "ab…@gmail.com": enough for the owner to recognise the account. */
  email: string | null;
  plan: string | null;
}

let child: ChildProcess | null = null;
let view: LoginView = { state: 'idle' };
let lease: Lease | null = null;

const STARTUP_MS = 20_000;
const URL_RE = /https:\/\/\S+/;
const CODE_RE = /\b[A-Z0-9]{4}-[A-Z0-9]{4,8}\b/;

export function loginView(): LoginView {
  return view;
}

function release(): void {
  void lease?.release();
  lease = null;
}

export function cancelLogin(): void {
  if (child && child.exitCode === null) child.kill('SIGTERM');
  child = null;
  release();
  if (view.state === 'waiting' || view.state === 'starting') view = { state: 'idle' };
}

export async function startLogin(paths: Paths): Promise<LoginView> {
  cancelLogin();
  // The owner may close the app while approving at OpenAI; the lease keeps the Sprite awake
  // until Codex has written the sign-in or the code expired.
  lease = await acquireLease('workshop-login');
  const proc = spawn('codex', ['login', '--device-auth'], {
    env: baseEnv({ CODEX_HOME: paths.codexHome }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child = proc;
  view = { state: 'starting' };
  let out = '';

  return new Promise<LoginView>((resolve) => {
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      resolve(view);
    };
    const onData = (d: Buffer) => {
      out += d.toString();
      if (view.state !== 'starting') return;
      const clean = stripAnsi(out);
      const url = clean.match(URL_RE)?.[0];
      const code = clean.match(CODE_RE)?.[0];
      if (url && code) {
        view = { state: 'waiting', url, code, expiresAt: Date.now() + WORKSHOP.loginTtlMs };
        settle();
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('close', (code) => {
      if (child !== proc) return;
      child = null;
      release();
      const last = stripAnsi(out)
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .at(-1);
      view =
        code === 0
          ? { state: 'signed_in' }
          : {
              state: 'failed',
              error: /device code/i.test(out)
                ? 'Turn on device code sign-in in your ChatGPT security settings, then try again.'
                : (last ?? `Codex sign-in stopped (${code})`),
            };
      settle();
    });
    setTimeout(() => {
      if (view.state === 'starting') {
        cancelLogin();
        view = { state: 'failed', error: "Codex didn't show a sign-in code. Try again." };
      }
      settle();
    }, STARTUP_MS).unref();
    // The code dies after 15 minutes; stop waiting a little after that.
    setTimeout(() => {
      if (child === proc) {
        cancelLogin();
        view = { state: 'failed', error: 'The code expired before it was approved.' };
      }
    }, WORKSHOP.loginTtlMs + 30_000).unref();
  });
}

interface AuthFile {
  OPENAI_API_KEY?: string | null;
  tokens?: { id_token?: string; access_token?: string; refresh_token?: string } | null;
}

async function readAuth(paths: Paths): Promise<AuthFile | null> {
  try {
    return JSON.parse(await readFile(join(paths.codexHome, 'auth.json'), 'utf8')) as AuthFile;
  } catch {
    return null;
  }
}

function claims(jwt: string | undefined): Record<string, unknown> {
  const part = jwt?.split('.')[1];
  if (!part) return {};
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function mask(email: string): string {
  const [user, domain] = email.split('@');
  if (!user || !domain) return '';
  return `${user.slice(0, 2)}…@${domain}`;
}

export async function account(paths: Paths): Promise<Account> {
  const status = await run('codex', ['login', 'status'], {
    env: baseEnv({ CODEX_HOME: paths.codexHome }),
    timeoutMs: 15_000,
  });
  const text = `${status.stdout}\n${status.stderr}`;
  const signedIn = status.code === 0 && /logged in/i.test(text) && !/not logged in/i.test(text);
  if (!signedIn) return { signedIn: false, email: null, plan: null };
  const auth = await readAuth(paths);
  const c = claims(auth?.tokens?.id_token);
  const openai = (c['https://api.openai.com/auth'] ?? {}) as { chatgpt_plan_type?: string };
  return {
    signedIn: true,
    email: typeof c.email === 'string' ? mask(c.email) : null,
    plan: openai.chatgpt_plan_type ?? null,
  };
}

export async function logout(paths: Paths): Promise<void> {
  cancelLogin();
  await run('codex', ['logout'], {
    env: baseEnv({ CODEX_HOME: paths.codexHome }),
    timeoutMs: 15_000,
  });
  view = { state: 'idle' };
}

/** Every credential on this disk, so no job result can carry one out (see jobs.ts). */
export async function credentialValues(
  paths: Paths,
  secret: string | undefined,
): Promise<string[]> {
  const auth = await readAuth(paths);
  return [
    secret,
    auth?.OPENAI_API_KEY ?? undefined,
    auth?.tokens?.access_token,
    auth?.tokens?.refresh_token,
    auth?.tokens?.id_token,
  ].filter((v): v is string => typeof v === 'string' && v.length >= 16);
}
