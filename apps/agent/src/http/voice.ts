import { randomUUID } from 'node:crypto';
import { AGENT_THREAD } from '@rusuban/shared';
import { eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { addUserMessage, ensureConversation, queueRun, runStream } from '../brain/runs.ts';
import { follow } from '../core/events.ts';
import { gateway } from '../core/gateway.ts';
import { getSetting } from '../core/settings.ts';
import { conversations } from '../db/schema.ts';
import { speakable, voiceCaller, voiceSession, voiceTitle } from '../modules/voice/voice.ts';
import type { AppEnv, Deps } from './context.ts';

/** Silence before a short "one moment" so the line never sounds dead while tools run. */
const FILLER_AFTER_MS = 2_500;
/** A spoken turn that hasn't finished by now ends (the thread still gets the full answer). */
const TURN_MAX_MS = 90_000;

/** The text of an OpenAI-style message (a string, or parts with text). */
const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((p) => (p && typeof p === 'object' && 'text' in p ? String(p.text) : ''))
          .join(' ')
      : '';

/**
 * The brain behind voice, for ElevenLabs only (it holds the secret): each spoken turn becomes
 * the owner's message in the session's thread, runs like any other, and its words stream back as
 * OpenAI-style chunks for ElevenLabs to speak.
 */
export function voiceBrainRoutes({ db, worker }: Deps) {
  const app = new Hono();
  const brain = async (c: Context) => {
    if (!voiceCaller(db, c.req.header('x-rusuban-voice')))
      return c.json({ error: 'unauthorized' }, 401);
    const thread = c.req.header('x-rusuban-thread') ?? '';
    const known =
      thread && db.select().from(conversations).where(eq(conversations.id, thread)).get();
    if (!known) return c.json({ error: 'unknown_thread' }, 404);
    const body = (await c.req.json().catch(() => null)) as {
      messages?: { role?: string; content?: unknown }[];
    } | null;
    const last = [...(body?.messages ?? [])].reverse().find((m) => m.role === 'user');
    const said = textOf(last?.content).trim().slice(0, 4_000);

    const id = `chatcmpl-${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const chunk = (content: string, finish: 'stop' | null = null) =>
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                id,
                object: 'chat.completion.chunk',
                created,
                model: 'rusuban',
                choices: [
                  {
                    index: 0,
                    delta: content ? { role: 'assistant', content } : {},
                    finish_reason: finish,
                  },
                ],
              })}\n\n`,
            ),
          );
        const end = () => {
          chunk('', 'stop');
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        };
        if (!said) return end();
        addUserMessage(db, thread, { id: randomUUID(), text: said, voice: true });
        const run = queueRun(db, thread, 'you');
        void worker.kick('voice');
        let spoke = false;
        const filler = setTimeout(() => {
          if (spoke) return;
          spoke = true;
          chunk('One moment... ');
        }, FILLER_AFTER_MS);
        await new Promise<void>((resolve) => {
          const cap = setTimeout(resolve, TURN_MAX_MS);
          const feed = follow(db, runStream(run.id), 0, async (row) => {
            if (row.type === 'end') {
              clearTimeout(cap);
              feed.stop();
              resolve();
              return;
            }
            const ch = row.payload as { type?: string; delta?: string };
            if (ch.type === 'text-delta' && ch.delta) {
              spoke = true;
              chunk(speakable(ch.delta));
            }
          });
        });
        clearTimeout(filler);
        end();
      },
    });
    return new Response(stream, {
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
    });
  };
  // ElevenLabs adds /chat/completions to the base address it is given; either path answers.
  app.post('/v1/chat/completions', brain);
  app.post('/v1/chat/completions/chat/completions', brain);
  return app;
}

/** The app asks for a voice session in the thread it is showing (Home by default). */
export function voiceApiRoutes({ db, config, log }: Deps) {
  const app = new Hono<AppEnv>();
  app.post('/voice/session', async (c) => {
    const body = z
      .object({ threadId: z.string().max(80).optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    const gw = await gateway(db, log);
    if (!gw?.has('elevenlabs')) return c.json({ error: 'no_voice' }, 409);
    try {
      const s = await voiceSession(db, gw, config);
      // The thread the app shows (a new chat isn't saved until its first words: made here).
      const wanted = body.success ? body.data.threadId : undefined;
      const threadId =
        wanted === AGENT_THREAD.id
          ? AGENT_THREAD.id
          : ensureConversation(
              db,
              wanted && /^[\w-]{8,80}$/.test(wanted) ? wanted : undefined,
              voiceTitle(),
            );
      return c.json({
        ...s,
        threadId,
        ownerName: getSetting<string>(db, 'owner.name') ?? 'there',
      });
    } catch (err) {
      log(`[voice] session failed: ${String(err)}`);
      return c.json({ error: 'voice_failed' }, 502);
    }
  });
  return app;
}
