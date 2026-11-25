import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionKind } from '../src/approvals/kinds.ts';
import { agentConfig, FIRST_MESSAGE } from '../src/integrations/elevenlabs.ts';
import { setup } from './helpers.ts';

const ARGS = {
  to: '+2348012345678',
  business: 'Bolt',
  topic: 'a refund',
  goal: 'get the refund paid',
  mayAgree: 'a refund to the original card',
  ownerName: 'Abu',
  callId: 'k1',
};

test('a call always asks, and its card opens with the AI disclosure', () => {
  const spec = actionKind('call.place');
  assert.equal(spec.floor?.(ARGS), 'Phone calls always ask.');
  const opens = spec.fields(ARGS).find((f) => f.label === 'Opens with')?.value;
  assert.equal(
    opens,
    "Hi, I'm an AI assistant calling for Abu about a refund. This call may be recorded.",
  );
  assert.throws(
    () => spec.schema.parse({ ...ARGS, to: '08012345678' }),
    'international numbers only',
  );
});

test('the caller agent forbids per-call overrides of its words', () => {
  const c = agentConfig();
  assert.equal(c.conversation_config.agent.first_message, FIRST_MESSAGE);
  assert.match(FIRST_MESSAGE, /AI assistant/);
  const o = c.platform_settings.overrides.conversation_config_override;
  assert.deepEqual(o.agent, { prompt: { prompt: false }, first_message: false, language: false });
  assert.equal(c.conversation_config.conversation.max_duration_seconds, 300);
});

test('a call follows its card, and a finished conversation files the outcome and the case', async () => {
  const { cases } = await import('../src/db/schema.ts');
  const { applyCallCard, applyConversation } = await import('../src/modules/calls/calls.ts');
  const { getCall, insertCall } = await import('../src/modules/calls/store.ts');
  const { caseTimeline } = await import('../src/modules/money/cases.ts');
  const env = setup();
  env.db
    .insert(cases)
    .values({
      id: 'c1',
      kind: 'refund_owed',
      merchant: 'Bolt',
      summary: 's',
      threadId: 't',
      messageId: 'm',
    })
    .run();
  insertCall(env.db, {
    id: 'k1',
    caseId: 'c1',
    approvalId: 'a1',
    business: 'Bolt',
    toNumber: ARGS.to,
    goal: ARGS.goal,
    mayAgree: ARGS.mayAgree,
  });
  insertCall(env.db, {
    id: 'k2',
    approvalId: 'a2',
    business: 'X',
    toNumber: ARGS.to,
    goal: 'g',
    mayAgree: 'm',
  });
  const card = (id: string, jobId: string, result: Record<string, unknown> = {}) =>
    ({ id, jobId, kind: 'call.place', result }) as never;

  applyCallCard(env.db, env.config, card('a2', 'k2'), 'denied', () => {});
  assert.equal(getCall(env.db, 'k2')?.status, 'not_placed');

  // No conversation id: nothing to watch in a test.
  applyCallCard(env.db, env.config, card('a1', 'k1', { callSid: 'CA1' }), 'done', () => {});
  const dialing = getCall(env.db, 'k1');
  assert.equal(dialing?.status, 'dialing');
  if (!dialing) return;
  const done = applyConversation(env.db, dialing, {
    status: 'done',
    transcript: [
      { role: 'agent', message: "Hi, I'm an AI assistant calling for Abu.", time_in_call_secs: 0 },
      { role: 'user', message: 'Sure, refund issued, reference R-42.', time_in_call_secs: 6 },
      { role: 'user', message: null, time_in_call_secs: 9 },
    ],
    metadata: { call_duration_secs: 41 },
    analysis: {
      transcript_summary: 'Bolt agreed to refund; reference R-42.',
      data_collection_results: {
        outcome: { value: 'Refund issued' },
        reference: { value: 'R-42' },
      },
    },
  });
  assert.equal(done?.status, 'done');
  assert.equal(done?.durationSecs, 41);
  assert.equal(done?.transcript?.length, 2, 'empty lines dropped');
  assert.ok(caseTimeline(env.db, 'c1').some((e) => e.title === 'Called Bolt: Refund issued'));
});

test('Twilio geo-permission refusals read as a fix the owner can make', async () => {
  const { callError } = await import('../src/approvals/kinds.ts');
  assert.match(
    callError('Twilio error 21215: Account not authorized to call +234…'),
    /geo permissions/,
  );
  assert.equal(callError('busy'), 'busy');
});
