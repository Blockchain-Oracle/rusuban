import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock } from '../src/core/clock.ts';
import { buildBrief, nextLocalTime } from '../src/modules/items/brief.ts';
import { splitSender } from '../src/modules/items/sources.ts';
import { markPoll, openItems, setItemState, upsertItem } from '../src/modules/items/store.ts';
import { decideBucket } from '../src/modules/items/triage.ts';
import { freezeClock, setup } from './helpers.ts';

test('code applies the thresholds to Jev answers', () => {
  assert.equal(decideBucket({ needsOwner: 0.9, choice: 'can_wait', fits: 0.9 }), 'needs_you');
  assert.equal(decideBucket({ needsOwner: 0.5, choice: 'needs_you', fits: 0.9 }), 'needs_you');
  assert.equal(decideBucket({ needsOwner: 0.1, choice: 'ignore', fits: 0.9 }), 'ignore');
  assert.equal(decideBucket({ needsOwner: 0.2, choice: 'needs_you', fits: 0.9 }), 'can_wait');
  assert.equal(
    decideBucket({ needsOwner: 0.95, choice: 'needs_you', fits: 0.1 }),
    'can_wait',
    'unclear fit is never pushed',
  );
});

test('the brief time follows the owner timezone', () => {
  const now = Date.UTC(2026, 10, 25, 19, 0);
  assert.equal(
    new Date(nextLocalTime('08:00', 'Africa/Lagos', now)).toISOString(),
    '2026-11-26T07:00:00.000Z',
  );
  assert.equal(
    new Date(nextLocalTime('20:30', 'UTC', now)).toISOString(),
    '2026-11-25T20:30:00.000Z',
  );
});

test('the brief lists needs-you items, today, and names sources it could not check', () => {
  const env = setup();
  const t = freezeClock(Date.UTC(2026, 10, 26, 7, 0));
  try {
    const now = clock.now(); // the frozen clock, not the wall clock
    upsertItem(env.db, {
      source: 'gmail',
      externalId: 'm1',
      title: 'Move Thursday?',
      occurredAt: now - 1000,
      bucket: 'needs_you',
    });
    upsertItem(env.db, {
      source: 'gmail',
      externalId: 'm2',
      title: 'Newsletter',
      occurredAt: now - 1000,
      bucket: 'ignore',
    });
    upsertItem(env.db, {
      source: 'calendar',
      externalId: 'e1',
      title: 'Standup',
      occurredAt: now + 3_600_000,
      bucket: 'can_wait',
      detail: { start: new Date(now + 3_600_000).toISOString() },
    });
    markPoll(env.db, 'gmail', true);
    markPoll(env.db, 'drive', false, 'boom');
    const b = buildBrief(env.db, 'UTC');
    assert.deepEqual(b.needsYou, ['gmail:m1']);
    assert.deepEqual(
      b.today.map((e) => e.title),
      ['Standup'],
    );
    assert.deepEqual(
      b.couldntCheck.map((c) => c.source),
      ['Drive'],
    );
  } finally {
    t.restore();
  }
});

test('hidden items leave the list until their time is up', () => {
  const env = setup();
  upsertItem(env.db, {
    source: 'gmail',
    externalId: 'm1',
    title: 'x',
    occurredAt: Date.now(),
    bucket: 'needs_you',
  });
  setItemState(env.db, 'gmail:m1', { status: 'hidden', hiddenUntil: Date.now() + 60_000 });
  assert.equal(openItems(env.db, 'needs_you').length, 0);
  setItemState(env.db, 'gmail:m1', { status: 'hidden', hiddenUntil: Date.now() - 1 });
  assert.equal(openItems(env.db, 'needs_you').length, 1);
});

test('sender parsing keeps the name and lowercases the address', () => {
  assert.deepEqual(splitSender('Dana Smith <Dana@Example.com>'), {
    name: 'Dana Smith',
    address: 'dana@example.com',
  });
  assert.deepEqual(splitSender('ops@example.com'), {
    name: 'ops@example.com',
    address: 'ops@example.com',
  });
});

test('one-time codes are a code rule for "can wait", never needs-you', async () => {
  const { codeSaysCanWait } = await import('../src/modules/items/triage.ts');
  assert.equal(
    codeSaysCanWait({
      title: '52229 is your Fonbnk Merchant Dashboard registration code',
      preview: null,
    }),
    true,
  );
  assert.equal(codeSaysCanWait({ title: 'Your verification code', preview: '' }), true);
  assert.equal(codeSaysCanWait({ title: 'Can we move Thursday?', preview: 'Dana here' }), false);
});
