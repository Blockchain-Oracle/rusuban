import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidToolInputError } from 'ai';
import { repairStringifiedFields } from '../src/brain/repair.ts';

const call = (input: string) => ({
  type: 'tool-call' as const,
  toolCallId: 'c1',
  toolName: 'schedule_routine',
  input,
});
const err = new InvalidToolInputError({
  toolName: 'schedule_routine',
  toolInput: '{}',
  cause: new Error('x'),
});
const run = (input: string) =>
  repairStringifiedFields({ toolCall: call(input), error: err } as never);

test('a nested object sent as JSON text is parsed back', async () => {
  const r = await run(
    JSON.stringify({ title: 'Water', schedule: '{"time": "08:00", "type": "daily"}' }),
  );
  assert.deepEqual(JSON.parse(r?.input ?? '{}'), {
    title: 'Water',
    schedule: { time: '08:00', type: 'daily' },
  });
});

test('nothing to repair gives up (the model retries as usual)', async () => {
  assert.equal(await run(JSON.stringify({ title: 'Water', schedule: '<schedule/>' })), null);
  assert.equal(await run('not json'), null);
});
