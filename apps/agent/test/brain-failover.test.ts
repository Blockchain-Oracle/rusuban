import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APICallError, generateText, wrapLanguageModel } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { failover, isOutOfCredit, jsonOnly } from '../src/brain/models.ts';

const answer = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage: {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  },
  warnings: [],
});

const noCredit = () =>
  new APICallError({
    message: 'You have no credits remaining. Add credits to continue using the API.',
    url: 'https://gateway/openai/v1/responses',
    requestBodyValues: {},
    statusCode: 429,
    isRetryable: true,
  });

test('out-of-credit errors are told apart from other failures', () => {
  assert.equal(isOutOfCredit(noCredit()), true);
  assert.equal(isOutOfCredit({ statusCode: 402, message: 'Payment Required' }), true);
  assert.equal(
    isOutOfCredit({ statusCode: 429, message: 'Rate limit reached, retry in 2s' }),
    false,
  );
  assert.equal(isOutOfCredit(new Error('socket hang up')), false);
});

test('a provider out of credit hands the call to the spare, and stays handed over', async () => {
  let mainCalls = 0;
  const main = new MockLanguageModelV4({
    doGenerate: async () => {
      mainCalls++;
      throw noCredit();
    },
  });
  const spare = new MockLanguageModelV4({ doGenerate: async () => answer('from the spare') });
  const logs: string[] = [];
  const model = wrapLanguageModel({
    model: main,
    middleware: failover('mock-main', 'mock-spare', spare, (m) => logs.push(m)),
  });
  const a = await generateText({ model, prompt: 'hi', maxRetries: 0 });
  assert.equal(a.text, 'from the spare');
  const b = await generateText({ model, prompt: 'again', maxRetries: 0 });
  assert.equal(b.text, 'from the spare');
  assert.equal(mainCalls, 1, 'the out-of-credit provider is skipped while it is down');
  assert.equal(logs.length, 1);
});

test('other errors are not hidden by the spare', async () => {
  const main = new MockLanguageModelV4({
    doGenerate: async () => {
      throw new Error('bad request: tool schema');
    },
  });
  const spare = new MockLanguageModelV4({ doGenerate: async () => answer('spare') });
  const model = wrapLanguageModel({
    model: main,
    middleware: failover('mock-main-2', 'mock-spare', spare, () => {}),
  });
  await assert.rejects(generateText({ model, prompt: 'hi', maxRetries: 0 }), /tool schema/);
});

test('a JSON reply is cleaned down to the object', () => {
  assert.equal(jsonOnly('```json\n{"a":1}\n```'), '{"a":1}');
  assert.equal(jsonOnly('<think>plan {x}</think>Here you go: {"b":[1,2]} done'), '{"b":[1,2]}');
  assert.equal(jsonOnly('no json here'), 'no json here');
});
