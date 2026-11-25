import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordActivity } from '../src/core/activity.ts';
import { toPublic } from '../src/public/redact.ts';
import { setup } from './helpers.ts';

test('toPublic keeps allowlisted kinds, replaces risky titles, drops the rest', () => {
  const { db } = setup();
  const pair = recordActivity(db, {
    kind: 'pair',
    title: "Paired Abu's iPhone (ios)",
    startedBy: 'you',
    detail: { deviceId: 'secret-id' },
  });
  const unknown = recordActivity(db, {
    kind: 'email_sent',
    title: 'Emailed dana@example.com',
    startedBy: 'you',
  });
  const hidden = recordActivity(db, {
    kind: 'tick',
    title: 'Checked in',
    startedBy: 'nobody',
    hideFromLiveView: true,
  });

  const shown = toPublic(pair);
  assert.deepEqual(Object.keys(shown ?? {}).sort(), ['at', 'kind', 'outcome', 'title']);
  assert.equal(shown?.title, 'Paired a new device', 'device name never leaves');
  assert.equal(toPublic(unknown), null, 'kinds without a mapping are dropped');
  assert.equal(toPublic(hidden), null, 'rows the owner hid are dropped');
});

test('/public/state carries no names, ids or details', async () => {
  const { app, db } = setup();
  recordActivity(db, {
    kind: 'pair',
    title: 'Paired Dana Smith laptop (web)',
    startedBy: 'you',
    detail: { deviceId: 'dev-123' },
  });
  const res = await app.request('/public/state');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const text = await res.text();
  assert.ok(!text.includes('Dana'));
  assert.ok(!text.includes('dev-123'));
});

test('inherited object keys are not treated as allowlisted kinds', () => {
  const { db } = setup();
  for (const kind of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const row = recordActivity(db, { kind, title: 'secret title', startedBy: 'you' });
    assert.equal(toPublic(row), null, kind);
  }
});
