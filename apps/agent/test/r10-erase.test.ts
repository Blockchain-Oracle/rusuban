import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import { addUserMessage, ensureConversation } from '../src/brain/runs.ts';
import { getSetting, setSetting } from '../src/core/settings.ts';
import { type approvals, conversations, devices, items, type messages } from '../src/db/schema.ts';
import { eraseEverything } from '../src/modules/account/erase.ts';
import { insertCall } from '../src/modules/calls/store.ts';
import { setup } from './helpers.ts';

const count = (
  env: ReturnType<typeof setup>,
  t: typeof items | typeof messages | typeof approvals,
) => env.db.select({ n: sql<number>`count(*)` }).from(t).get()?.n ?? 0;

test('erase removes the owner’s data and keeps the agent, its devices and its setup', async () => {
  const env = setup({ OWNER_TIMEZONE: 'Africa/Lagos' });
  env.db
    .insert(devices)
    .values({
      id: 'dev1',
      name: 'Abu’s Mac',
      tokenHash: 'h',
      role: 'owner',
      platform: 'web',
    } as never)
    .run();
  const thread = ensureConversation(env.db, 'thread-1', 'Plan my week');
  addUserMessage(env.db, thread, { id: 'm1', text: 'Plan my week' });
  env.db
    .insert(items)
    .values({
      id: 'gmail:x1',
      source: 'gmail',
      externalId: 'x1',
      title: 'Your invoice',
      occurredAt: Date.now(),
    } as never)
    .run();
  insertCall(env.db, {
    id: 'k1',
    approvalId: 'a-k1',
    business: 'Clinic',
    toNumber: '+2348000000000',
    goal: 'Book',
    mayAgree: 'a time',
  });
  setSetting(env.db, 'owner.name', 'Abu');
  setSetting(env.db, 'owner.timezone.test', 'kept');

  const erased = await eraseEverything(env.db, env.config, null);
  assert.ok(erased.threads >= 1);
  assert.equal(erased.items, 1);

  assert.equal(count(env, items), 0, 'items gone');
  assert.equal(
    env.db
      .select()
      .from(conversations)
      .all()
      .map((c) => c.id)
      .join(','),
    'agent',
    'only the agent thread, empty and ready',
  );
  assert.equal(
    env.db.select({ n: sql<number>`count(*)` }).from(devices).get()?.n,
    1,
    'this device stays paired',
  );
  assert.ok(!getSetting(env.db, 'owner.name'), 'personal settings gone');
  assert.equal(getSetting(env.db, 'owner.timezone.test'), 'kept', 'setup kept');
});

test('memory on Pinecone that fails to delete is owed, said, and cleared on a retry', async () => {
  const { createGatewayClient } = await import('@rusuban/sprites');
  const { remotePending, retryRemoteErase } = await import('../src/modules/account/erase.ts');
  const { memories } = await import('../src/db/schema.ts');
  const env = setup();
  env.db
    .insert(memories)
    .values({ source: 'chat', fact: 'Dana is my accountant' } as never)
    .run();
  let pineconeUp = false;
  const gw = createGatewayClient(
    {
      connections: [
        {
          provider: 'pinecone',
          display_name: 'pinecone',
          gateway_base_url: 'https://gw.test/p',
          scopes: [],
        },
      ],
    },
    async () =>
      pineconeUp ? new Response('{}', { status: 200 }) : new Response('down', { status: 500 }),
  );
  const erased = await eraseEverything(env.db, env.config, gw);
  assert.deepEqual(erased.remotePending, ['chat'], 'not reported as erased while Pinecone failed');
  assert.deepEqual(remotePending(env.db), ['chat'], 'owed, durably');
  // Erasing again still knows what's owed (the local rows are already gone).
  assert.deepEqual((await eraseEverything(env.db, env.config, gw)).remotePending, ['chat']);
  pineconeUp = true;
  assert.deepEqual(await retryRemoteErase(env.db, gw), [], 'cleared once Pinecone answers');
  assert.deepEqual(remotePending(env.db), []);
  // Without the gateway it can't tell: kept, never dropped. Memory written after the two
  // erases lives in that source's newest namespace, and that is what is owed.
  const { namespaceOf } = await import('../src/modules/memory/memory.ts');
  assert.equal(namespaceOf(env.db, 'gmail'), 'gmail~e2', 'each erase moves writes on');
  env.db
    .insert(memories)
    .values({ source: 'gmail', fact: 'x' } as never)
    .run();
  assert.deepEqual((await eraseEverything(env.db, env.config, null)).remotePending, ['gmail~e2']);
  // A late clear of an old namespace never touches what is written now.
  assert.equal(namespaceOf(env.db, 'gmail'), 'gmail~e3');
});

test('forgetting one fact deletes it here at once and owes Pinecone until it confirms', async () => {
  const { createGatewayClient } = await import('@rusuban/sprites');
  const { forgetMemory, owedRemote, payOwedRemote } = await import(
    '../src/modules/memory/memory.ts'
  );
  const { memories } = await import('../src/db/schema.ts');
  const env = setup();
  const row = env.db
    .insert(memories)
    .values({ source: 'chat', fact: 'Dana is my accountant', pineconeId: 'm1' } as never)
    .returning()
    .get();
  let up = false;
  const gw = createGatewayClient(
    {
      connections: [
        {
          provider: 'pinecone',
          display_name: 'pinecone',
          gateway_base_url: 'https://gw.test/p',
          scopes: [],
        },
      ],
    },
    async () => (up ? new Response('{}', { status: 200 }) : new Response('down', { status: 500 })),
  );
  assert.equal(await forgetMemory(env.db, gw, row.id), true);
  assert.equal(env.db.select().from(memories).all().length, 0, 'gone here at once');
  assert.deepEqual(owedRemote(env.db), [{ ns: 'chat', ids: ['m1'] }]);
  up = true;
  assert.deepEqual(await payOwedRemote(env.db, gw), []);
});
