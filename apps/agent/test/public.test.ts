import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordActivity } from '../src/core/activity.ts';
import { type PublicLookups, toPublic } from '../src/public/redact.ts';

const none: PublicLookups = {
  approvalKind: () => null,
  caseLine: () => null,
  watcherDomain: () => null,
};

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

  const shown = toPublic(pair, none);
  assert.deepEqual(Object.keys(shown ?? {}).sort(), ['at', 'kind', 'outcome', 'title']);
  assert.equal(shown?.title, 'Paired a new device', 'device name never leaves');
  assert.equal(toPublic(unknown, none), null, 'kinds without a mapping are dropped');
  assert.equal(toPublic(hidden, none), null, 'rows the owner hid are dropped');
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
    assert.equal(toPublic(row, none), null, kind);
  }
});

test('live view lines: verbs, merchants and amounts, never people, text or ids', async () => {
  const { app, db } = setup();
  const look: PublicLookups = {
    approvalKind: (id) => (id === 'ap-1' ? 'email.reply' : null),
    caseLine: (id) => (id === 'case-1' ? 'Google Play · ₦253.33' : null),
    watcherDomain: (id) => (id === 'w-1' ? 'books.toscrape.com' : null),
    owner: 'Abu',
  };
  const action = recordActivity(db, {
    kind: 'action',
    title: 'Reply to dana@example.com: "my salary is…"',
    startedBy: 'you',
    outcome: 'done',
    detail: { approvalId: 'ap-1' },
  });
  assert.equal(toPublic(action, look)?.title, "Replied to an email with Abu's OK");
  const unknownAction = recordActivity(db, {
    kind: 'action',
    title: 'Something',
    startedBy: 'you',
    detail: { approvalId: 'nope' },
  });
  assert.equal(toPublic(unknownAction, look), null, 'an action of an unknown kind is dropped');
  const triaged = recordActivity(db, {
    kind: 'triaged',
    title: 'Sorted "Dana: my divorce papers": needs you',
    startedBy: 'nobody',
    source: 'gmail',
    detail: { bucket: 'needs_you' },
  });
  assert.equal(toPublic(triaged, look)?.title, 'Sorted something new from Gmail: needs Abu');
  const found = recordActivity(db, {
    kind: 'case_found',
    title: 'Found money: Google Play ₦253.33',
    startedBy: 'nobody',
    detail: { caseId: 'case-1' },
  });
  assert.equal(toPublic(found, look)?.title, 'Found money owed: Google Play · ₦253.33');
  const hit = recordActivity(db, {
    kind: 'watcher_hit',
    title: 'Now £51.77 for Abu',
    startedBy: 'routine',
    detail: { watcherId: 'w-1' },
  });
  assert.equal(toPublic(hit, look)?.title, 'A watched page on books.toscrape.com changed');

  // The served state: no names, addresses, message text or ids, even with real rows behind it.
  recordActivity(db, {
    kind: 'approval_decided',
    title: 'Approved: Reply to dana@example.com',
    startedBy: 'you',
    detail: { approvalId: 'secret-approval-id' },
  });
  const res = await app.request('/public/state');
  const body = await res.text();
  for (const leak of ['dana', 'divorce', 'salary', 'secret-approval-id', 'for Abu'])
    assert.ok(!body.toLowerCase().includes(leak), `leaked ${leak}`);
  const state = JSON.parse(body) as { waiting: { count: number }; money: unknown; jobs: unknown };
  assert.equal(typeof state.waiting.count, 'number');
  assert.ok(state.money && state.jobs);
});
