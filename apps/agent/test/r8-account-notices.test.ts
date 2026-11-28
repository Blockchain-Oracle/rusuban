import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GatewayClient } from '@rusuban/sprites';
import { eq } from 'drizzle-orm';
import { conversationMessages } from '../src/brain/runs.ts';
import { clock } from '../src/core/clock.ts';
import { connectionsCache, items, messages } from '../src/db/schema.ts';
import { getItem, upsertItem } from '../src/modules/items/store.ts';
import {
  ACCOUNT_DANGER,
  classify,
  connectedApps,
  decideBucket,
  learnedBucket,
  learnSender,
  ownConnectionNotice,
  recheckInbox,
} from '../src/modules/items/triage.ts';
import { postNote } from '../src/modules/notes/notes.ts';
import { setup } from './helpers.ts';

/** The notices on the owner's real Home on 28 November, as their mail sent them. */
const NOTICES = {
  composio: {
    title: 'Security alert',
    senderAddress: 'no-reply@accounts.google.com',
    preview:
      "You allowed Composio access to some of your Google Account data. If you didn't allow Composio access to some of your Google Account data, someone else may be trying to access it.",
  },
  boxSprites: {
    title: 'Box login from "Sprites"',
    senderAddress: 'noreply@box.com',
    preview:
      'Box login from "Sprites". This application has now been added to your login activity list. If this was you, you can disregard this email.',
  },
  githubOllama: {
    title: '[GitHub] A third-party OAuth application has been added to your account',
    senderAddress: 'noreply@github.com',
    preview:
      'Hey Blockchain-Oracle! A third-party OAuth application (Ollama) with user:email scopes was recently authorized to access your account.',
  },
  githubYou: {
    title: '[GitHub] A third-party OAuth application has been added to your account',
    senderAddress: 'noreply@github.com',
    preview:
      'Hey Blockchain-Oracle! A third-party OAuth application (You.com Account Verification) with read:user scopes was recently authorized to access your account.',
  },
  agentmailDevice: {
    title: 'New device signed in to your AgentMail account',
    senderAddress: 'no-reply@console.agentmail.to',
    preview:
      "A new device just signed in to your AgentMail account. If you don't recognize this device, please check your account.",
  },
  coinbaseKey: {
    title: 'A new API key has been created',
    senderAddress: 'no-reply@info.coinbase.com',
    preview: 'This is a confirmation that a new API key was created on your Coinbase account.',
  },
};

const APPS = [
  'Sprites',
  'Fly.io',
  'Rusuban',
  'AgentMail',
  'Box',
  'Composio',
  'GitHub',
  'Ollama',
  'Pinecone',
];

test('a notice naming an app Rusuban holds is the owner’s own setup (code fact)', () => {
  const at = (n: keyof typeof NOTICES) => ownConnectionNotice({ ...NOTICES[n], detail: {} }, APPS);
  assert.equal(at('composio'), 'Composio');
  assert.equal(at('boxSprites'), 'Sprites');
  assert.equal(at('githubOllama'), 'Ollama');
  // Not an app Rusuban holds, or no app named apart from the sender: Jev decides.
  assert.equal(at('githubYou'), null);
  assert.equal(at('agentmailDevice'), null);
  assert.equal(at('coinbaseKey'), null);
  // Not an account notice at all.
  assert.equal(
    ownConnectionNotice(
      {
        title: 'Pinecone pricing update',
        senderAddress: 'news@pinecone.io',
        preview: 'New plans',
        detail: {},
      },
      APPS,
    ),
    null,
  );
  // Names are matched as written: "box" in "inbox" is not Box.
  assert.equal(
    ownConnectionNotice(
      {
        title: 'New sign-in',
        senderAddress: 'x@google.com',
        preview: 'A new sign-in to your inbox',
        detail: {},
      },
      APPS,
    ),
    null,
  );
});

test('danger signs keep an account notice away from the rules', () => {
  const danger = {
    title: 'Critical security alert',
    senderAddress: 'no-reply@accounts.google.com',
    preview:
      'Suspicious sign-in prevented. Someone tried to sign in after Composio was granted access.',
    detail: {},
  };
  assert.equal(ownConnectionNotice(danger, APPS), null);
  assert.ok(ACCOUNT_DANGER.test('Your password was changed'));
  assert.ok(ACCOUNT_DANGER.test('2-Step Verification turned off'));
  assert.ok(
    !ACCOUNT_DANGER.test(NOTICES.composio.preview),
    '"if you didn\'t" is not a danger sign',
  );
});

test('an account notice needs you only when someone else may be behind it', () => {
  const notice = (someoneElse: number | null, danger = false) =>
    decideBucket({ kind: 'account_notice', kindP: 0.95, needsOwner: 0.95, someoneElse, danger });
  assert.equal(notice(0.1), 'ignore');
  assert.equal(notice(null), 'ignore');
  assert.equal(notice(0.85), 'needs_you');
  assert.equal(notice(0.1, true), 'needs_you');
});

/** A gateway whose Jev answers by subject, the way the live one answers these items. */
type Answer = { kind: string; needs: number; someoneElse?: number };
function fakeJev(byTitle: Record<string, Answer>, seen: unknown[] = []): GatewayClient {
  return {
    connections: [],
    has: (p: string) => p === 'typesafe',
    baseUrl: () => '',
    fetch: async () => new Response('{}'),
    json: async <T>(_p: string, _path: string, init?: { body?: unknown }) => {
      const body = JSON.parse(String(init?.body)) as {
        state: { item: { subject: string }; owner: { timezone: string } };
      };
      seen.push(body.state);
      const a = byTitle[body.state.item.subject] ?? { kind: 'person_asks', needs: 0.95 };
      return {
        answers: {
          kind: { type: 'choice', choice: a.kind, probabilities: { [a.kind]: 0.9 } },
          needs_owner: { type: 'noul', noul: a.needs },
          someone_else: { type: 'noul', noul: a.someoneElse ?? 0.05 },
        },
      } as T;
    },
  };
}

test('the recheck files self-caused notices and takes back their notes', async () => {
  const env = setup();
  const now = clock.now();
  for (const provider of ['composio', 'box', 'github', 'ollama', 'agentmail'])
    env.db.insert(connectionsCache).values({ provider, baseUrl: 'x', checkedAt: now }).run();
  assert.ok(connectedApps(env.db).includes('Composio'));
  const add = (externalId: string, n: (typeof NOTICES)[keyof typeof NOTICES] | null, extra = {}) =>
    upsertItem(env.db, {
      source: 'gmail',
      externalId,
      sender: 'Sender',
      ...(n ?? {
        title: 'Re: API Request Declined',
        senderAddress: 'support@vtpass.com',
        preview: 'Please fix the sandbox email and resubmit.',
      }),
      occurredAt: now - 1000,
      bucket: 'needs_you',
      ...extra,
    });
  add('composio', NOTICES.composio);
  add('coinbase', NOTICES.coinbaseKey);
  add('vtpass', null);
  upsertItem(env.db, {
    source: 'watcher',
    externalId: 'hit',
    title: 'Now £51.77: A Light in the Attic',
    occurredAt: now - 1000,
    bucket: 'needs_you',
  });
  postNote(env.db, 'Google: Composio got access. Check your account.', {
    kind: 'item',
    itemId: 'gmail:composio',
    actions: ['open'],
  });
  postNote(env.db, 'Coinbase: a new key. Delete it if it was not you.', {
    kind: 'item',
    itemId: 'gmail:coinbase',
    actions: ['open'],
  });
  // A preparation the agent ran for the Coinbase item: its request and its reply.
  const { runs: runsTable } = await import('../src/db/schema.ts');
  env.db
    .insert(runsTable)
    .values({
      id: 'r-prep',
      conversationId: 'agent',
      startedBy: 'item',
      status: 'done',
      createdAt: now,
    })
    .run();
  env.db
    .insert(messages)
    .values([
      {
        id: 'prep-ask',
        conversationId: 'agent',
        role: 'user',
        parts: [{ type: 'text', text: 'Prepare' }],
        metadata: { kind: 'prep', itemId: 'gmail:coinbase' },
        createdAt: now + 1,
      },
      {
        id: 'prep-reply',
        conversationId: 'agent',
        role: 'assistant',
        parts: [{ type: 'text', text: 'Review your API keys now.' }],
        metadata: {},
        runId: 'r-prep',
        createdAt: now + 2,
      },
    ])
    .run();
  const before = conversationMessages(env.db, 'agent').length;
  const seen: unknown[] = [];

  const r = await recheckInbox(
    { db: env.db, log: () => {}, config: env.config },
    fakeJev(
      {
        'A new API key has been created': { kind: 'account_notice', needs: 0.9 },
        'Re: API Request Declined': { kind: 'person_asks', needs: 0.93 },
      },
      seen,
    ),
  );
  const first = seen[0] as {
    owner: { timezone: string; apps_connected_through_rusuban: string[] };
  };
  assert.ok(first.owner.timezone, 'Jev is told the owner’s timezone');
  assert.ok(first.owner.apps_connected_through_rusuban.includes('Composio'));
  assert.equal(r.checked, 3, 'watcher hits are the owner’s own asks and are not rechecked');
  assert.equal(r.moved, 2);

  const composio = getItem(env.db, 'gmail:composio');
  assert.equal(composio?.bucket, 'ignore');
  assert.equal(
    (composio?.triage as { rule?: string } | undefined)?.rule,
    'your own Composio connection',
  );
  assert.match(composio?.why ?? '', /Composio, which you connected/);
  const coinbase = getItem(env.db, 'gmail:coinbase');
  assert.equal(coinbase?.bucket, 'ignore');
  assert.match(coinbase?.why ?? '', /your own sign-in or approval/);
  assert.equal(
    (coinbase?.triage as { kind?: { choice?: string } } | undefined)?.kind?.choice,
    'account_notice',
  );
  assert.equal(getItem(env.db, 'gmail:vtpass')?.bucket, 'needs_you', 'a person waiting stays');
  assert.equal(getItem(env.db, 'watcher:hit')?.bucket, 'needs_you');

  // Both notes and the prep pair are gone from the thread, and kept (marked) in the table.
  const after = conversationMessages(env.db, 'agent');
  assert.equal(before - after.length, 4);
  assert.ok(!after.some((m) => m.id === 'prep-reply'));
  const kept = env.db.select().from(messages).where(eq(messages.id, 'prep-reply')).get();
  assert.equal((kept?.metadata as { retracted?: number } | undefined)?.retracted, 1);
  assert.equal(env.db.select().from(items).all().length, 4);
});

test('moving an item teaches its sender, and the next mail from them lands there', async () => {
  const env = setup();
  const now = clock.now();
  upsertItem(env.db, {
    source: 'gmail',
    externalId: 'okx1',
    sender: 'OKX',
    senderAddress: 'noreply@okx.com',
    title: 'Time to verify your account',
    occurredAt: now - 2000,
    bucket: 'needs_you',
  });
  const item = getItem(env.db, 'gmail:okx1');
  assert.ok(item);
  learnSender(env.db, item, 'ignore');
  upsertItem(env.db, {
    source: 'gmail',
    externalId: 'okx2',
    sender: 'OKX',
    senderAddress: 'NoReply@okx.com',
    title: 'Last chance to verify',
    occurredAt: now - 1000,
  });
  const next = getItem(env.db, 'gmail:okx2');
  assert.ok(next);
  assert.equal(learnedBucket(env.db, next), 'ignore');
  learnSender(env.db, item, 'can_wait');
  const c = await classify(
    env.db,
    fakeJev({ 'Last chance to verify': { kind: 'service_update', needs: 0.1 } }),
    env.config,
    next,
  );
  assert.equal(c.bucket, 'can_wait', 'the owner’s choice beats Jev for machine mail');
  assert.match(c.why ?? '', /moved mail from this sender/);
  const ask = await classify(
    env.db,
    fakeJev({ 'Last chance to verify': { kind: 'person_asks', needs: 0.95 } }),
    env.config,
    next,
  );
  assert.equal(ask.bucket, 'needs_you', 'but never over a person asking');
});

test('a brief made stale by a re-sort is taken back and posted again with the true count', async () => {
  const { refreshBriefAfterResort } = await import('../src/modules/items/brief.ts');
  const { briefs } = await import('../src/db/schema.ts');
  const { localParts } = await import('../src/core/localtime.ts');
  const env = setup();
  const now = clock.now();
  for (const [id, title] of [
    ['a', 'Security alert'],
    ['b', 'Re: invoice'],
  ] as const)
    upsertItem(env.db, {
      source: 'gmail',
      externalId: id,
      sender: id === 'a' ? 'Google' : 'Dana',
      title,
      occurredAt: now - 1000,
      bucket: 'needs_you',
    });
  const day = localParts(now, 'UTC').day;
  env.db
    .insert(briefs)
    .values({
      day,
      body: { needsYou: ['gmail:a', 'gmail:b'], canWait: 0, today: [], couldntCheck: [] },
    })
    .run();
  postNote(env.db, 'Good morning. 2 things need you: Google: Security alert; Dana: Re: invoice.', {
    kind: 'brief',
    actions: ['open'],
  });
  assert.equal(refreshBriefAfterResort(env.db, 'UTC'), false, 'nothing moved yet');
  env.db.update(items).set({ bucket: 'can_wait' }).where(eq(items.id, 'gmail:a')).run();
  assert.equal(refreshBriefAfterResort(env.db, 'UTC'), true);
  const texts = conversationMessages(env.db, 'agent').map(
    (m) =>
      (m.parts as { type: string; text?: string }[]).find((p) => p.type === 'text')?.text ?? '',
  );
  assert.ok(!texts.some((t) => t.startsWith('Good morning. 2 things')), 'the stale brief is gone');
  const updated = texts.find((t) => t.startsWith('Updated brief'));
  assert.match(updated ?? '', /1 of this morning's items moved to Later/);
  assert.match(updated ?? '', /1 thing needs you: Dana: Re: invoice/);
});

test('Later is re-sorted too, items only ever move down, and a thread shows one row', async () => {
  const { foldThreads } = await import('../src/modules/items/triage.ts');
  const env = setup();
  const now = clock.now();
  const add = (externalId: string, title: string, bucket: 'needs_you' | 'can_wait', extra = {}) =>
    upsertItem(env.db, {
      source: 'gmail',
      externalId,
      sender: 'S',
      senderAddress: `${externalId}@example.com`,
      title,
      occurredAt: now - 1000,
      bucket,
      ...extra,
    });
  add('promo', 'Black Friday: 50% off', 'can_wait');
  add('code', '301872 is your Mitome code', 'can_wait');
  add('fyi', 'Notes from Tuesday', 'can_wait');
  add('ask', 'Can you sign this?', 'can_wait');
  const r = await recheckInbox(
    { db: env.db, log: () => {}, config: env.config },
    fakeJev({
      'Black Friday: 50% off': { kind: 'marketing', needs: 0.05 },
      'Notes from Tuesday': { kind: 'person_update', needs: 0.1 },
      'Can you sign this?': { kind: 'person_asks', needs: 0.95 },
    }),
  );
  assert.equal(getItem(env.db, 'gmail:promo')?.bucket, 'ignore');
  assert.equal(getItem(env.db, 'gmail:code')?.bucket, 'ignore', 'codes are filed by the code rule');
  assert.equal(getItem(env.db, 'gmail:fyi')?.bucket, 'can_wait');
  assert.equal(getItem(env.db, 'gmail:ask')?.bucket, 'can_wait', 'a recheck never raises an item');
  assert.equal(r.moved, 2);

  // Two messages in one VTpass thread: the ask stays, the older one folds into it.
  add('t-old', 'Re: Live API access', 'can_wait', { threadId: 'th1', occurredAt: now - 5000 });
  add('t-new', 'Re: Live API access', 'needs_you', { threadId: 'th1', occurredAt: now - 1000 });
  // An earlier unanswered ask outranks a later "thanks".
  add('u-ask', 'Can you confirm?', 'needs_you', { threadId: 'th2', occurredAt: now - 5000 });
  add('u-thx', 'Thanks!', 'can_wait', { threadId: 'th2', occurredAt: now - 1000 });
  assert.equal(foldThreads(env.db), 2);
  assert.equal(getItem(env.db, 'gmail:t-old')?.status, 'done');
  assert.equal(getItem(env.db, 'gmail:t-new')?.status, 'open');
  assert.equal(getItem(env.db, 'gmail:u-ask')?.status, 'open');
  assert.equal(getItem(env.db, 'gmail:u-thx')?.status, 'done');
});

test('logic review: codes, sign-ins, learning, folding, retraction and the brief', async () => {
  const { codeSaysCanWait, foldThreads } = await import('../src/modules/items/triage.ts');
  const { retractItemNotes } = await import('../src/modules/notes/notes.ts');
  const { runs } = await import('../src/db/schema.ts');
  // 1. Only a delivered code is a code; a danger sign never is.
  assert.equal(
    codeSaysCanWait({ title: 'Can you fix our OTP login before noon?', preview: '' }),
    false,
  );
  assert.equal(
    codeSaysCanWait({
      title: 'Suspicious sign-in blocked',
      preview: 'Do not share your verification code 482913.',
    }),
    false,
  );
  assert.equal(
    codeSaysCanWait({ title: 'OTP for Login Attempt', preview: 'Your OTP is 482913' }),
    true,
  );
  // 2. A sign-in naming a connected app is Jev's call (place and time); an app approval is a fact.
  assert.equal(
    ownConnectionNotice(
      {
        title: 'New sign-in from Sprites in Moscow',
        senderAddress: 'no-reply@box.com',
        preview: 'A new sign-in',
        detail: {},
      },
      APPS,
    ),
    null,
  );
  assert.equal(ownConnectionNotice({ ...NOTICES.boxSprites, detail: {} }, APPS), 'Sprites');
  // 3. A sender correction re-routes machine mail only.
  const learned = { kindP: 0.9, needsOwner: 0.9, learned: 'ignore' as const };
  assert.equal(decideBucket({ ...learned, kind: 'person_asks' }), 'needs_you');
  assert.equal(decideBucket({ ...learned, kind: 'money_problem' }), 'needs_you');
  assert.equal(decideBucket({ ...learned, kind: 'account_notice', someoneElse: 0.9 }), 'needs_you');
  assert.equal(decideBucket({ ...learned, kind: 'marketing' }), 'ignore');

  const env = setup();
  const { ensureAgentThread } = await import('../src/modules/notes/notes.ts');
  ensureAgentThread(env.db);
  const now = clock.now();
  const add = (id: string, bucket: 'needs_you' | 'can_wait' | 'ignore' | 'pending', ago: number) =>
    upsertItem(env.db, {
      source: 'gmail',
      externalId: id,
      title: id,
      threadId: 'th',
      occurredAt: now - ago,
      bucket,
    });
  // 4. Two open asks in one thread both stay; an unsorted item is never folded.
  add('ask1', 'needs_you', 5000);
  add('ask2', 'needs_you', 4000);
  add('fresh', 'pending', 3000);
  add('receipt', 'ignore', 2000);
  foldThreads(env.db);
  assert.equal(getItem(env.db, 'gmail:ask1')?.status, 'open');
  assert.equal(getItem(env.db, 'gmail:ask2')?.status, 'open');
  assert.equal(getItem(env.db, 'gmail:fresh')?.status, 'open');
  assert.equal(getItem(env.db, 'gmail:receipt')?.status, 'done');

  // 5. A prep that never answered, then an unrelated question: the answer is never taken back.
  env.db
    .insert(runs)
    .values({
      id: 'r-you',
      conversationId: 'agent',
      startedBy: 'you',
      status: 'done',
      createdAt: now,
    })
    .run();
  env.db
    .insert(messages)
    .values([
      {
        id: 'p1',
        conversationId: 'agent',
        role: 'user',
        parts: [],
        metadata: { kind: 'prep', itemId: 'gmail:x' },
        createdAt: now + 1,
      },
      {
        id: 'q1',
        conversationId: 'agent',
        role: 'user',
        parts: [{ type: 'text', text: 'Weather?' }],
        createdAt: now + 2,
      },
      {
        id: 'a1',
        conversationId: 'agent',
        role: 'assistant',
        parts: [{ type: 'text', text: 'Sunny.' }],
        runId: 'r-you',
        createdAt: now + 3,
      },
    ])
    .run();
  // The prep message is followed by the owner's own question, so its "reply" slot is not an answer.
  retractItemNotes(env.db, 'gmail:x');
  assert.ok(conversationMessages(env.db, 'agent').some((m) => m.id === 'a1'));
  assert.ok(!conversationMessages(env.db, 'agent').some((m) => m.id === 'p1'));
});
