import { APPROVAL } from '@rusuban/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getSetting } from '../core/settings.ts';
import { items } from '../db/schema.ts';
import type { ActionKind } from './kinds.ts';
import { NotRunError } from './not-run.ts';

/**
 * A reply to a visitor from Rusuban's own AgentMail address. Always asks:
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
  reply_to?: string | string[];
}

/**
 * Who a reply really reaches: the Reply-To header wins over From. A visitor's mail whose Reply-To
 * points somewhere else would send Rusuban's reply to a third party, so it gets no card.
 */
export function replyTarget(m: AgentMailMessage): string | null {
  if (!m.from) return null;
  const from = addressOf(m.from);
  const replyTo = (Array.isArray(m.reply_to) ? m.reply_to : m.reply_to ? [m.reply_to] : [])
    .map(addressOf)
    .filter(Boolean);
  if (replyTo.length && (replyTo.length > 1 || replyTo[0] !== from)) return null;
  return from;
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
    if (!inbox || !ctx.db) return null;
    // The model may pass the item's id ("agentmail:<message id>") or the message id itself.
    const messageId = a.messageId.replace(/^agentmail:/, '');
    // Only mail this agent received: a shared inbox (Rusuban Cloud's try inbox) holds other
    // agents' messages too, and the model never picks which one to answer.
    const mine = ctx.db
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.source, 'agentmail'), eq(items.externalId, messageId)))
      .get();
    if (!mine) return null;
    const m = await ctx.gw
      .json<AgentMailMessage>(
        'agentmail',
        `/v0/inboxes/${encodeURIComponent(inbox.inboxId)}/messages/${encodeURIComponent(messageId)}`,
      )
      .catch(() => null);
    const to = m ? replyTarget(m) : null;
    if (!m || !to) return null;
    return {
      binding: { inboxId: inbox.inboxId, messageId: messageId, to },
      // The whole reply is on the card: the owner approves exactly what goes out.
      fields: [
        { label: 'From', value: inbox.email },
        { label: 'To', value: to },
        { label: 'Subject', value: `Re: ${m.subject ?? '(no subject)'}` },
        { label: 'Message', value: a.body },
      ],
      recipients: [to],
      target: to,
    };
  },
  async revalidate(p, ctx) {
    const b = p.binding as { inboxId: string; messageId: string; to: string } | undefined;
    if (!b) return 'The message to reply to is missing.';
    const m = await ctx.gw
      .json<AgentMailMessage>(
        'agentmail',
        `/v0/inboxes/${encodeURIComponent(b.inboxId)}/messages/${encodeURIComponent(b.messageId)}`,
      )
      .catch(() => null);
    if (!m) return 'The visitor message is gone.';
    return replyTarget(m) === b.to ? null : 'The reply would now reach someone else.';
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
