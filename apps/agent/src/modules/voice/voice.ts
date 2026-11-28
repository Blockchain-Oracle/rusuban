import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { GatewayClient } from '@rusuban/sprites';
import type { Config } from '../../config.ts';
import { clock } from '../../core/clock.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import type { Db } from '../../db/client.ts';

/**
 * Talking to the agent: ElevenLabs listens, keeps the turns and speaks; the brain is this agent.
 * The ElevenLabs voice agent's "custom LLM" is this agent's own /voice endpoint, so every word
 * goes through the same tools, cards and rules as typing. ElevenLabs proves itself with a secret
 * kept in its workspace; the app gets a short-lived session token minted through the connector,
 * so no key ever reaches a phone or a browser.
 */

const SECRET = 'voice.secret';
const AGENT = 'voice.agent';

/** Spoken turns are short; a session ends on its own after this. */
const MAX_SESSION_SECONDS = 15 * 60;

function voiceConfig(config: Config, secret: string) {
  return {
    conversation_config: {
      agent: {
        first_message: 'Hi {{owner_name}}, what can I do for you?',
        language: 'en',
        max_conversation_duration_message: "That's our time. Everything we did is in your chat.",
        prompt: {
          prompt: "You are Rusuban, {{owner_name}}'s personal agent, talking out loud.",
          llm: 'custom-llm',
          temperature: null,
          // Our agent may run tools before it speaks: ElevenLabs waits this long before it
          // treats the turn as failed (the most it allows).
          cascade_timeout_seconds: 15,
          // The agent hangs up when the owner is done (our stream sends the end_call).
          built_in_tools: {
            end_call: {
              type: 'system',
              name: 'end_call',
              description: "End the call once the owner says they're done.",
              params: { system_tool_type: 'end_call' },
            },
          },
          custom_llm: {
            // A base address: ElevenLabs adds /chat/completions itself.
            url: `${config.PUBLIC_URL}/voice/v1`,
            model_id: 'rusuban',
            // ElevenLabs proves itself with this header; each session names its thread.
            request_headers: {
              'x-rusuban-voice': secret,
              'x-rusuban-thread': { variable_name: 'thread_id' },
              // One id per call, so a request ElevenLabs sends again is the same turn.
              'x-rusuban-session': { variable_name: 'voice_session' },
            },
          },
        },
      },
      turn: {
        turn_timeout: 10,
        // A minute of silence ends the call on its own.
        silence_end_call_timeout: 60,
        // A guess at the turn sends the same words twice; wait for the real end of speech.
        speculative_turn: false,
        soft_timeout_config: {
          timeout_seconds: 3,
          message: 'Mm, okay...',
          use_llm_generated_message: false,
        },
      },
      conversation: { max_duration_seconds: MAX_SESSION_SECONDS },
    },
  };
}

/** The voice agent's name changes when its setup or address does, so a stale one is never used. */
const nameFor = (config: Config) =>
  `Rusuban voice ${createHash('sha256')
    .update(`${config.PUBLIC_URL}|v3`)
    .digest('hex')
    .slice(0, 8)}`;

/**
 * The secret ElevenLabs sends with every turn, made once and kept on the agent. It travels as a
 * header in the voice agent's settings (the connector doesn't offer ElevenLabs' secret store), so
 * only someone holding the ElevenLabs account itself can read it.
 */
function ensureSecret(db: Db): string {
  const known = getSetting<string>(db, SECRET);
  if (known) return known;
  const value = randomBytes(32).toString('base64url');
  setSetting(db, SECRET, value);
  return value;
}

/** The ElevenLabs voice agent for this install, made on first use and kept pointing here. */
export async function ensureVoiceAgent(db: Db, gw: GatewayClient, config: Config): Promise<string> {
  if (!config.PUBLIC_URL) throw new Error('This agent has no public address for voice');
  const name = nameFor(config);
  const saved = getSetting<{ name: string; id: string }>(db, AGENT);
  if (saved?.name === name) return saved.id;
  const secret = ensureSecret(db);
  const created = await gw.json<{ agent_id: string }>('elevenlabs', '/v1/convai/agents/create', {
    method: 'POST',
    body: JSON.stringify({ name, ...voiceConfig(config, secret) }),
    retries: 0,
  });
  setSetting(db, AGENT, { name, id: created.agent_id });
  return created.agent_id;
}

/** A session for the app: a WebRTC token (preferred) and a signed URL (WebSocket fallback). */
export async function voiceSession(
  db: Db,
  gw: GatewayClient,
  config: Config,
): Promise<{ agentId: string; token: string | null; signedUrl: string | null }> {
  const agentId = await ensureVoiceAgent(db, gw, config);
  const q = `agent_id=${encodeURIComponent(agentId)}`;
  const [t, s] = await Promise.all([
    gw
      .json<{ token?: string }>('elevenlabs', `/v1/convai/conversation/token?${q}`, { retries: 1 })
      .catch(() => ({ token: undefined })),
    gw
      .json<{ signed_url?: string }>('elevenlabs', `/v1/convai/conversation/get-signed-url?${q}`, {
        retries: 1,
      })
      .catch(() => ({ signed_url: undefined })),
  ]);
  if (!t.token && !s.signed_url) throw new Error('ElevenLabs gave no session');
  return { agentId, token: t.token ?? null, signedUrl: s.signed_url ?? null };
}

/** Is this request ElevenLabs, holding the secret it was given? */
export function voiceCaller(db: Db, header: string | undefined): boolean {
  const secret = getSetting<string>(db, SECRET);
  const given = header ?? '';
  if (!secret || !given) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A thread title for a voice session, by when it started. */
export const voiceTitle = () =>
  `Voice · ${new Date(clock.now()).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;

/** What text-to-speech should not read out: markdown marks, links' addresses, list bullets. */
export function speakable(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/[*_`#>|]/g, '')
    .replace(/^\s*[-•]\s+/gm, '');
}
