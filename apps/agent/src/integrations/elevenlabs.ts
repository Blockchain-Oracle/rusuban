import { createHash } from 'node:crypto';
import type { GatewayClient } from '@rusuban/sprites';

/**
 * ElevenLabs Agents through the Sprites connector (PLAN S06, D11, D21). Calls go out on the
 * owner's Twilio number imported in ElevenLabs. The caller agent's words that matter are fixed in
 * this file: the opening line says it is an AI assistant calling for the owner, and every call
 * only fills `{{…}}` variables — prompt, first message, language and voice overrides are switched
 * off on the agent, so no brief (and no injected text) can remove the disclosure.
 */

export const CALL_MAX_SECONDS = 300;
export const RINGING_TIMEOUT_SECONDS = 45;

export const FIRST_MESSAGE =
  "Hi, I'm an AI assistant calling for {{owner_name}} about {{topic}}. This call may be recorded.";

const PROMPT = `You are an AI assistant on a phone call for {{owner_name}}, calling {{business}}.
You always say you are an AI assistant if asked, and you never claim to be human.
Your goal: {{goal}}
You may agree to: {{may_agree}}
Agree to nothing else. Never give card numbers, passwords, one-time codes, or personal details
beyond {{owner_name}}'s name. If they ask for something you can't agree to, say {{owner_name}}
will get back to them. If you reach voicemail, leave a short message with the goal and hang up.
Be brief and polite, note any reference or ticket number they give, and end the call when the
goal is met or clearly can't be met.`;

/** What the agent must report after every call (ElevenLabs data collection). */
export const DATA_COLLECTION = {
  outcome: { type: 'string', description: 'One sentence: what the business said or agreed.' },
  goal_met: { type: 'boolean', description: 'Did the business agree to the goal of the call?' },
  amount: { type: 'string', description: 'Any amount agreed or mentioned, exactly as said.' },
  reference: { type: 'string', description: 'Any reference, case or ticket number given.' },
  next_step: { type: 'string', description: 'What happens next, and by when, if they said.' },
} as const;

/** The variables a call fills; everything else about the agent is fixed above. */
export interface CallVariables {
  owner_name: string;
  business: string;
  topic: string;
  goal: string;
  may_agree: string;
  approval_id: string;
}

export function agentConfig() {
  return {
    conversation_config: {
      agent: {
        first_message: FIRST_MESSAGE,
        language: 'en',
        prompt: { prompt: PROMPT, temperature: 0.3 },
        // An unset variable would be read out literally; every one has a safe default.
        dynamic_variables: {
          dynamic_variable_placeholders: {
            owner_name: 'the owner',
            business: 'your company',
            topic: 'a customer request',
            goal: 'ask how they can help, then end the call politely',
            may_agree: 'nothing; take a message',
            approval_id: 'none',
          },
        },
      },
      conversation: { max_duration_seconds: CALL_MAX_SECONDS },
    },
    platform_settings: {
      data_collection: DATA_COLLECTION,
      // No per-call override of the words that make the call honest (D21).
      overrides: {
        conversation_config_override: {
          agent: { prompt: { prompt: false }, first_message: false, language: false },
          tts: { voice_id: false },
        },
      },
    },
  };
}

/** The agent's name carries a hash of its template, so a changed template makes a new agent. */
export function agentName(): string {
  const hash = createHash('sha256').update(JSON.stringify(agentConfig())).digest('hex').slice(0, 8);
  return `Rusuban caller ${hash}`;
}

let cachedAgent: { name: string; id: string } | undefined;

/** Finds the caller agent for the current template, or creates it. */
export async function callerAgent(gw: GatewayClient): Promise<string> {
  const name = agentName();
  if (cachedAgent?.name === name) return cachedAgent.id;
  const found = await gw.json<{ agents?: { agent_id: string; name: string }[] }>(
    'elevenlabs',
    `/v1/convai/agents?search=${encodeURIComponent(name)}&page_size=30`,
    { retries: 1 },
  );
  let id = found.agents?.find((a) => a.name === name)?.agent_id;
  if (!id) {
    const created = await gw.json<{ agent_id: string }>('elevenlabs', '/v1/convai/agents/create', {
      method: 'POST',
      body: JSON.stringify({ name, ...agentConfig() }),
      retries: 0,
    });
    id = created.agent_id;
  }
  cachedAgent = { name, id };
  return id;
}

export interface PhoneNumber {
  phone_number: string;
  phone_number_id: string;
  label?: string;
  provider?: string;
  supports_outbound?: boolean;
}

/** The owner's number that can call out (imported from Twilio in the ElevenLabs dashboard). */
export async function outboundNumber(gw: GatewayClient): Promise<PhoneNumber | null> {
  const list = await gw.json<PhoneNumber[] | { phone_numbers?: PhoneNumber[] }>(
    'elevenlabs',
    '/v1/convai/phone-numbers',
    { retries: 1 },
  );
  const numbers = Array.isArray(list) ? list : (list.phone_numbers ?? []);
  return numbers.find((n) => n.supports_outbound !== false) ?? null;
}

/** Places the call. Never retried: a timeout after sending may already be ringing someone. */
export async function placeCall(
  gw: GatewayClient,
  p: { agentId: string; phoneNumberId: string; to: string; variables: CallVariables },
) {
  return gw.json<{
    success?: boolean;
    message?: string;
    conversation_id?: string;
    callSid?: string;
  }>('elevenlabs', '/v1/convai/twilio/outbound-call', {
    method: 'POST',
    retries: 0,
    body: JSON.stringify({
      agent_id: p.agentId,
      agent_phone_number_id: p.phoneNumberId,
      to_number: p.to,
      conversation_initiation_client_data: { dynamic_variables: p.variables },
      telephony_call_config: { ringing_timeout_secs: RINGING_TIMEOUT_SECONDS },
    }),
  });
}

export interface Conversation {
  status?: 'initiated' | 'in-progress' | 'processing' | 'done' | 'failed';
  transcript?: { role?: string; message?: string | null; time_in_call_secs?: number }[];
  metadata?: {
    start_time_unix_secs?: number;
    call_duration_secs?: number;
    termination_reason?: string;
  };
  analysis?: {
    call_successful?: string;
    transcript_summary?: string;
    data_collection_results?: Record<string, { value?: unknown; rationale?: string }>;
  };
}

export async function getConversation(gw: GatewayClient, id: string): Promise<Conversation> {
  return gw.json<Conversation>('elevenlabs', `/v1/convai/conversations/${encodeURIComponent(id)}`, {
    retries: 1,
  });
}
