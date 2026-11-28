import { streamingFetch } from './net';

/**
 * The agent API client. The agent sleeps when idle; the first request wakes it (1–2 s cold), so
 * callers show "Waking your agent…" only after WAKING_AFTER_MS.
 */
export const WAKING_AFTER_MS = 400;
/** A Sprite pauses after about 30 s with no requests; anything heard more recently means awake. */
const AWAKE_FOR_MS = 25_000;
const TIMEOUT_MS = 30_000;
/** How long a waking agent's self-check is waited out (8 × 1.5 s), so a tap isn't lost to it. */
const BUSY_RETRIES = 8;
const BUSY_WAIT_MS = 1_500;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** The agent's own one line about it, when it gave one ("Couldn't find that paper…"). */
  readonly detail: string | undefined;
  constructor(status: number, code: string, detail?: string) {
    super(`${status} ${code}`);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

/**
 * A sign-in that ended for good: the device was revoked (401) or its Cloud agent deleted (410
 * "deleted"). Whatever request meets it first tells the session, which signs this device out.
 */
type GoneListener = (agentUrl: string, why: 'revoked' | 'deleted') => void;
const goneListeners = new Set<GoneListener>();
export function onSignInGone(l: GoneListener): () => void {
  goneListeners.add(l);
  return () => {
    goneListeners.delete(l);
  };
}
/** While this device deletes its own agent, its Delete sheet says "gone" itself, when it is. */
let deletingHere = false;
export function holdDeletedSignOut(on: boolean): void {
  deletingHere = on;
}
export function reportSignInGone(agentUrl: string, why: 'revoked' | 'deleted'): void {
  if (why === 'deleted' && deletingHere) return;
  for (const l of goneListeners) l(agentUrl, why);
}

export interface Agent {
  url: string;
  token: string | null;
}

let wakingListener: ((waking: boolean) => void) | undefined;
let inFlight = 0;
let wakingTimer: ReturnType<typeof setTimeout> | undefined;
let lastHeardAt = 0;

/** Any answer from the agent (a response, a live-feed ping) proves it is awake right now. */
export function markAlive() {
  lastHeardAt = Date.now();
}

/**
 * "Waking your agent…" shows only when the agent may be asleep (nothing heard for 25 s) and a
 * request has taken longer than 400 ms. A slow network to an awake agent never shows it.
 */
export function onWaking(fn: (waking: boolean) => void) {
  wakingListener = fn;
}

function begin() {
  inFlight++;
  if (inFlight === 1 && Date.now() - lastHeardAt > AWAKE_FOR_MS)
    wakingTimer = setTimeout(() => wakingListener?.(true), WAKING_AFTER_MS);
}
function end() {
  inFlight = Math.max(0, inFlight - 1);
  // The first answer proves the agent is awake, even while other requests are still out.
  if (inFlight === 0 || Date.now() - lastHeardAt < AWAKE_FOR_MS) {
    clearTimeout(wakingTimer);
    wakingListener?.(false);
  }
}

export async function api<T>(
  agent: Agent,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  begin();
  try {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${agent.url}${path}`, {
        method: init.method ?? (init.body ? 'POST' : 'GET'),
        headers: {
          ...(agent.token ? { authorization: `Bearer ${agent.token}` } : {}),
          ...(init.body ? { 'content-type': 'application/json' } : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
      });
      markAlive();
      if (res.status === 204) return undefined as T;
      const data = (await res.json().catch(() => ({}))) as T & { error?: string };
      // Just woken, the agent checks itself for a few seconds and turns changes away before
      // they run: the same request is safe to send again once it's ready.
      if (res.status === 503 && data.error === 'agent_busy' && attempt < BUSY_RETRIES) {
        await new Promise((r) => setTimeout(r, BUSY_WAIT_MS));
        continue;
      }
      if (agent.token && res.status === 401) reportSignInGone(agent.url, 'revoked');
      if (agent.token && res.status === 410 && data.error === 'deleted')
        reportSignInGone(agent.url, 'deleted');
      if (!res.ok) {
        const said = (data as unknown as { message?: unknown }).message;
        throw new ApiError(
          res.status,
          data.error ?? 'error',
          typeof said === 'string' ? said : undefined,
        );
      }
      return data;
    }
  } finally {
    end();
  }
}

/** Streaming GET (live feed); the caller reads the body. */
export function openStream(agent: Agent, path: string, signal: AbortSignal) {
  return streamingFetch(`${agent.url}${path}`, {
    headers: { authorization: `Bearer ${agent.token}`, accept: 'text/event-stream' },
    signal,
  });
}

/** Normalises what people paste: scheme added, trailing slash and path removed. */
export function normaliseAgentUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
    if (u.protocol !== 'https:' && u.hostname !== 'localhost') return null;
    // A Rusuban Cloud workspace lives under the hub's address: /w/<id> is part of it.
    const ws = u.pathname.match(/^\/w\/[a-z0-9]{4,40}/)?.[0] ?? '';
    return `${u.protocol}//${u.host}${ws}`;
  } catch {
    return null;
  }
}
