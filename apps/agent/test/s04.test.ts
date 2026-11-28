import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock } from '../src/core/clock.ts';
import { buildBrief, nextLocalTime } from '../src/modules/items/brief.ts';
import { splitSender } from '../src/modules/items/sources.ts';
import { markPoll, openItems, setItemState, upsertItem } from '../src/modules/items/store.ts';
import { decideBucket } from '../src/modules/items/triage.ts';
import { freezeClock, setup } from './helpers.ts';

test('code maps the kind Jev names to a bucket', () => {
  const d = (kind: string | null, needs: number | null, extra = {}) =>
    decideBucket({ kind, kindP: 0.9, needsOwner: needs, ...extra });
  assert.equal(d('person_asks', 0.9), 'needs_you');
  assert.equal(d('person_asks', null), 'needs_you', 'a person asking needs a clear no to wait');
  assert.equal(d('person_asks', 0.1), 'can_wait');
  assert.equal(d('money_problem', 0.6), 'needs_you');
  assert.equal(d('meeting', 0.5), 'can_wait', 'a meeting needs a clear yes');
  assert.equal(d('meeting', 0.8), 'needs_you');
  assert.equal(d('person_update', 0.9), 'can_wait');
  assert.equal(d('service_update', 0.95), 'ignore', 'setup reminders are filed');
  assert.equal(d('account_notice', 0.95), 'ignore', 'the owner’s own sign-in is filed');
  assert.equal(d('account_notice', 0.95, { someoneElse: 0.8 }), 'needs_you');
  for (const k of ['receipt', 'newsletter', 'marketing', 'cold_pitch'])
    assert.equal(d(k, 0.1), 'ignore');
  // An unclear kind hides nothing.
  assert.equal(decideBucket({ kind: 'marketing', kindP: 0.5, needsOwner: 0.1 }), 'ignore');
  assert.equal(decideBucket({ kind: 'meeting', kindP: 0.5, needsOwner: 0.1 }), 'can_wait');
  assert.equal(decideBucket({ kind: 'marketing', kindP: 0.5, needsOwner: 0.9 }), 'needs_you');
  assert.equal(decideBucket({ kind: null, kindP: null, needsOwner: 0.9 }), 'needs_you');
  assert.equal(decideBucket({ kind: null, kindP: null, needsOwner: null }), 'can_wait');
  // The owner's choice for a sender re-routes machine mail, never a person's ask; danger beats all.
  assert.equal(d('person_asks', 0.9, { learned: 'can_wait' }), 'needs_you');
  assert.equal(d('marketing', 0.1, { learned: 'needs_you' }), 'needs_you');
  assert.equal(d('account_notice', 0.1, { learned: 'ignore', danger: true }), 'needs_you');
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

test('one-time codes are a code rule that files them, never needs-you', async () => {
  const { codeSaysCanWait } = await import('../src/modules/items/triage.ts');
  assert.equal(
    codeSaysCanWait({
      title: '52229 is your Fonbnk Merchant Dashboard registration code',
      preview: null,
    }),
    true,
  );
  assert.equal(
    codeSaysCanWait({ title: 'Your verification code', preview: 'Use 482913 to verify' }),
    true,
  );
  // No code in it: a mail about codes, not a code. Jev sorts it.
  assert.equal(codeSaysCanWait({ title: 'Your verification code', preview: '' }), false);
  assert.equal(codeSaysCanWait({ title: 'Can we move Thursday?', preview: 'Dana here' }), false);
});

test('calendar prep: Drive query from title words and people, quotes escaped', async () => {
  const { driveQuery, driveQuote, titleWords } = await import('../src/modules/items/prep.ts');
  assert.deepEqual(titleWords('Weekly sync with Dana: Q3 budget review'), ['budget', 'dana']);
  assert.equal(
    driveQuery('Pricing call', ['ob@example.com']),
    "trashed = false and (fullText contains 'pricing' or 'ob@example.com' in owners or 'ob@example.com' in writers)",
  );
  assert.equal(driveQuote("O'Brien \\ co"), "'O\\'Brien \\\\ co'");
  assert.equal(driveQuery('1:1', []), null);
});

test('calendar prep runs for meetings with others, once per version of the event', async () => {
  const { meetingsToPrep } = await import('../src/modules/items/prep.ts');
  const ev = (detail: Record<string, unknown>) =>
    ({ id: 'calendar:e1', title: 'Budget', detail }) as never;
  const now = Date.UTC(2026, 10, 26, 7, 0);
  const solo = ev({ start: 'x', attendees: ['me@example.com'] });
  assert.equal(meetingsToPrep([solo], 'me@example.com', now).length, 0, 'solo blocks skipped');
  const meeting = ev({ start: 'x', attendees: ['me@example.com', 'Dana@Example.com'] });
  const [due] = meetingsToPrep([meeting], 'me@example.com', now);
  assert.deepEqual(due?.people, ['dana@example.com']);
  const prepared = ev({
    start: 'x',
    attendees: ['me@example.com', 'dana@example.com'],
    prep: { key: due?.key, at: now },
  });
  assert.equal(meetingsToPrep([prepared], 'me@example.com', now).length, 0, 'already prepared');
  const moved = ev({
    start: 'y',
    attendees: ['me@example.com', 'dana@example.com'],
    prep: { key: due?.key, at: now },
  });
  assert.equal(meetingsToPrep([moved], 'me@example.com', now).length, 1, 'moved: prepare again');
});

test('a calendar refresh keeps the prep the agent added', () => {
  const env = setup();
  const base = {
    source: 'calendar' as const,
    externalId: 'e1',
    title: 'Budget',
    occurredAt: Date.now() + 3_600_000,
    bucket: 'can_wait' as const,
  };
  upsertItem(env.db, { ...base, detail: { start: 'x' } }, true);
  env.db.$client
    .prepare(`update items set detail = json_set(detail, '$.prep', json('{"key":"k"}'))`)
    .run();
  upsertItem(env.db, { ...base, title: 'Budget (moved)', detail: { start: 'y' } }, true);
  const row = openItems(env.db, 'can_wait')[0];
  assert.equal(row?.title, 'Budget (moved)');
  assert.deepEqual(row?.detail, { start: 'y', prep: { key: 'k' } });
});

test('Box: shares and changes by other people become items; the owner’s own never do', async () => {
  const { changedByOthers, sharedWithOwner } = await import('../src/modules/items/box.ts');
  const after = Date.parse('2026-11-25T00:00:00Z');
  const dana = { id: 'u2', name: 'Dana', login: 'Dana@Example.com' };
  const me = { id: 'u1', name: 'Abu' };
  const root = [
    {
      id: '7',
      type: 'folder' as const,
      name: 'Q3',
      created_at: '2026-11-25T09:00:00Z',
      owned_by: dana,
    },
    {
      id: '8',
      type: 'folder' as const,
      name: 'Rusuban',
      created_at: '2026-11-25T09:00:00Z',
      owned_by: me,
    },
    {
      id: '9',
      type: 'folder' as const,
      name: 'Old',
      created_at: '2026-10-01T09:00:00Z',
      owned_by: dana,
    },
  ];
  const shares = sharedWithOwner(root, 'u1', after);
  assert.deepEqual(
    shares.map((s) => s.title),
    ['Dana shared "Q3" with you'],
  );
  assert.equal(shares[0]?.url, 'https://app.box.com/folder/7');
  const inside = [
    {
      id: '11',
      type: 'file' as const,
      name: 'Budget.xlsx',
      modified_at: '2026-11-25T10:00:00Z',
      modified_by: dana,
    },
    {
      id: '12',
      type: 'file' as const,
      name: 'ledger.jsonl',
      modified_at: '2026-11-25T10:00:00Z',
      modified_by: me,
    },
  ];
  const changes = changedByOthers(root[0] as never, inside, 'u1', after);
  assert.deepEqual(
    changes.map((c) => c.externalId),
    ['11:2026-11-25'],
  );
  assert.equal(changes[0]?.title, 'Dana updated "Budget.xlsx" in "Q3"');
});

test('the brief time holds across a DST change, and "today" ends at local midnight', async () => {
  const { localDayEnd } = await import('../src/modules/items/brief.ts');
  // US clocks go back on Sunday 1 November 2026: 08:00 EST is 13:00Z, not 12:00Z.
  const sat = Date.UTC(2026, 9, 31, 13, 0); // 09:00 EDT on Saturday
  assert.equal(
    new Date(nextLocalTime('08:00', 'America/New_York', sat)).toISOString(),
    '2026-11-01T13:00:00.000Z',
  );
  assert.equal(
    new Date(localDayEnd(Date.UTC(2026, 10, 25, 19, 0), 'Africa/Lagos')).toISOString(),
    '2026-11-25T23:00:00.000Z',
  );
});

test('calendar: a vanished event closes and reopens when it comes back; answered invites stop needing you', async () => {
  const { markVanished } = await import('../src/modules/items/store.ts');
  const env = setup();
  const at = Date.now() + 3_600_000;
  const ev = (bucket: 'pending' | 'can_wait') => ({
    source: 'calendar' as const,
    externalId: 'e1',
    title: 'Sync',
    occurredAt: at,
    bucket,
    detail: { start: 'x', gone: null },
  });
  upsertItem(env.db, ev('pending'), true);
  env.db.$client.prepare(`update items set bucket = 'needs_you'`).run();
  assert.equal(markVanished(env.db, new Set(), Date.now(), at + 1000), 1);
  assert.equal(openItems(env.db, 'needs_you').length, 0, 'gone from Home');
  upsertItem(env.db, ev('can_wait'), true); // back, and the invite was answered elsewhere
  const row = openItems(env.db, 'can_wait')[0];
  assert.equal(row?.id, 'calendar:e1');
  assert.ok(row);
  assert.equal((row.detail as { gone?: unknown }).gone, undefined);
});

test('clearing a setting with null deletes it (the column is NOT NULL)', async () => {
  const { getSetting, setSetting } = await import('../src/core/settings.ts');
  const env = setup();
  setSetting(env.db, 'poll.gmail.resume', { pageToken: 'p' });
  setSetting(env.db, 'poll.gmail.resume', null);
  assert.equal(getSetting(env.db, 'poll.gmail.resume'), undefined);
});
