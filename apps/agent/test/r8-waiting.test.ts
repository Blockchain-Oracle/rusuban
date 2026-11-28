import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MS } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { clock } from '../src/core/clock.ts';
import { buildBrief } from '../src/modules/items/brief.ts';
import { getItem, openItems, upsertItem, waitingItems } from '../src/modules/items/store.ts';
import { checkWaiting, waitingId } from '../src/modules/items/waiting.ts';
import { setup } from './helpers.ts';

const OWNER = 'owner@example.com';
const DAY = MS.day;

/** Gmail and Jev as the gateway answers them: sent mail, threads, and whether a message asks. */
function fakeGateway(state: {
  sent: {
    messageId: string;
    threadId: string;
    to: string;
    subject: string;
    text: string;
    ago: number;
  }[];
  threads: Record<string, { sender: string; ago: number }[]>;
  asks: Record<string, number>;
}): GatewayClient {
  const now = clock.now();
  const iso = (ago: number) => new Date(now - ago).toISOString();
  return {
    connections: [],
    has: () => true,
    baseUrl: () => '',
    fetch: async () => new Response('{}'),
    json: async <T>(provider: string, path: string, init?: { body?: unknown }) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (provider === 'typesafe') {
        const subject = body.state.sent_by_owner.subject as string;
        return { answers: { asks: { type: 'noul', noul: state.asks[subject] ?? 0.1 } } } as T;
      }
      const slug = path.split('/').pop();
      if (slug === 'GMAIL_GET_PROFILE') return { data: { emailAddress: OWNER } } as T;
      if (slug === 'GMAIL_FETCH_EMAILS')
        return {
          data: {
            messages: state.sent.map((m) => ({
              messageId: m.messageId,
              threadId: m.threadId,
              messageTimestamp: iso(m.ago),
              sender: OWNER,
              to: m.to,
              subject: m.subject,
              messageText: m.text,
            })),
          },
        } as T;
      if (slug === 'GMAIL_FETCH_MESSAGE_BY_THREAD_ID') {
        const t = state.threads[body.arguments.thread_id] ?? [];
        return {
          data: { messages: t.map((m) => ({ sender: m.sender, messageTimestamp: iso(m.ago) })) },
        } as T;
      }
      throw new Error(`unexpected ${provider} ${path}`);
    },
  };
}

test('mail the owner sent that asked for something and got no answer waits under its own tab', async () => {
  const env = setup();
  const config = { ...env.config, COMPOSIO_ACCOUNTS: { gmail: 'ca_g' } };
  const state = {
    sent: [
      {
        messageId: 'm1',
        threadId: 't1',
        to: 'Faith Idagu <faith@vtpass.com>',
        subject: 'Sandbox email',
        text: 'Can you approve the sandbox access today?',
        ago: 5 * DAY,
      },
      {
        messageId: 'm2',
        threadId: 't2',
        to: 'Dana <dana@example.com>',
        subject: 'Thanks!',
        text: 'Thanks, got it.',
        ago: 4 * DAY,
      },
      {
        messageId: 'm3',
        threadId: 't3',
        to: 'noreply@github.com',
        subject: 'Re: build',
        text: 'Can you check?',
        ago: 4 * DAY,
      },
      {
        messageId: 'm4',
        threadId: 't4',
        to: 'Osmond <osmond@vtpass.com>',
        subject: 'Live access',
        text: 'When can we go live?',
        ago: 6 * DAY,
      },
      // A company's team inbox is people: it counts.
      {
        messageId: 'm5',
        threadId: 't5',
        to: 'support@fonbnk.com',
        subject: 'Sandbox API access',
        text: 'Could you enable sandbox access for our org?',
        ago: 3 * DAY + 1000,
      },
    ],
    threads: {
      t1: [{ sender: OWNER, ago: 5 * DAY }],
      t5: [{ sender: OWNER, ago: 3 * DAY + 1000 }],
      // Osmond answered after the owner wrote.
      t4: [
        { sender: OWNER, ago: 6 * DAY },
        { sender: 'Osmond <osmond@vtpass.com>', ago: 2 * DAY },
      ],
    } as Record<string, { sender: string; ago: number }[]>,
    asks: {
      'Sandbox email': 0.95,
      'Thanks!': 0.05,
      'Re: build': 0.9,
      'Live access': 0.95,
      'Sandbox API access': 0.99,
    },
  };
  const r = await checkWaiting(env.db, fakeGateway(state), config);
  assert.deepEqual(r, { sent: 5, opened: 2, closed: 0 });

  const w = getItem(env.db, waitingId('t1', 'm1'));
  assert.ok(w);
  assert.equal(w.sender, 'Faith Idagu', 'the row names who owes the answer');
  assert.match(w.why ?? '', /haven't answered yet/);
  assert.deepEqual(
    waitingItems(env.db).map((i) => i.id),
    [waitingId('t1', 'm1'), waitingId('t5', 'm5')],
    'oldest first; noreply@ never counts, support@ does',
  );
  assert.ok(
    !openItems(env.db, 'can_wait').some((i) => i.id === w.id),
    'not listed twice under Later',
  );
  assert.equal((w.triage as { next?: string }).next, 'follow_up');
  assert.match(buildBrief(env.db, 'UTC').waiting?.join() ?? '', /t1/);

  // A second pass asks Jev nothing new and opens nothing twice.
  assert.deepEqual(await checkWaiting(env.db, fakeGateway(state), config), {
    sent: 5,
    opened: 0,
    closed: 0,
  });

  // Faith answers: the item closes.
  state.threads.t1 = [
    { sender: OWNER, ago: 5 * DAY },
    { sender: 'Faith Idagu <faith@vtpass.com>', ago: DAY },
  ];
  const after = await checkWaiting(env.db, fakeGateway(state), config);
  assert.equal(after.closed, 1);
  assert.equal(getItem(env.db, waitingId('t1', 'm1'))?.status, 'done');
  assert.deepEqual(
    waitingItems(env.db).map((i) => i.id),
    [waitingId('t5', 'm5')],
  );
});

test('only the people written to can answer, and a new ask in an answered thread waits again', async () => {
  const env = setup();
  const config = { ...env.config, COMPOSIO_ACCOUNTS: { gmail: 'ca_g' } };
  const state = {
    sent: [
      {
        messageId: 'g1',
        threadId: 'grp',
        to: 'Bob <bob@acme.io>',
        subject: 'Send the contract',
        text: 'Bob, can you send the contract?',
        ago: 4 * DAY,
      },
      {
        messageId: 's1',
        threadId: 'sup',
        to: 'support@vtpass.com',
        subject: 'Sandbox',
        text: 'Can you enable sandbox?',
        ago: 5 * DAY,
      },
    ],
    threads: {
      // Alice (cc'd) says thanks: that doesn't answer what Bob was asked.
      grp: [
        { sender: OWNER, ago: 4 * DAY },
        { sender: 'Alice <alice@other.org>', ago: 3 * DAY },
      ],
      // Faith answers from her own address at the same company: answered.
      sup: [
        { sender: OWNER, ago: 5 * DAY },
        { sender: 'Faith Idagu <faith@vtpass.com>', ago: 4 * DAY },
      ],
    } as Record<string, { sender: string; ago: number }[]>,
    asks: { 'Send the contract': 0.95, Sandbox: 0.95, 'One more thing': 0.95 },
  };
  await checkWaiting(env.db, fakeGateway(state), config);
  assert.deepEqual(
    waitingItems(env.db).map((i) => i.id),
    [waitingId('grp', 'g1')],
  );
  // Later the owner asks again in the answered VTpass thread, and nobody answers for 3 days.
  state.sent.push({
    messageId: 's2',
    threadId: 'sup',
    to: 'Faith Idagu <faith@vtpass.com>',
    subject: 'One more thing',
    text: 'Could you also raise our limit?',
    ago: 3 * DAY + 1000,
  });
  state.threads.sup?.push({ sender: OWNER, ago: 3 * DAY + 1000 });
  await checkWaiting(env.db, fakeGateway(state), config);
  assert.ok(
    waitingItems(env.db).some((i) => i.id === waitingId('sup', 's2')),
    'the new ask waits, though the thread had an answer before',
  );
});
