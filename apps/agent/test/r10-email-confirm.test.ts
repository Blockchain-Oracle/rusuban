import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkEmailConfirm, startEmailConfirm } from '../src/approvals/email-confirm.ts';
import { decide, proposeRuleCard } from '../src/approvals/store.ts';
import { setup } from './helpers.ts';

test('with one device, an allow rule is confirmed by the code emailed to the owner, once', async () => {
  const env = setup();
  const card = proposeRuleCard(env.db, {
    kind: 'email.send',
    target: 'dana@example.com',
    requestedByDeviceId: 'dev-1',
  });
  // The same device can't confirm its own request.
  assert.deepEqual(decide(env.db, card.id, 'once', 'dev-1'), { ok: false, reason: 'same_device' });

  // The hub is asked to email the code; the agent keeps only its hash.
  let sent: { code?: string; what?: string } = {};
  let to = '';
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    to = url;
    sent = JSON.parse(String(init?.body ?? '{}'));
    return new Response('{"sent":true}', { status: 200 });
  }) as typeof fetch;
  try {
    const r = await startEmailConfirm(
      env.db,
      { HUB_URL: 'https://hub.test', HUB_SECRET: 'x'.repeat(40), WORKSPACE_ID: undefined },
      card.id,
      'Always allow emails to dana@example.com',
    );
    assert.equal(r, 'sent');
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(to, 'https://hub.test/owner/confirm-mail');
  assert.match(sent.code ?? '', /^\d{6}$/);

  const wrong = sent.code === '000000' ? '111111' : '000000';
  assert.equal(checkEmailConfirm(env.db, card.id, wrong), false, 'a wrong code fails');
  assert.equal(checkEmailConfirm(env.db, card.id, sent.code as string), true, 'the code works');
  assert.equal(checkEmailConfirm(env.db, card.id, sent.code as string), false, 'once only');
  const done = decide(env.db, card.id, 'once', 'dev-1', true);
  assert.equal(done.ok, true);
});

test('without a hub there is no email to confirm with', async () => {
  const env = setup();
  const r = await startEmailConfirm(
    env.db,
    { HUB_URL: undefined, HUB_SECRET: undefined, WORKSPACE_ID: undefined },
    'appr-x',
    'x y z',
  );
  assert.equal(r, 'no_hub');
});
