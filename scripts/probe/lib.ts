import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GatewayClient, GatewayList } from '@rusuban/sprites';

export type Status = 'pass' | 'fail' | 'warn' | 'skip';

export interface CheckResult {
  id: string;
  area: string;
  title: string;
  status: Status;
  detail: string;
  ms: number;
}

export interface ProbeEnv {
  composioUserId: string | undefined;
  composioAccounts: Record<string, string>;
  pineconeDocIndex: string | undefined;
  pineconeLegacyIndex: string | undefined;
  githubRepo: string | undefined;
}

export interface Ctx {
  list: GatewayList | null;
  gw: GatewayClient | null;
  env: ProbeEnv;
  /** Values discovered by earlier checks (e.g. the working Composio prefix). */
  found: Map<string, string>;
}

export interface Check {
  id: string;
  area: string;
  title: string;
  /** Provider that must be connected; the check is skipped otherwise. */
  provider?: string;
  run(ctx: Ctx): Promise<{ status?: Status; detail: string }>;
}

export interface RawResponse {
  status: number;
  ok: boolean;
  headers: Headers;
  text: string;
  ms: number;
}

const TIMEOUT_MS = 45_000;
const SNIPPET = 220;

/** Raw request through the gateway: never throws on HTTP status, never retries. */
export async function raw(
  ctx: Ctx,
  provider: string,
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<RawResponse> {
  if (!ctx.gw) throw new Error('gateway list unavailable');
  const { timeoutMs = TIMEOUT_MS, ...rest } = init;
  const url = `${ctx.gw.baseUrl(provider)}${path}`;
  const started = Date.now();
  const res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  const text = rest.method === 'HEAD' ? '' : await res.text();
  return { status: res.status, ok: res.ok, headers: res.headers, text, ms: Date.now() - started };
}

export function jsonBody(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export function tryJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Describes the shape of a value (keys and array sizes) without printing any of its data. */
export function shape(value: unknown, depth = 2): string {
  if (Array.isArray(value)) {
    const first = value[0];
    return `[${value.length}]${first !== undefined && depth > 0 ? shape(first, depth - 1) : ''}`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>);
    if (depth <= 0) return `{${keys.join(',')}}`;
    return `{${keys
      .slice(0, 14)
      .map((k) => {
        const v = (value as Record<string, unknown>)[k];
        return v && typeof v === 'object' ? `${k}:${shape(v, depth - 1)}` : k;
      })
      .join(', ')}${keys.length > 14 ? ', …' : ''}}`;
  }
  return typeof value;
}

/** Short, data-free summary of an error body. */
export function errSnippet(text: string): string {
  const parsed = tryJson(text);
  if (parsed && typeof parsed === 'object') {
    const o = parsed as Record<string, unknown>;
    const msg = o.error ?? o.message ?? o.detail ?? o.errors;
    if (msg !== undefined) return JSON.stringify(msg).slice(0, SNIPPET);
    return shape(parsed);
  }
  return text.replace(/\s+/g, ' ').slice(0, SNIPPET);
}

export function statusLine(r: RawResponse): string {
  return `HTTP ${r.status} in ${r.ms} ms`;
}

const pexec = promisify(execFile);

export async function sh(cmd: string, args: string[] = []): Promise<string> {
  try {
    const { stdout, stderr } = await pexec(cmd, args, { timeout: 20_000 });
    return (stdout || stderr).trim();
  } catch (err) {
    return `ERR ${(err as Error).message.split('\n')[0]}`;
  }
}
