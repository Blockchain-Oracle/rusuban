import { MODEL } from '@rusuban/shared';
import { createAgentUIStream, isStepCount, ToolLoopAgent, tool } from 'ai';
import { z } from 'zod';
import type { Config } from '../config.ts';
import type { Db } from '../db/client.ts';
import { loadBrain } from './models.ts';

/**
 * `server.mjs brain-check`: one real streamed agent turn with a tool call through the gateway,
 * printing the UI chunk types and the answer. Proves the AI SDK path on this Sprite.
 */
export async function brainCheck(db: Db, config: Config): Promise<number> {
  const brain = await loadBrain(db, config, (m) => console.error(m));
  if (!brain) {
    console.error('no brain connector reachable (outside a Sprite, or none connected)');
    return 1;
  }
  console.log(`brain: ${brain.provider} ${brain.brainId} (fast: ${brain.fastId})`);
  let toolRan = false;
  const agent = new ToolLoopAgent({
    model: brain.brain,
    instructions: 'Call the clock tool once, then answer in one short sentence.',
    tools: {
      clock: tool({
        description: 'Current time in UTC.',
        inputSchema: z.object({}),
        execute: async () => {
          toolRan = true;
          return { utc: new Date().toISOString() };
        },
      }),
    },
    stopWhen: isStepCount(3),
    maxRetries: MODEL.maxRetries,
  });
  const started = Date.now();
  const stream = await createAgentUIStream({
    agent,
    uiMessages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'What time is it?' }] }],
    timeout: MODEL.timeout,
  });
  const types: string[] = [];
  let text = '';
  let firstChunkMs = 0;
  for await (const chunk of stream) {
    if (!firstChunkMs) firstChunkMs = Date.now() - started;
    if (types.at(-1) !== chunk.type) types.push(chunk.type);
    if (chunk.type === 'text-delta') text += chunk.delta;
  }
  console.log(
    `first chunk ${firstChunkMs} ms · total ${Date.now() - started} ms · tool ran: ${toolRan}`,
  );
  console.log(`chunks: ${types.join(' → ')}`);
  console.log(`answer: ${text.trim()}`);
  return toolRan && text ? 0 : 1;
}
