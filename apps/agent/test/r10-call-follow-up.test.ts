import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGatewayClient } from '@rusuban/sprites';
import { eq } from 'drizzle-orm';
import { approvals, messages } from '../src/db/schema.ts';
import { applyConversation } from '../src/modules/calls/calls.ts';
import { followUpCall } from '../src/modules/calls/follow-up.ts';
import { getCall, insertCall, updateCall } from '../src/modules/calls/store.ts';
import { setup } from './helpers.ts';

/** A gateway with nothing behind it: the follow-up must not need the network to report. */
const gw = createGatewayClient(
  { connections: [] },
  async () => new Response('{}', { status: 404 }),
);

function endedCall(env: ReturnType<typeof setup>, id: string, outcome: Record<string, unknown>) {
  insertCall(env.db, {
    id,
    approvalId: `a-${id}`,
    business: 'Lekki Dental',
    toNumber: '+2348000000000',
    goal: 'Book a check-up on Thursday afternoon',
    mayAgree: 'a time on Thursday',
  });
  updateCall(env.db, id, {
    status: 'dialing',
    elevenConversationId: `conv-${id}`,
    startedAt: Date.parse('2026-11-28T10:00:00Z'),
  });
  const c = getCall(env.db, id);
  if (!c) throw new Error('no call');
  return applyConversation(env.db, c, {
    status: 'done',
    has_audio: false,
    transcript: [
      { role: 'user', message: 'Thursday the 3rd at 3 pm works.', time_in_call_secs: 4 },
    ],
    metadata: { call_duration_secs: 60 },
    analysis: {
      transcript_summary: 'Booked for Thursday 3 Dec at 3 pm.',
      data_collection_results: Object.fromEntries(
        Object.entries(outcome).map(([k, value]) => [k, { value }]),
      ),
    },
  });
}

const BOOKED = {
  result_kind: 'appointment_booked',
  agreed_when_said: 'Thursday the 3rd of December at 3 pm',
  agreed_start_iso: '2026-12-03T15:00:00+01:00',
  reference: 'LD-7',
  owner_action: 'bring your ID',
};

test('an ended call owes its follow-up in the same write, and gives one note and one card, even run twice', async () => {
  const env = setup({ OWNER_TIMEZONE: 'Africa/Lagos', COMPOSIO_ACCOUNTS: 'googlecalendar=ca_1' });
  const ended = endedCall(env, 'k1', BOOKED);
  assert.equal(ended?.followUp, 'pending');
  assert.equal(ended?.recording, 'none', 'no audio: nothing to fetch');

  await followUpCall(env.db, env.config, gw, 'k1');
  // A restart between the report and the claim: the same step again changes nothing.
  updateCall(env.db, 'k1', { followUp: 'pending' });
  await followUpCall(env.db, env.config, gw, 'k1');

  const cards = env.db.select().from(approvals).where(eq(approvals.jobId, 'k1')).all();
  assert.equal(cards.length, 1, 'one calendar card');
  assert.equal(cards[0]?.kind, 'calendar.create');
  const action = cards[0]?.action as {
    start: string;
    end: string;
    title: string;
    description: string;
  };
  assert.equal(action.start, '2026-12-03T14:00:00.000Z');
  assert.equal(action.title, 'Appointment: Lekki Dental');
  assert.match(action.description, /bring your ID/);
  assert.equal(
    (cards[0]?.payload as { binding?: { calendarAccount?: string } } | undefined)?.binding
      ?.calendarAccount,
    'ca_1',
    'the calendar account is bound when the card is made',
  );

  const notes = env.db
    .select()
    .from(messages)
    .all()
    .filter((m) => String(m.id).startsWith('call-k1-report'));
  assert.equal(notes.length, 1, 'one note in the agent thread');
  const text = (notes[0]?.parts as { type: string; text?: string }[] | undefined)?.[0]?.text ?? '';
  assert.equal(
    text,
    'Booked with Lekki Dental: Thu 3 Dec, 3:00 pm · Ref LD-7. Add it to your calendar?',
  );
  const data = (
    notes[0]?.parts as { type: string; data?: { approvals?: string[] } }[] | undefined
  )?.[1]?.data;
  assert.deepEqual(data?.approvals, [cards[0]?.id], 'the card shows under the note');
  assert.equal(getCall(env.db, 'k1')?.followUp, 'done');
});

test('a time the words do not confirm is asked about, with no card', async () => {
  const env = setup({ OWNER_TIMEZONE: 'Africa/Lagos', COMPOSIO_ACCOUNTS: 'googlecalendar=ca_1' });
  endedCall(env, 'k2', { ...BOOKED, agreed_when_said: 'next Thursday afternoon' });
  await followUpCall(env.db, env.config, gw, 'k2');
  assert.equal(env.db.select().from(approvals).where(eq(approvals.jobId, 'k2')).all().length, 0);
  const note = env.db
    .select()
    .from(messages)
    .all()
    .find((m) => String(m.id).startsWith('call-k2-report'));
  assert.match(
    (note?.parts as { text?: string }[] | undefined)?.[0]?.text ?? '',
    /couldn't pin down exactly when\. What time should I put in your calendar\?$/,
  );
});

test('without Google Calendar: no card, it says so and adds it once Calendar is connected', async () => {
  const env = setup({ OWNER_TIMEZONE: 'Africa/Lagos' });
  const { conversations } = await import('../src/db/schema.ts');
  env.db.insert(conversations).values({ id: 'thread-k3', title: 'Call the dentist' }).run();
  endedCall(env, 'k3', BOOKED);
  updateCall(env.db, 'k3', { conversationId: 'thread-k3' });
  updateCall(env.db, 'k3', { followUp: 'pending' });
  await followUpCall(env.db, env.config, gw, 'k3');
  assert.equal(env.db.select().from(approvals).where(eq(approvals.jobId, 'k3')).all().length, 0);
  const note = env.db
    .select()
    .from(messages)
    .all()
    .find((m) => String(m.id).startsWith('call-k3-report'));
  assert.match(
    (note?.parts as { text?: string }[] | undefined)?.[0]?.text ?? '',
    /Connect Google Calendar and I'll add it\.$/,
  );
  const { takeResumes } = await import('../src/modules/apps/access.ts');
  const waiting = takeResumes(env.db, 'googlecalendar');
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0]?.conversationId, 'thread-k3');
});

test("a call whose thread was deleted still reports in Home, and doesn't fail forever", async () => {
  const env = setup({ OWNER_TIMEZONE: 'Africa/Lagos', COMPOSIO_ACCOUNTS: 'googlecalendar=ca_1' });
  endedCall(env, 'k4', BOOKED);
  updateCall(env.db, 'k4', { conversationId: 'gone-thread' });
  updateCall(env.db, 'k4', { followUp: 'pending' });
  await followUpCall(env.db, env.config, gw, 'k4');
  assert.equal(getCall(env.db, 'k4')?.followUp, 'done');
  const notes = env.db
    .select()
    .from(messages)
    .all()
    .filter((m) => String(m.id).startsWith('call-k4-report'));
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.conversationId, 'agent');
});
