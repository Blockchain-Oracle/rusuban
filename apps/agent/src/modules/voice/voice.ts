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
const SECRET_ID = 'voice.secretId';
const AGENT = 'voice.agent';

/** Spoken turns are short; a session ends on its own after this. */
const MAX_SESSION_SECONDS = 15 * 60;

function voiceConfig(config: Config, secretId: string) {
  return {
    conversation_config: {
      agent: {
        first_message: 'Hi {{owner_name}}, what can I do for you?',
        language: 'en',
        prompt: {
          prompt: "You are Rusuban, {{owner_name}}'s personal agent, talking out loud.",
          llm: 'custom-llm',
          temperature: null,
          custom_llm: {
            url: `${config.PUBLIC_URL}/voice/v1/chat/completions`,
            model_id: 'rusuban',
            api_key: { secret_id: secretId },
            // Each session names the thread its words go to.
            request_headers: { 'x-rusuban-thread': { variable_name: 'thread_id' } },
          },
        },
      },
      conversation: { max_duration_seconds: MAX_SESSION_SECONDS },
    },
  };
}

/** The voice agent's name changes when its setup or address does, so a stale one is never used. */
const nameFor = (config: Config) =>
  `Rusuban voice ${createHash('sha256')
    .update(`${config.PUBLIC_URL}|v1`)
    .digest('hex')
    .slice(0, 8)}`;

/** The secret ElevenLabs sends as its key (made once, kept on the agent and in ElevenLabs). */
async function ensureSecret(db: Db, gw: GatewayClient, config: Config): Promise<string> {
  const known = getSetting<string>(db, SECRET_ID);
  if (known && getSetting<string>(db, SECRET)) return known;
  const value = randomBytes(32).toString('base64url');
  const r = await gw.json<{ secret_id: string }>('elevenlabs', '/v1/convai/secrets', {
    method: 'POST',
    body: JSON.stringify({ type: 'new', name: `${nameFor(config)} key`, value }),
    retries: 0,
  });
  setSetting(db, SECRET, value);
  setSetting(db, SECRET_ID, r.secret_id);
  return r.secret_id;
}

/** The ElevenLabs voice agent for this install, made on first use and kept pointing here. */
export async function ensureVoiceAgent(db: Db, gw: GatewayClient, config: Config): Promise<string> {
  if (!config.PUBLIC_URL) throw new Error('This agent has no public address for voice');
  const name = nameFor(config);
  const saved = getSetting<{ name: string; id: string }>(db, AGENT);
  if (saved?.name === name) return saved.id;
  const secretId = await ensureSecret(db, gw, config);
  const created = await gw.json<{ agent_id: string }>('elevenlabs', '/v1/convai/agents/create', {
    method: 'POST',
    body: JSON.stringify({ name, ...voiceConfig(config, secretId) }),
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
export function voiceCaller(db: Db, authorization: string | undefined): boolean {
  const secret = getSetting<string>(db, SECRET);
  const given = authorization?.replace(/^Bearer\s+/i, '') ?? '';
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
