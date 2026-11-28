import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvals } from '../src/db/schema.ts';
import { spokenCard, spokenOutcome, spokenWhen } from '../src/modules/voice/spoken.ts';
import { setup } from './helpers.ts';

// Saturday 28 November 2026, 11:00 in Lagos (10:00 UTC).
const now = new Date(Date.UTC(2026, 10, 28, 10, 0));
const LAGOS = 'Africa/Lagos';

test('times are said the way a person says them, in the owner’s timezone', () => {
  assert.equal(spokenWhen('2026-11-28T14:00:00+01:00', LAGOS, now), 'today at 2 pm');
  assert.equal(spokenWhen('2026-11-29T09:30:00+01:00', LAGOS, now), 'tomorrow at 9:30 am');
  assert.equal(spokenWhen('2026-12-02T18:00:00+01:00', LAGOS, now), 'on Wednesday at 6 pm');
  assert.equal(spokenWhen('2026-12-10T11:00:00+01:00', LAGOS, now), 'on 10 December at 11 am');
  // Late evening UTC is already tomorrow in Lagos.
  assert.equal(spokenWhen('2026-11-28T23:30:00Z', LAGOS, now), 'tomorrow at 12:30 am');
});

test('a spoken turn says which cards wait and which threads started', () => {
  assert.equal(
    spokenCard('email.send', { to: ['alex@gmail.com'] }, LAGOS, now),
    'the email to alex@gmail.com',
  );
  const env = setup();
  const base = {
    runId: 'r1',
    status: 'pending' as const,
    preview: {},
    payload: {},
    expiresAt: Date.now() + 86_400_000,
    actionHash: 'h',
    equivalenceHash: 'e',
  };
  env.db
    .insert(approvals)
    .values([
      {
        ...base,
        id: 'a1',
        toolCallId: 't1',
        kind: 'email.send',
        action: { to: ['alex@gmail.com'] },
      },
      {
        ...base,
        id: 'a2',
        toolCallId: 't2',
        actionHash: 'h2',
        equivalenceHash: 'e2',
        kind: 'calendar.create',
        action: { start: '2026-11-28T14:00:00+01:00' },
      },
    ] as never)
    .run();
  assert.equal(
    spokenOutcome(env.db, 'r1', ['the architect research'], LAGOS, now),
    "I've put two cards in your chat to approve: the email to alex@gmail.com and a calendar event today at 2 pm. I've also started a thread for the architect research.",
  );
  assert.equal(spokenOutcome(env.db, 'none', [], LAGOS, now), '');
});
