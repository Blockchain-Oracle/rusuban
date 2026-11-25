import { createHash } from 'node:crypto';
import { WORKSHOP } from '@rusuban/shared';
import { signRequest } from '@rusuban/sprites';
import { z } from 'zod';
import type { Config } from '../config.ts';

/**
 * The agent's side of the workshop (PLAN S08, §2.8.5): signed requests to its public URL. Every
 * answer is someone else's output (the coding agent read a repo that may hold instructions), so
 * results are checked here: paths, sizes, hashes and the file list must hold up, or the result
 * is refused.
 */

export class WorkshopError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'WorkshopError';
    this.status = status;
  }
}

export function workshopConfigured(config: Config): boolean {
  return Boolean(config.WORKSHOP_URL && config.WORKSHOP_SECRET);
}

/** Proxy answers while the workshop Sprite is still waking; the request never reached it. */
const WAKING = new Set([502, 503, 504]);

async function call(
  config: Config,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: string | Uint8Array,
  opts: { timeoutMs?: number; signal?: AbortSignal; retries?: number } = {},
): Promise<Response> {
  if (!config.WORKSHOP_URL || !config.WORKSHOP_SECRET)
    throw new WorkshopError(503, 'The workshop is not set up yet (installer step "workshop").');
  const payload = body ?? '';
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? 30_000);
    let res: Response;
    try {
      // Signed per attempt: a signature is good for one request only.
      res = await fetch(`${config.WORKSHOP_URL}${path}`, {
        method,
        headers: {
          ...signRequest(config.WORKSHOP_SECRET, method, path, payload),
          ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}),
          ...(body instanceof Uint8Array ? { 'content-type': 'application/octet-stream' } : {}),
        },
        body: method === 'GET' ? undefined : payload,
        signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
      });
    } catch (err) {
      if (attempt < (opts.retries ?? 0) && !opts.signal?.aborted) {
        await new Promise((r) => setTimeout(r, 2_000 * (attempt + 1)));
        continue;
      }
      throw err;
    }
    if (res.ok) return res;
    if (WAKING.has(res.status) && attempt < (opts.retries ?? 0)) {
      await res.body?.cancel();
      await new Promise((r) => setTimeout(r, 2_000 * (attempt + 1)));
      continue;
    }
    const text = await res.text().catch(() => '');
    let message = text.slice(0, 300);
    try {
      message = (JSON.parse(text) as { error?: string }).error ?? message;
    } catch {
      // the proxy's own HTML page: keep it out of the owner's view
      if (/^\s*</.test(text)) message = '';
    }
    throw new WorkshopError(
      res.status,
      message ||
        (WAKING.has(res.status)
          ? 'The workshop did not answer (it may be waking).'
          : `HTTP ${res.status}`),
    );
  }
}

async function json<T>(
  config: Config,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: string | Uint8Array,
  timeoutMs?: number,
): Promise<T> {
  // Every workshop call is safe to repeat: reads, uploads stored by hash, jobs started by id
  // (a repeat answers "already exists"), and sign-in state.
  const res = await call(config, method, path, body, { timeoutMs, retries: 3 });
  return (await res.json()) as T;
}

// ── Sign-in and status ─────────────────────────────────────────────────────

const loginViewSchema = z.union([
  z.object({ state: z.literal('idle') }),
  z.object({ state: z.literal('starting') }),
  z.object({
    state: z.literal('waiting'),
    url: z
      .url()
      .refine((u) => u.startsWith('https://auth.openai.com/'), 'not an OpenAI sign-in link'),
    code: z.string().regex(/^[A-Z0-9]{4}-[A-Z0-9]{4,8}$/),
    expiresAt: z.number(),
  }),
  z.object({ state: z.literal('signed_in') }),
  z.object({ state: z.literal('failed'), error: z.string().max(400) }),
]);
export type LoginView = z.infer<typeof loginViewSchema>;

const accountSchema = z.object({
  signedIn: z.boolean(),
  email: z.string().max(200).nullable(),
  plan: z.string().max(40).nullable(),
});

const statusSchema = z.object({
  version: z.string(),
  busy: z.string().nullable(),
  engines: z.object({
    codex: z.object({
      installed: z.boolean(),
      version: z.string().nullable(),
      chatgpt: accountSchema,
      apiKey: z.boolean(),
    }),
    claude: z.object({
      installed: z.boolean(),
      version: z.string().nullable(),
      apiKey: z.boolean(),
    }),
  }),
  login: loginViewSchema,
});
export type WorkshopStatus = z.infer<typeof statusSchema>;

export async function workshopStatus(config: Config): Promise<WorkshopStatus> {
  return statusSchema.parse(await json(config, 'GET', '/status', undefined, 45_000));
}

export async function startLogin(config: Config): Promise<LoginView> {
  return loginViewSchema.parse(await json(config, 'POST', '/login/start', '{}', 45_000));
}

export async function loginState(config: Config) {
  return z
    .object({ login: loginViewSchema, account: accountSchema })
    .parse(await json(config, 'GET', '/login'));
}

export async function cancelLogin(config: Config): Promise<void> {
  await json(config, 'POST', '/login/cancel', '{}');
}

export async function signOut(config: Config): Promise<void> {
  await json(config, 'POST', '/logout', '{}');
}

// ── Jobs ───────────────────────────────────────────────────────────────────

export interface JobMeta {
  id: string;
  kind: 'code' | 'app';
  engine: 'codex' | 'claude';
  auth: 'chatgpt' | 'api_key';
  label: string;
  task: string;
  model: string | null;
  upload: string | null;
  schema: Record<string, unknown> | null;
  sample: unknown;
  baseHtml: string | null;
}

export async function uploadRepo(config: Config, tarball: Buffer): Promise<string> {
  const sha = createHash('sha256').update(tarball).digest('hex');
  await json(config, 'PUT', `/uploads/${sha}`, new Uint8Array(tarball), 300_000);
  return sha;
}

export async function startJob(config: Config, meta: JobMeta): Promise<void> {
  await json(config, 'POST', '/jobs', JSON.stringify(meta));
}

/** After the result is stored: the workshop deletes everything it kept for this job. */
export async function forgetJob(config: Config, id: string): Promise<void> {
  await json(config, 'POST', `/jobs/${id}/forget`, '{}');
}

export async function cancelJob(config: Config, id: string): Promise<void> {
  await json(config, 'POST', `/jobs/${id}/cancel`, '{}');
}

const clip = (max: number) => z.string().transform((s) => s.slice(0, max));

export const jobEventSchema = z.looseObject({
  type: z.string().max(20),
  seq: z.number().int().nonnegative(),
  at: z.number(),
  status: z.string().max(20).optional(),
  text: clip(4_000).optional(),
  id: clip(100).optional(),
  command: clip(2_000).optional(),
  state: z.enum(['running', 'done']).optional(),
  exitCode: z.number().int().nullable().optional(),
  output: clip(WORKSHOP.outputTailChars + 10)
    .nullable()
    .optional(),
  changes: z
    .array(z.object({ path: clip(500), kind: clip(20) }))
    .max(500)
    .optional(),
  items: z
    .array(z.object({ text: clip(300), done: z.boolean() }))
    .max(100)
    .optional(),
  error: clip(1_000).nullable().optional(),
});
export type JobEvent = z.infer<typeof jobEventSchema>;

/**
 * Reads the job's steps after `after` until it ends (true) or the stream drops (false). Each
 * line is validated; anything that doesn't parse is skipped.
 */
export async function followJob(
  config: Config,
  id: string,
  after: number,
  onEvent: (e: JobEvent) => void,
  signal: AbortSignal,
): Promise<boolean> {
  const res = await call(config, 'GET', `/jobs/${id}/events?after=${after}`, undefined, {
    timeoutMs: WORKSHOP.jobTimeoutMs + 5 * 60_000,
    signal,
  });
  const reader = res.body?.getReader();
  if (!reader) return false;
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return false;
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf('\n');
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf('\n');
      if (!line) continue;
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        continue;
      }
      if ((raw as { type?: string }).type === 'unknown') return true;
      const parsed = jobEventSchema.safeParse(raw);
      if (!parsed.success || parsed.data.type === 'ping') continue;
      onEvent(parsed.data);
      if (parsed.data.type === 'end') {
        await reader.cancel().catch(() => {});
        return true;
      }
    }
  }
}

/** A changed path the agent will put in a commit: relative, inside the repo, never .git. */
export function safeRepoPath(p: string): boolean {
  if (!p || p.length > 500 || p.startsWith('/') || p.includes('\0') || p.includes('\\'))
    return false;
  const parts = p.split('/');
  return parts.every((s) => s && s !== '.' && s !== '..') && parts[0] !== '.git';
}

const fileSchema = z
  .object({
    path: z.string().refine(safeRepoPath, 'unsafe path'),
    status: z.enum(['added', 'modified', 'deleted']),
    mode: z.enum(['100644', '100755', '120000']),
    sha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    contentB64: z
      .string()
      .max(Math.ceil((WORKSHOP.maxFileBytes * 4) / 3) + 8)
      .nullable(),
    binary: z.boolean(),
  })
  .refine(
    (f) =>
      f.status === 'deleted'
        ? f.contentB64 === null
        : f.contentB64 !== null &&
          createHash('sha256').update(Buffer.from(f.contentB64, 'base64')).digest('hex') ===
            f.sha256,
    'file content does not match its hash',
  );
export type ResultFile = z.infer<typeof fileSchema>;

const resultSchema = z.object({
  id: z.string(),
  kind: z.enum(['code', 'app']),
  status: z.enum(['done', 'failed', 'cancelled']),
  error: clip(1_000).nullable(),
  summary: clip(8_000).nullable(),
  notes: z.array(clip(400)).max(20),
  diff: z
    .string()
    .max(WORKSHOP.maxDiffBytes + 10)
    .nullable(),
  diffTruncated: z.boolean(),
  stat: z
    .object({
      files: z.number().int().nonnegative(),
      additions: z.number().int().nonnegative(),
      deletions: z.number().int().nonnegative(),
    })
    .nullable(),
  files: z
    .array(fileSchema)
    .max(WORKSHOP.maxChangedFiles)
    .refine((fs) => new Set(fs.map((f) => f.path)).size === fs.length, 'duplicate paths'),
  tests: z
    .object({
      command: clip(2_000),
      exitCode: z.number().int().nullable(),
      output: clip(WORKSHOP.outputTailChars + 10),
    })
    .nullable(),
  usage: z.object({ input: z.number(), output: z.number() }).nullable(),
  engine: z.enum(['codex', 'claude']),
  auth: z.enum(['chatgpt', 'api_key']),
  startedAt: z.number(),
  endedAt: z.number(),
});
export type JobResult = z.infer<typeof resultSchema>;

export async function jobResult(config: Config, id: string): Promise<JobResult | null> {
  try {
    const res = resultSchema.parse(
      await json(config, 'GET', `/jobs/${id}/result`, undefined, 120_000),
    );
    if (res.id !== id) throw new Error('result for another job');
    const total = res.files.reduce((n, f) => n + (f.contentB64?.length ?? 0), 0);
    if (total > Math.ceil((WORKSHOP.maxChangedBytes * 4) / 3)) throw new Error('result too large');
    return res;
  } catch (err) {
    if (err instanceof WorkshopError && err.status === 404) return null;
    throw err;
  }
}
