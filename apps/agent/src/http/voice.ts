import { createHash, randomUUID } from 'node:crypto';
import { AGENT_THREAD } from '@rusuban/shared';
import { eq } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { addUserMessage, ensureConversation, queueRun, runStream } from '../brain/runs.ts';
import { clock } from '../core/clock.ts';
import { appendEvent, follow, GLOBAL_STREAM } from '../core/events.ts';
import { gateway } from '../core/gateway.ts';
import { ownerZone } from '../core/localtime.ts';
import { getSetting } from '../core/settings.ts';
import type { Db } from '../db/client.ts';
import { conversations, runs } from '../db/schema.ts';
import { spokenOutcome } from '../modules/voice/spoken.ts';
import { speakable, voiceCaller, voiceSession, voiceTitle } from '../modules/voice/voice.ts';
import type { AppEnv, Deps } from './context.ts';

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
 * The brain behind voice, for ElevenLabs only (it holds the secret). How a spoken turn goes, per
 * ElevenLabs' custom-LLM docs and what broke on 28 Nov (context/plan/r9-plan.md):
 * - Something is said at once ("Okay... "), then short progress lines while tools run, then the
 *   answer: an empty or silent answer counts as a failure, ElevenLabs asks again, and after
 *   repeated failures it ends the call.
 * - A request ElevenLabs sends again (a retry, a silence turn) is the same turn: its words are
 *   saved once (the id comes from the call's session and the turn's place in the conversation)
 *   and the run that answered them is replayed, never started again.
 * - When the run made cards or started threads, the turn says which, in words, from what actually
 *   happened; then "Anything else?". When the owner is done the agent calls end_call and this
 *   stream asks ElevenLabs to hang up (the OpenAI tool-call format).
 * - A long job doesn't hold the line: after 25 s the turn says it will land in the chat.
 */

/** Said at once when nothing else is ready, so the line is never silent. */
const ACK_AFTER_MS = 600;
/** A spoken turn longer than this hands the rest to the chat. */
const SPOKEN_MAX_MS = 25_000;
/** At most one progress line this often. */
const PROGRESS_GAP_MS = 5_000;
/** What the owner hears while a tool runs. */
const PROGRESS: Record<string, string> = {
  propose_send_email: 'Drafting the email... ',
  propose_reply: 'Drafting the reply... ',
  propose_create_event: 'Adding it to your calendar... ',
  propose_move_event: 'Moving the event... ',
  start_research: 'Starting the research... ',
  start_thread: 'Opening a thread for that... ',
  gmail_search: 'Checking your mail... ',
  calendar_events: 'Checking your calendar... ',
  save_to_drive: 'Saving it to your Drive... ',
  propose_call: 'Setting up the call... ',
  web_search: 'Looking it up... ',
  browse: 'Looking at the site... ',
  create_watcher: 'Setting up the watcher... ',
  schedule_routine: 'Setting up the routine... ',
};
/** A repeat this long after its answer ended is the owner going quiet, not a retry. */
const SILENCE_AFTER_MS = 6_000;
/** Check-ins said per silent turn: the second one hangs up. */
const quiet = new Map<string, number>();
/** Which run answered which spoken turn, so a repeat replays it (kept an hour). */
const answeredBy = new Map<string, { runId: string; at: number }>();
const ANSWERED_TTL_MS = 60 * 60_000;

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
    const all = body?.messages ?? [];
    const last = all.at(-1);
    // Only a request that ends with the owner's words is new speech (after end_call ElevenLabs
    // may send the tool result back: that gets a word, never a new run).
    const said = last?.role === 'user' ? textOf(last.content).trim().slice(0, 4_000) : '';
    const session = (c.req.header('x-rusuban-session') ?? '').trim().slice(0, 80);
    const turn = all.filter((m) => m.role === 'user').length;
    const key = session && said ? `voice-${hash(`${thread}|${session}`)}-${turn}` : null;

    const id = `chatcmpl-${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const encoder = new TextEncoder();
    let open = true;
    let stopFeed: (() => void) | undefined;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (choice: Record<string, unknown>) => {
          if (!open) return;
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: 'rusuban', choices: [{ index: 0, ...choice }] })}\n\n`,
            ),
          );
        };
        let spoken = '';
        const say = (text: string) => {
          if (!text) return;
          spoken += text;
          send({ delta: { role: 'assistant', content: text }, finish_reason: null });
        };
        const close = (finish: 'stop' | 'tool_calls') => {
          if (!open) return;
          send({ delta: {}, finish_reason: finish });
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          open = false;
          controller.close();
        };
        // Hanging up, in the OpenAI tool-call format ElevenLabs reads from a custom LLM.
        const hangUp = () => {
          send({
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `call_${randomUUID().slice(0, 8)}`,
                  type: 'function',
                  function: { name: 'end_call', arguments: '{"reason":"owner is done"}' },
                },
              ],
            },
            finish_reason: null,
          });
          close('tool_calls');
        };
        if (last?.role !== 'user') {
          say('Okay.');
          return close('stop');
        }
        if (!said) {
          say("Sorry, I didn't catch that.");
          return close('stop');
        }
        if (turn === 1 && known.title?.startsWith('Voice ·')) renameFromWords(db, thread, said);

        const ack = setTimeout(() => {
          if (!spoken) say('Okay... ');
        }, ACK_AFTER_MS);
        const threads: string[] = [];
        let wantsEnd = false;
        let lastProgress = 0;
        let timedOut = false;
        /** Follows one run to its end (or the spoken limit), saying its words if `speak`. */
        const followRun = (runId: string, speak: boolean, until: number) =>
          new Promise<void>((resolve) => {
            const finish = () => {
              clearTimeout(cap);
              feed.stop();
              stopFeed = undefined;
              resolve();
            };
            const cap = setTimeout(
              () => {
                timedOut = true;
                finish();
              },
              Math.max(0, until - Date.now()),
            );
            const feed = follow(db, runStream(runId), 0, async (row) => {
              if (row.type === 'end') return finish();
              const ch = row.payload as {
                type?: string;
                delta?: string;
                toolName?: string;
                input?: { title?: string };
              };
              if (!speak) return;
              if (ch.type === 'text-delta' && ch.delta) say(speakable(ch.delta));
              if (ch.type === 'tool-input-available' && ch.toolName) {
                if (ch.toolName === 'end_call') wantsEnd = true;
                if (ch.toolName === 'start_thread' && ch.input?.title) threads.push(ch.input.title);
                const line = PROGRESS[ch.toolName];
                if (line && Date.now() - lastProgress > PROGRESS_GAP_MS) {
                  lastProgress = Date.now();
                  say(line);
                }
              }
            });
            stopFeed = finish;
          });
        const until = Date.now() + SPOKEN_MAX_MS;

        // A repeat of a turn already answered: replay its run, start nothing new.
        prune();
        const before = key ? answeredBy.get(key) : undefined;
        let runId: string | null = before?.runId ?? null;
        const answered = runId ? db.select().from(runs).where(eq(runs.id, runId)).get() : undefined;
        const quietFor =
          answered?.endedAt && !['queued', 'running'].includes(answered.status)
            ? Date.now() - answered.endedAt
            : 0;
        if (key && quietFor > SILENCE_AFTER_MS) {
          // The same words long after they were answered: the owner went quiet (ElevenLabs takes
          // a turn after its silence timeout). Check in, then hang up; never replay the answer.
          clearTimeout(ack);
          const nudges = (quiet.get(key) ?? 0) + 1;
          quiet.set(key, nudges);
          if (nudges >= 2) {
            say("I'll hang up now. Everything we did is in your chat.");
            return hangUp();
          }
          say("Are you still there? If there's nothing else, I can hang up.");
          return close('stop');
        }
        if (runId) {
          // ElevenLabs asked again while the answer was still coming: the same answer, replayed.
          await followRun(runId, true, until);
        } else {
          const saidAt = clock.now();
          addUserMessage(db, thread, { id: key ?? randomUUID(), text: said, voice: true });
          // A run already under way finishes first (unspoken); the run after it answers these words.
          for (let i = 0; i < 3 && open && Date.now() < until; i++) {
            const run = queueRun(db, thread, 'you');
            void worker.kick('voice');
            const fresh = run.createdAt >= saidAt;
            if (fresh) {
              runId = run.id;
              if (key) answeredBy.set(key, { runId: run.id, at: Date.now() });
            }
            await followRun(run.id, fresh, until);
            if (fresh) break;
          }
        }
        clearTimeout(ack);
        if (!open) return;
        if (timedOut) {
          say(" This one's taking a bit longer; it'll be in your chat. Anything else?");
          return close('stop');
        }
        const outcome = runId ? spokenOutcome(db, runId, threads, ownerZone(db)) : '';
        if (outcome && !/\bcards?\b/i.test(spoken)) say(` ${outcome}`);
        if (wantsEnd) return hangUp();
        if (outcome && !spoken.trim().endsWith('?')) say(' Anything else?');
        if (!spoken.trim()) say('Done.');
        close('stop');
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

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

function prune() {
  const old = Date.now() - ANSWERED_TTL_MS;
  for (const [k, v] of answeredBy)
    if (v.at < old) {
      answeredBy.delete(k);
      quiet.delete(k);
    }
}

/** A voice thread named by when it started is renamed from the first thing said. */
function renameFromWords(db: Db, thread: string, said: string) {
  const words = said.replace(/^(um+|uh+|hey|hi|hello|okay|ok|so)[,.!\s]+/i, '').split(/\s+/);
  const title = words
    .slice(0, 7)
    .join(' ')
    .replace(/[,.;:!?]+$/, '');
  if (title.length < 3) return;
  db.update(conversations)
    .set({ title: title.charAt(0).toUpperCase() + title.slice(1, 60) })
    .where(eq(conversations.id, thread))
    .run();
  appendEvent(db, GLOBAL_STREAM, 'message', { conversationId: thread });
}
