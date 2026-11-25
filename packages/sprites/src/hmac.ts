import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed requests between the agent and the workshop (PLAN §2.7, §2.8.5). The workshop URL is
 * public, so every request carries an HMAC over method, path, time and body hash, made with a
 * secret only the two Sprites hold. A request older than five minutes, or one already seen, is
 * refused. Responses travel over TLS and the agent treats everything that comes back as
 * untrusted data.
 */

export const WORKSHOP_AUTH = {
  tsHeader: 'x-rusuban-ts',
  sigHeader: 'x-rusuban-sig',
  maxSkewMs: 5 * 60_000,
} as const;

export function bodyHash(body: Uint8Array | string): string {
  return createHash('sha256').update(body).digest('hex');
}

function mac(secret: string, method: string, path: string, ts: string, bodySha: string): string {
  return createHmac('sha256', secret)
    .update(`${method.toUpperCase()}\n${path}\n${ts}\n${bodySha}`)
    .digest('hex');
}

/** Headers for one request. `path` includes the query string exactly as sent. */
export function signRequest(
  secret: string,
  method: string,
  path: string,
  body: Uint8Array | string = '',
  now = Date.now(),
): Record<string, string> {
  const ts = String(now);
  return {
    [WORKSHOP_AUTH.tsHeader]: ts,
    [WORKSHOP_AUTH.sigHeader]: mac(secret, method, path, ts, bodyHash(body)),
  };
}

export interface SignedParts {
  method: string;
  path: string;
  ts: string | undefined;
  sig: string | undefined;
  bodySha: string;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

/**
 * Header checks that need no body: a request failing these is refused before it is read.
 * `notBefore` is the verifier's start time, so a request signed before a restart (whose replay
 * cache is gone) is refused too; a real client re-signs when it retries.
 */
export function precheck(
  parts: Pick<SignedParts, 'ts' | 'sig'>,
  now = Date.now(),
  notBefore = 0,
): VerifyResult {
  if (!parts.ts || !parts.sig) return { ok: false, reason: 'unsigned' };
  if (!SIG.test(parts.sig) || !/^\d{13}$/.test(parts.ts)) return { ok: false, reason: 'malformed' };
  const at = Number(parts.ts);
  if (Math.abs(now - at) > WORKSHOP_AUTH.maxSkewMs || at < notBefore)
    return { ok: false, reason: 'stale' };
  return { ok: true };
}

/** Exactly one spelling of a signature, so a replay can't slip past the cache as another. */
const SIG = /^[a-f0-9]{64}$/;

/** Checks one request; `seen` remembers signatures for the skew window so none is replayed. */
export function verifyRequest(
  secret: string,
  parts: SignedParts,
  seen: Map<string, number>,
  now = Date.now(),
  notBefore = 0,
): VerifyResult {
  const pre = precheck(parts, now, notBefore);
  if (!pre.ok) return pre;
  const at = Number(parts.ts);
  const want = Buffer.from(
    mac(secret, parts.method, parts.path, parts.ts as string, parts.bodySha),
    'hex',
  );
  const got = Buffer.from(parts.sig as string, 'hex');
  if (got.length !== want.length || !timingSafeEqual(got, want))
    return { ok: false, reason: 'bad signature' };
  for (const [s, until] of seen) if (until < now) seen.delete(s);
  if (seen.has(parts.sig as string)) return { ok: false, reason: 'replayed' };
  seen.set(parts.sig as string, at + WORKSHOP_AUTH.maxSkewMs);
  return { ok: true };
}
