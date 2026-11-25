import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyHash, signRequest, verifyRequest, WORKSHOP_AUTH } from '../src/hmac.ts';

const secret = 'a'.repeat(48);
const parts = (
  h: Record<string, string>,
  over: Partial<{ method: string; path: string; body: string }> = {},
) => ({
  method: over.method ?? 'POST',
  path: over.path ?? '/jobs',
  ts: h[WORKSHOP_AUTH.tsHeader],
  sig: h[WORKSHOP_AUTH.sigHeader],
  bodySha: bodyHash(over.body ?? '{"id":"x"}'),
});

test('a signed request verifies once, then counts as a replay', () => {
  const now = 1_800_000_000_000;
  const h = signRequest(secret, 'POST', '/jobs', '{"id":"x"}', now);
  const seen = new Map<string, number>();
  assert.deepEqual(verifyRequest(secret, parts(h), seen, now + 1000), { ok: true });
  assert.deepEqual(verifyRequest(secret, parts(h), seen, now + 2000), {
    ok: false,
    reason: 'replayed',
  });
});

test('changed body, path, method or secret fails', () => {
  const now = 1_800_000_000_000;
  const h = signRequest(secret, 'POST', '/jobs', '{"id":"x"}', now);
  const bad = (p: ReturnType<typeof parts>, s = secret) => verifyRequest(s, p, new Map(), now).ok;
  assert.equal(bad(parts(h, { body: '{"id":"y"}' })), false);
  assert.equal(bad(parts(h, { path: '/jobs?x=1' })), false);
  assert.equal(bad(parts(h, { method: 'PUT' })), false);
  assert.equal(bad(parts(h), 'b'.repeat(48)), false);
});

test('old or unsigned requests fail', () => {
  const now = 1_800_000_000_000;
  const h = signRequest(secret, 'GET', '/status', '', now);
  const p = { ...parts(h, { method: 'GET', path: '/status', body: '' }) };
  assert.deepEqual(verifyRequest(secret, p, new Map(), now + WORKSHOP_AUTH.maxSkewMs + 1), {
    ok: false,
    reason: 'stale',
  });
  assert.deepEqual(verifyRequest(secret, { ...p, sig: undefined }, new Map(), now), {
    ok: false,
    reason: 'unsigned',
  });
});

test('only the one lowercase hex spelling of a signature counts; nothing signed before a restart', () => {
  const now = 1_800_000_000_000;
  const h = signRequest(secret, 'POST', '/jobs', '{"id":"x"}', now);
  const p = parts(h);
  const upper = { ...p, sig: p.sig?.toUpperCase() };
  const padded = { ...p, sig: `${p.sig}zz` };
  assert.equal(verifyRequest(secret, upper, new Map(), now).ok, false);
  assert.equal(verifyRequest(secret, padded, new Map(), now).ok, false);
  assert.deepEqual(verifyRequest(secret, p, new Map(), now + 10, now + 5), {
    ok: false,
    reason: 'stale',
  });
});
