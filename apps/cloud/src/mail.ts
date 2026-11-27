import {
  createGatewayClient,
  type GatewayClient,
  insideSprite,
  listGateway,
} from '@rusuban/sprites';
import { CLOUD, type HubConfig } from './config.ts';
import type { Store } from './store.ts';
import { internal } from './workspaces.ts';

/**
 * The try inbox (one shared AgentMail address for every trial): the hub sends sign-in codes
 * from it, and routes mail sent to it by the code in the subject ("K7Q2") to that workspace.
 * The AgentMail key stays in the Sprites connector; the hub reaches it through the gateway.
 */

let gw: { client: GatewayClient; at: number } | null = null;

async function gateway(): Promise<GatewayClient | null> {
  if (!insideSprite()) return null;
  if (gw && Date.now() - gw.at < 60 * 60_000) return gw.client;
  const list = await listGateway();
  gw = { client: createGatewayClient(list), at: Date.now() };
  return gw.client;
}

export async function ensureTryInbox(
  store: Store,
): Promise<{ inboxId: string; email: string } | null> {
  if (store.state.tryInbox) return store.state.tryInbox;
  const g = await gateway();
  if (!g?.has('agentmail')) return null;
  const list = await g.json<{ inboxes?: { inbox_id: string; email?: string }[] }>(
    'agentmail',
    '/v0/inboxes',
  );
  const found = list.inboxes?.find((i) =>
    (i.email ?? i.inbox_id).startsWith(`${CLOUD.tryInboxUsername}@`),
  );
  const made =
    found ??
    (await g.json<{ inbox_id: string; email?: string }>('agentmail', '/v0/inboxes', {
      method: 'POST',
      body: JSON.stringify({ username: CLOUD.tryInboxUsername, display_name: 'Rusuban' }),
      retries: 0,
    }));
  store.state.tryInbox = { inboxId: made.inbox_id, email: made.email ?? made.inbox_id };
  store.save();
  return store.state.tryInbox;
}

export async function sendMail(
  store: Store,
  to: string,
  subject: string,
  text: string,
): Promise<boolean> {
  const inbox = await ensureTryInbox(store).catch(() => null);
  const g = await gateway();
  if (!inbox || !g) return false;
  const res = await g.fetch(
    'agentmail',
    `/v0/inboxes/${encodeURIComponent(inbox.inboxId)}/messages/send`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: [to], subject, text }),
      retries: 0,
    },
  );
  await res.body?.cancel();
  return res.ok;
}

interface Message {
  message_id: string;
  thread_id?: string;
  from?: string;
  subject?: string;
  timestamp?: string;
  created_at?: string;
  extracted_text?: string;
  text?: string;
  preview?: string;
}

const splitFrom = (from = '') => {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m
    ? { name: m[1]?.trim() || null, address: m[2]?.trim() ?? null }
    : { name: null, address: from.trim() || null };
};

const CODE_IN_SUBJECT = /\b([A-HJ-NP-Z2-9]{4})\b/gi;

/** How many handled message ids the hub remembers (the inbox is read newest-first, 25 at a time). */
const SEEN_KEPT = 500;

/**
 * New mail in the try inbox goes to the workspace whose code is in its subject. Handled messages
 * are remembered by id (mail sent from the inbox to itself is never "unread", so that label
 * can't be relied on); the rest is marked handled too.
 */
export async function routeTryInbox(
  cfg: HubConfig,
  store: Store,
  log: (m: string) => void,
): Promise<number> {
  const inbox = await ensureTryInbox(store).catch(() => null);
  const g = await gateway();
  if (!inbox || !g) return 0;
  const box = encodeURIComponent(inbox.inboxId);
  const list = await g.json<{ messages?: Message[] }>(
    'agentmail',
    `/v0/inboxes/${box}/messages?labels=received&limit=25`,
  );
  const seen = new Set(store.state.inboxSeen);
  const fresh = (list.messages ?? []).filter((m) => !seen.has(m.message_id)).reverse();
  let routed = 0;
  for (const m of fresh) {
    const subject = m.subject ?? '';
    const ws = [...subject.matchAll(CODE_IN_SUBJECT)]
      .map((x) => store.byCode(x[1] ?? ''))
      .find(Boolean);
    try {
      if (ws) {
        const full = await g.json<Message>(
          'agentmail',
          `/v0/inboxes/${box}/messages/${encodeURIComponent(m.message_id)}`,
        );
        const from = splitFrom(full.from ?? m.from);
        const r = await internal(cfg, store, ws, '/inbox', {
          messageId: m.message_id,
          threadId: m.thread_id ?? null,
          fromName: from.name,
          fromAddress: from.address,
          subject:
            subject.replace(new RegExp(`\\s*\\b${ws.code}\\b\\s*`, 'i'), ' ').trim() || subject,
          text: full.extracted_text ?? full.text ?? m.preview ?? '',
          at: Date.parse(m.timestamp ?? m.created_at ?? '') || Date.now(),
        });
        if (r.status >= 300) throw new Error(`workspace answered ${r.status}`);
        routed++;
      }
      store.state.inboxSeen = [...store.state.inboxSeen, m.message_id].slice(-SEEN_KEPT);
      store.save();
    } catch (err) {
      log(`[inbox] ${m.message_id}: ${String(err)}`);
    }
  }
  return routed;
}
