import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import { activity } from '../src/db/schema.ts';
import { PUBLIC_URL, qstashSignature, SIGNING, setup } from './helpers.ts';

const URL_TICK = `${PUBLIC_URL}/hooks/tick`;

const tick = (app: ReturnType<typeof setup>['app'], body: string, signature?: string) =>
  app.request('/hooks/tick', {
    method: 'POST',
    headers: signature ? { 'upstash-signature': signature } : {},
    body,
  });

test('a correctly signed tick is accepted once and records a check-in', async () => {
  const { app, db, worker } = setup();
  const body = '{"tick":1}';
  const signature = qstashSignature({ key: SIGNING.current, url: URL_TICK, body });

  const res = await tick(app, body, signature);
  assert.equal(res.status, 202);
  await worker.kick('noop'); // wait for the background drain
  const rows = db.select().from(activity).where(eq(activity.kind, 'tick')).all();
  assert.equal(rows.length, 1);

  const again = await tick(app, body, signature);
  assert.equal(again.status, 200, 'replayed signature is acknowledged but not run');
  assert.deepEqual(await again.json(), { duplicate: true });
});

test('the next signing key is accepted too (key rotation)', async () => {
  const { app } = setup();
  const body = '';
  const res = await tick(app, body, qstashSignature({ key: SIGNING.next, url: URL_TICK, body }));
  assert.equal(res.status, 202);
});

test('wrong key, wrong URL, tampered body and missing signature are refused', async () => {
  const { app } = setup();
  const body = '{"tick":1}';
  const cases = [
    qstashSignature({ key: 'someone_else', url: URL_TICK, body }),
    qstashSignature({ key: SIGNING.current, url: 'https://evil.test/hooks/tick', body }),
    qstashSignature({ key: SIGNING.current, url: URL_TICK, body: '{"tick":2}' }),
  ];
  for (const signature of cases) assert.equal((await tick(app, body, signature)).status, 401);
  assert.equal((await tick(app, body)).status, 401);
});

test('without signing keys the tick is refused, not run', async () => {
  const { app } = setup({ QSTASH_CURRENT_SIGNING_KEY: '', QSTASH_NEXT_SIGNING_KEY: '' });
  assert.equal((await tick(app, '', 'x.y.z')).status, 503);
});
