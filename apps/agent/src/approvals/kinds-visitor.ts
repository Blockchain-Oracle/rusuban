import { APPROVAL } from '@rusuban/shared';
import { z } from 'zod';
import { getSetting } from '../core/settings.ts';
import type { ActionKind } from './kinds.ts';
import { NotRunError } from './not-run.ts';

/**
 * A reply to a visitor from Rusuban's own AgentMail address (PLAN C17, D18, §2.8.8). Always asks:
 * the visitor is someone the owner has never written to. The card shows the sender as AgentMail
 * reports it (never the model's words) and the send is bound to that message.
 */

interface Inbox {
  inboxId: string;
  email: string;
}

interface AgentMailMessage {
  message_id: string;
  from?: string;
  subject?: string;
}

const ADDRESS = /<([^>]+)>/;
const addressOf = (s: unknown) => {
  const t = String(s ?? '').trim();
  return (t.match(ADDRESS)?.[1] ?? t).toLowerCase();
};

export const agentmailReplyKind: ActionKind<{ messageId: string; body: string }> = {
  kind: 'agentmail.reply',
  title: "Reply from Rusuban's address",
  schema: z.object({
    messageId: z.string().min(1).max(300),
    body: z.string().trim().min(1).max(5_000),
  }),
  floor: () => 'Replies to visitors always ask.',
  target: (a) => a.messageId,
  render: (a) => ({ messageId: a.messageId, body: a.body }),
  fields: (a) => [{ label: 'Message', value: a.body }],
  volatile: [],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.email,
  irreversible: 'Once sent, an email cannot be unsent.',
  async resolve(a, ctx) {
    const inbox = ctx.db ? getSetting<Inbox>(ctx.db, 'agentmail.inbox') : undefined;
    if (!inbox) return null;
    const m = await ctx.gw
      .json<AgentMailMessage>(
        'agentmail',
        `/v0/inboxes/${encodeURIComponent(inbox.inboxId)}/messages/${encodeURIComponent(a.messageId)}`,
      )
      .catch(() => null);
    if (!m?.from) return null;
    const to = addressOf(m.from);
    return {
      binding: { inboxId: inbox.inboxId, messageId: a.messageId, to },
      fields: [
        { label: 'From', value: inbox.email },
        { label: 'To', value: to },
        { label: 'Subject', value: `Re: ${m.subject ?? '(no subject)'}` },
      ],
      recipients: [to],
      target: to,
    };
  },
  async revalidate(p, ctx) {
    const b = p.binding as { inboxId: string; messageId: string } | undefined;
    if (!b) return 'The message to reply to is missing.';
    const m = await ctx.gw
      .json<AgentMailMessage>(
        'agentmail',
        `/v0/inboxes/${encodeURIComponent(b.inboxId)}/messages/${encodeURIComponent(b.messageId)}`,
      )
      .catch(() => null);
    return m ? null : 'The visitor message is gone.';
  },
  async execute(p, ctx) {
    const b = p.binding as { inboxId: string; messageId: string } | undefined;
    if (!b) throw new NotRunError('The message to reply to is missing.');
    const sent = await ctx.gw.json<{ message_id?: string }>(
      'agentmail',
      `/v0/inboxes/${encodeURIComponent(b.inboxId)}/messages/${encodeURIComponent(b.messageId)}/reply`,
      { method: 'POST', body: JSON.stringify({ text: p.body }), retries: 0 },
    );
    return { result: { messageId: sent.message_id ?? null }, externalRef: sent.message_id };
  },
};
