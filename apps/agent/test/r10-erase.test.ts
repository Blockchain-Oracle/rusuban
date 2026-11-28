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
