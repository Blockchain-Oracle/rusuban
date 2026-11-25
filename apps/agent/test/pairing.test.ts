import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAIRING } from '@rusuban/shared';
import { createPairingCode, sha256 } from '../src/auth/pairing.ts';
import { devices } from '../src/db/schema.ts';
import { freezeClock, setup } from './helpers.ts';

const pair = (app: ReturnType<typeof setup>['app'], code: string, ip = '203.0.113.7') =>
  app.request('/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ code, name: 'Test phone', platform: 'ios' }),
  });

test('a code pairs once and yields a working, hashed token', async () => {
  const { app, db } = setup();
  const { code } = createPairingCode(db, { role: 'owner' });

  const res = await pair(app, code);
  assert.equal(res.status, 201);
  const { token, device } = (await res.json()) as { token: string; device: { id: string } };
  assert.equal(device && typeof device.id, 'string');

  const stored = db.select().from(devices).all();
  assert.equal(stored.length, 1);
  assert.equal(stored[0]?.tokenHash, sha256(token), 'only the hash is stored');

  const me = await app.request('/api/whoami', { headers: { authorization: `Bearer ${token}` } });
  assert.equal(me.status, 200);

  assert.equal((await pair(app, code)).status, 401, 'a used code is dead');
});

test('five wrong guesses kill the live code', async () => {
  const { app, db } = setup();
  const { code } = createPairingCode(db, { role: 'owner' });
  const wrong = code === '000000' ? '000001' : '000000';
  // Different IPs, so the per-IP limit is not what stops it.
  for (let i = 0; i < PAIRING.maxWrongAttempts; i++) {
    assert.equal((await pair(app, wrong, `198.51.100.${i}`)).status, 401);
  }
  assert.equal((await pair(app, code, '198.51.100.99')).status, 401, 'right code, but dead');
});

test('codes expire after the TTL', async () => {
  const t = freezeClock(Date.now());
  try {
    const { app, db } = setup();
    const { code } = createPairingCode(db, { role: 'owner' });
    t.set(Date.now() + PAIRING.codeTtlMs + 1);
    assert.equal((await pair(app, code)).status, 401);
  } finally {
    t.restore();
  }
});

test('per-IP limit stops the sixth attempt from one address', async () => {
  const { app } = setup();
  for (let i = 0; i < PAIRING.rateLimitPerIp; i++) {
    assert.equal((await pair(app, '123456', '192.0.2.1')).status, 401);
  }
  assert.equal((await pair(app, '123456', '192.0.2.1')).status, 429);
});

test('revoked and unknown tokens are refused; viewers cannot read the feed', async () => {
  const { app, db } = setup();
  const viewerCode = createPairingCode(db, { role: 'viewer' }).code;
  const viewer = (await (await pair(app, viewerCode)).json()) as { token: string };
  const asViewer = { authorization: `Bearer ${viewer.token}` };
  assert.equal((await app.request('/api/whoami', { headers: asViewer })).status, 200);
  assert.equal((await app.request('/api/devices', { headers: asViewer })).status, 403);
  assert.equal(
    (await app.request('/api/whoami', { headers: { authorization: 'Bearer nope' } })).status,
    401,
  );

  const ownerCode = createPairingCode(db, { role: 'owner' }).code;
  const owner = (await (await pair(app, ownerCode, '203.0.113.8')).json()) as {
    token: string;
    device: { id: string };
  };
  const asOwner = { authorization: `Bearer ${owner.token}` };
  const del = await app.request(`/api/devices/${owner.device.id}`, {
    method: 'DELETE',
    headers: asOwner,
  });
  assert.equal(del.status, 200);
  assert.equal((await app.request('/api/whoami', { headers: asOwner })).status, 401);
});
