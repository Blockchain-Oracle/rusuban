import { randomUUID } from 'node:crypto';
import { AGENT_THREAD } from '@rusuban/shared';
import { eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { addUserMessage, ensureConversation, queueRun, runStream } from '../brain/runs.ts';
import { clock } from '../core/clock.ts';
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
    let open = true;
    let stopFeed: (() => void) | undefined;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const chunk = (content: string, finish: 'stop' | null = null) => {
          if (!open) return;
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
        };
        const end = () => {
          if (!open) return;
          chunk('', 'stop');
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          open = false;
          controller.close();
        };
        if (!said) return end();
        const saidAt = clock.now();
        addUserMessage(db, thread, { id: randomUUID(), text: said, voice: true });
        let spoke = false;
        const filler = setTimeout(() => {
          if (spoke) return;
          spoke = true;
          chunk('One moment... ');
        }, FILLER_AFTER_MS);
        const deadline = Date.now() + TURN_MAX_MS;
        /** Follows one run to its end (or the turn's deadline), speaking its words if `speak`. */
        const followRun = (runId: string, speak: boolean) =>
          new Promise<void>((resolve) => {
            const finish = () => {
              clearTimeout(cap);
              feed.stop();
              stopFeed = undefined;
              resolve();
            };
            const cap = setTimeout(finish, Math.max(0, deadline - Date.now()));
            const feed = follow(db, runStream(runId), 0, async (row) => {
              if (row.type === 'end') return finish();
              const ch = row.payload as { type?: string; delta?: string };
              if (speak && ch.type === 'text-delta' && ch.delta) {
                spoke = true;
                chunk(speakable(ch.delta));
              }
            });
            stopFeed = finish;
          });
        // A run already under way finishes first (unspoken); the run after it answers these words.
        for (let turn = 0; turn < 3 && open && Date.now() < deadline; turn++) {
          const run = queueRun(db, thread, 'you');
          void worker.kick('voice');
          const fresh = run.createdAt >= saidAt;
          await followRun(run.id, fresh);
          if (fresh) break;
        }
        clearTimeout(filler);
        end();
      },
      // ElevenLabs hung up (the owner spoke over it): stop following; the thread still gets the answer.
      cancel() {
        open = false;
        stopFeed?.();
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
