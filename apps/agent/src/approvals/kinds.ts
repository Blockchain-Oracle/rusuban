import { APPROVAL } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from '../config.ts';
import type { Db } from '../db/client.ts';
import { calls } from '../db/schema.ts';
import { composioExecute } from '../integrations/composio.ts';
import {
  agentIsIntact,
  callerAgent,
  cleanVariable,
  FIRST_MESSAGE,
  outboundNumber,
  outsideCallingHours,
  placeCall,
} from '../integrations/elevenlabs.ts';
import { browsers } from '../modules/errands/browser.ts';
import { appPublishKind, appShareKind, codePrKind } from './kinds-code.ts';
import { jobDeleteKind } from './kinds-jobs.ts';
import { linkedActionKind } from './kinds-linked.ts';
import { agentmailReplyKind } from './kinds-visitor.ts';
import { resolveEvent, resolveThread } from './targets.ts';

/**
 * Every outward action Rusuban can propose. A kind defines its arguments, whether
 * it sits on the always-ask floor, the exact payload it sends, what the approval card shows,
 * which fields make two requests "the same", its undo window, and how it is carried out and
 * taken back. The executor runs these; the model never can.
 */

import { NotRunError } from './not-run.ts';

export { NotRunError };

export interface ExecContext {
  gw: GatewayClient;
  config: Config;
  /** The executor passes the database for kinds whose payload points at stored rows (code.pr). */
  db?: Db;
}

export interface Executed {
  /** Provider ids worth keeping (message id, event id, draft id). */
  result: Record<string, unknown>;
  externalRef?: string;
  /** What Undo needs after the send (absent = can't be undone once sent). */
  undo?: Record<string, unknown>;
}

export interface CardField {
  label: string;
  value: string;
}

export interface ActionKind<A extends Record<string, unknown> = Record<string, unknown>> {
  kind: string;
  /** Verb phrase for cards and activity: "Send an email". */
  title: string;
  /** A title that depends on the arguments ("Create a page in Notion"); `title` otherwise. */
  titleOf?: (a: A) => string;
  schema: z.ZodType<A>;
  /** Floor reason when this action must always ask (money, calls, deletes, new recipients…). */
  floor?: (a: A) => string | null;
  /** What rules match against: recipients, event id, channel. */
  target: (a: A) => string;
  /** Email addresses this action sends to (new ones keep it on the floor). */
  recipients?: (a: A) => string[];
  /** The payload exactly as it will be sent. */
  render: (a: A, config: Config) => Record<string, unknown>;
  fields: (a: A) => CardField[];
  /** Fields left out when deciding whether two requests are "the same" one. */
  volatile: readonly string[];
  /** Carries free text a prompt injection could have written. */
  freeText: boolean;
  undoWindowMs: number;
  /** Shown up front when nothing can take it back once it ran. */
  irreversible?: string;
  execute: (payload: Record<string, unknown>, ctx: ExecContext) => Promise<Executed>;
  compensate?: (
    undo: Record<string, unknown>,
    ctx: ExecContext,
  ) => Promise<Record<string, unknown>>;
  /**
   * Looks the target up on the server before the card exists: the card shows what was found
   * (never the model's own description) and the send is bound to it.
   */
  resolve?: (a: A, ctx: ExecContext) => Promise<Resolved | null>;
  /** Right before sending: a reason here means the target changed, so it is not run. */
  revalidate?: (payload: Record<string, unknown>, ctx: ExecContext) => Promise<string | null>;
}

export interface Resolved {
  /** Stored in the payload (so it is hashed) and checked again before sending. */
  binding: Record<string, unknown>;
  fields: CardField[];
  /** Who it really goes to, for rules and the recipient checks. */
  recipients?: string[];
  target?: string;
}

const email = z.email().max(254);
const emails = z.array(email).min(1).max(20);
const isoDateTime = z.iso.datetime({ offset: true });

const list = (xs?: string[]) => (xs?.length ? xs.join(', ') : '');

// ── Gmail ──────────────────────────────────────────────────────────────────

const sendEmail: ActionKind<{ to: string[]; cc?: string[]; subject: string; body: string }> = {
  kind: 'email.send',
  title: 'Send an email',
  schema: z.object({
    to: emails,
    cc: z.array(email).max(20).optional(),
    subject: z.string().trim().min(1).max(300),
    body: z.string().trim().min(1).max(20_000),
  }),
  target: (a) => [...a.to, ...(a.cc ?? [])].join(','),
  recipients: (a) => [...a.to, ...(a.cc ?? [])],
  render: (a) => ({ to: a.to, cc: a.cc ?? [], subject: a.subject, body: a.body }),
  fields: (a) => [
    { label: 'To', value: list(a.to) },
    ...(a.cc?.length ? [{ label: 'Cc', value: list(a.cc) }] : []),
    { label: 'Subject', value: a.subject },
    { label: 'Message', value: a.body },
  ],
  volatile: [],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.email,
  irreversible: 'Once sent, an email cannot be unsent.',
  async execute(p, ctx) {
    const [first, ...rest] = p.to as string[];
    const data = await composioExecute<{ id?: string; threadId?: string }>(ctx.gw, ctx.config, {
      slug: 'GMAIL_SEND_EMAIL',
      toolkit: 'gmail',
      retries: 0,
      args: {
        recipient_email: first,
        extra_recipients: rest,
        cc: p.cc,
        subject: p.subject,
        body: p.body,
      },
    });
    return { result: { messageId: data?.id, threadId: data?.threadId }, externalRef: data?.id };
  },
};

const replyEmail: ActionKind<{ threadId: string; body: string }> = {
  kind: 'email.reply',
  title: 'Reply in a thread',
  schema: z.object({
    threadId: z.string().min(1).max(100),
    body: z.string().trim().min(1).max(20_000),
  }),
  target: (a) => `thread:${a.threadId}`,
  render: (a) => ({ threadId: a.threadId, body: a.body }),
  fields: (a) => [{ label: 'Message', value: a.body }],
  volatile: [],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.email,
  irreversible: 'Once sent, a reply cannot be unsent.',
  // The recipient and subject come from Gmail itself, never from the model.
  async resolve(a, ctx) {
    const t = await resolveThread(ctx, a.threadId);
    if (!t) return null;
    return {
      binding: { ...t },
      fields: [
        { label: 'To', value: t.to },
        { label: 'Thread', value: t.subject },
        { label: 'Message', value: a.body },
      ],
      recipients: [t.to],
      target: t.to,
    };
  },
  async revalidate(p, ctx) {
    const bound = p.binding as { threadId: string; lastMessageId: string; to: string };
    const now = await resolveThread(ctx, bound.threadId);
    if (!now) return 'the thread is gone';
    if (now.lastMessageId !== bound.lastMessageId) return 'a newer message arrived in the thread';
    if (now.to !== bound.to) return 'the person this reply goes to changed';
    return null;
  },
  async execute(p, ctx) {
    const bound = p.binding as { threadId: string; to: string };
    const data = await composioExecute<{ id?: string; threadId?: string }>(ctx.gw, ctx.config, {
      slug: 'GMAIL_REPLY_TO_THREAD',
      toolkit: 'gmail',
      retries: 0,
      args: { thread_id: bound.threadId, message_body: p.body, recipient_email: bound.to },
    });
    return { result: { messageId: data?.id, threadId: bound.threadId }, externalRef: data?.id };
  },
};

const draftEmail: ActionKind<{ to: string[]; subject: string; body: string; threadId?: string }> = {
  kind: 'email.draft',
  title: 'Save a draft in Gmail',
  schema: z.object({
    to: emails,
    subject: z.string().trim().min(1).max(300),
    body: z.string().trim().min(1).max(20_000),
    threadId: z.string().max(100).optional(),
  }),
  target: (a) => a.to.join(','),
  render: (a) => ({ to: a.to, subject: a.subject, body: a.body, threadId: a.threadId ?? null }),
  fields: (a) => [
    { label: 'To', value: list(a.to) },
    { label: 'Subject', value: a.subject },
    { label: 'Message', value: a.body },
  ],
  volatile: [],
  freeText: false, // a draft goes nowhere until the owner sends it from Gmail
  undoWindowMs: APPROVAL.undoWindowMs.default,
  async execute(p, ctx) {
    const [first, ...rest] = p.to as string[];
    const data = await composioExecute<{ id?: string }>(ctx.gw, ctx.config, {
      slug: 'GMAIL_CREATE_EMAIL_DRAFT',
      toolkit: 'gmail',
      retries: 0,
      args: {
        recipient_email: first,
        extra_recipients: rest,
        subject: p.subject,
        body: p.body,
        ...(p.threadId ? { thread_id: p.threadId } : {}),
      },
    });
    return {
      result: { draftId: data?.id },
      externalRef: data?.id,
      undo: data?.id ? { draftId: data.id } : undefined,
    };
  },
  async compensate(u, ctx) {
    await composioExecute(ctx.gw, ctx.config, {
      slug: 'GMAIL_DELETE_DRAFT',
      toolkit: 'gmail',
      retries: 0,
      args: { draft_id: u.draftId },
    });
    return { deletedDraft: u.draftId };
  },
};

// ── Google Calendar ─────────────────────────────────────────────────────────

/** The calendar account a card was bound to when it was made, for the call that adds it. */
function boundCalendar(p: Record<string, unknown>): { account?: string } {
  const a = (p.binding as { calendarAccount?: string | null } | undefined)?.calendarAccount;
  return a ? { account: a } : {};
}

const createEvent: ActionKind<{
  title: string;
  start: string;
  end: string;
  attendees?: string[];
  description?: string;
  location?: string;
}> = {
  kind: 'calendar.create',
  title: 'Add a calendar event',
  schema: z.object({
    title: z.string().trim().min(1).max(200),
    start: isoDateTime,
    end: isoDateTime,
    attendees: z.array(email).max(50).optional(),
    description: z.string().max(5_000).optional(),
    location: z.string().max(300).optional(),
  }),
  target: (a) => (a.attendees?.length ? a.attendees.join(',') : 'self'),
  // Invitations email everyone on the list, so attendees count as recipients.
  recipients: (a) => a.attendees ?? [],
  render: (a, config) => ({
    title: a.title,
    start: a.start,
    end: a.end,
    timezone: config.OWNER_TIMEZONE,
    attendees: a.attendees ?? [],
    description: a.description ?? null,
    location: a.location ?? null,
  }),
  fields: (a) => [
    { label: 'Event', value: a.title },
    { label: 'When', value: `${a.start} → ${a.end}` },
    ...(a.attendees?.length ? [{ label: 'Invites', value: list(a.attendees) }] : []),
    ...(a.location ? [{ label: 'Where', value: a.location }] : []),
    // Invitees receive the description, so the card shows it in full.
    ...(a.description ? [{ label: 'Description', value: a.description }] : []),
  ],
  volatile: [],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  // The calendar account is fixed when the card is made and checked again right before it's
  // added: a Google account switched in between never gets the event.
  async resolve(a, ctx) {
    return {
      binding: { calendarAccount: ctx.config.COMPOSIO_ACCOUNTS.googlecalendar ?? null },
      fields: createEvent.fields(a),
    };
  },
  async revalidate(p, ctx) {
    const binding = p.binding as { calendarAccount?: string | null } | undefined;
    const now = ctx.config.COMPOSIO_ACCOUNTS.googlecalendar ?? null;
    // A card made before the account was checked (no binding): asked again, never guessed.
    if (!binding) return 'it was made before Rusuban checked which calendar it goes to; ask again';
    if (binding.calendarAccount && binding.calendarAccount !== now)
      return 'the Google Calendar account changed since the card';
    return null;
  },
  async execute(p, ctx) {
    const data = await composioExecute<{ id?: string; htmlLink?: string }>(ctx.gw, ctx.config, {
      slug: 'GOOGLECALENDAR_CREATE_EVENT',
      toolkit: 'googlecalendar',
      retries: 0,
      // The account the owner reviewed, never whichever is connected now.
      ...boundCalendar(p),
      args: {
        calendar_id: 'primary',
        summary: p.title,
        start_datetime: p.start,
        end_datetime: p.end,
        timezone: p.timezone,
        attendees: p.attendees,
        description: p.description ?? undefined,
        location: p.location ?? undefined,
        send_updates: (p.attendees as string[]).length ? 'all' : 'none',
      },
    });
    return {
      result: { eventId: data?.id, link: data?.htmlLink },
      externalRef: data?.id,
      undo: data?.id ? { eventId: data.id, ...boundCalendar(p) } : undefined,
    };
  },
  async compensate(u, ctx) {
    await composioExecute(ctx.gw, ctx.config, {
      slug: 'GOOGLECALENDAR_DELETE_EVENT',
      toolkit: 'googlecalendar',
      retries: 0,
      ...(typeof u.account === 'string' ? { account: u.account } : {}),
      args: { calendar_id: 'primary', event_id: u.eventId, send_updates: 'all' },
    });
    return { deletedEvent: u.eventId };
  },
};

/** Event kinds bind to the event Google has, by id + etag (title and times come from Google). */
async function resolveEventCard(
  eventId: string,
  ctx: ExecContext,
  extra: CardField[] = [],
): Promise<Resolved | null> {
  const e = await resolveEvent(ctx, eventId);
  if (!e) return null;
  return {
    binding: { ...e },
    fields: [
      { label: 'Event', value: e.summary },
      { label: 'When', value: `${e.start} → ${e.end}` },
      ...extra,
    ],
  };
}

async function eventUnchanged(
  p: Record<string, unknown>,
  ctx: ExecContext,
): Promise<string | null> {
  const bound = p.binding as { eventId: string; etag: string };
  const now = await resolveEvent(ctx, bound.eventId);
  if (!now) return 'the event is gone';
  if (now.etag !== bound.etag) return 'the event changed since you approved';
  return null;
}

const moveEvent: ActionKind<{ eventId: string; start: string; end: string }> = {
  kind: 'calendar.move',
  title: 'Move a calendar event',
  schema: z.object({ eventId: z.string().min(1).max(200), start: isoDateTime, end: isoDateTime }),
  target: (a) => `event:${a.eventId}`,
  render: (a, config) => ({
    eventId: a.eventId,
    start: a.start,
    end: a.end,
    timezone: config.OWNER_TIMEZONE,
  }),
  fields: (a) => [{ label: 'Moves to', value: `${a.start} → ${a.end}` }],
  volatile: [],
  freeText: false,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  resolve: (a, ctx) =>
    resolveEventCard(a.eventId, ctx, [{ label: 'Moves to', value: `${a.start} → ${a.end}` }]),
  revalidate: eventUnchanged,
  async execute(p, ctx) {
    const bound = p.binding as { start: string; end: string };
    await composioExecute(ctx.gw, ctx.config, {
      slug: 'GOOGLECALENDAR_PATCH_EVENT',
      toolkit: 'googlecalendar',
      retries: 0,
      args: {
        calendar_id: 'primary',
        event_id: p.eventId,
        start_time: p.start,
        end_time: p.end,
        timezone: p.timezone,
        send_updates: 'all',
      },
    });
    return {
      result: { eventId: p.eventId },
      externalRef: String(p.eventId),
      // Undo puts it back where Google had it.
      undo: { eventId: p.eventId, start: bound.start, end: bound.end, timezone: p.timezone },
    };
  },
  async compensate(u, ctx) {
    await composioExecute(ctx.gw, ctx.config, {
      slug: 'GOOGLECALENDAR_PATCH_EVENT',
      toolkit: 'googlecalendar',
      retries: 0,
      args: {
        calendar_id: 'primary',
        event_id: u.eventId,
        start_time: u.start,
        end_time: u.end,
        timezone: u.timezone,
        send_updates: 'all',
      },
    });
    return { movedBack: u.eventId };
  },
};

const declineEvent: ActionKind<{ eventId: string }> = {
  kind: 'calendar.decline',
  title: 'Decline an invitation',
  schema: z.object({ eventId: z.string().min(1).max(200) }),
  target: (a) => `event:${a.eventId}`,
  render: (a) => ({ eventId: a.eventId }),
  fields: (a) => [{ label: 'Event id', value: a.eventId }],
  volatile: [],
  freeText: false,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  resolve: (a, ctx) => resolveEventCard(a.eventId, ctx),
  revalidate: eventUnchanged,
  async execute(p, ctx) {
    await composioExecute(ctx.gw, ctx.config, {
      slug: 'GOOGLECALENDAR_PATCH_EVENT',
      toolkit: 'googlecalendar',
      retries: 0,
      args: { calendar_id: 'primary', event_id: p.eventId, rsvp_response: 'declined' },
    });
    return {
      result: { eventId: p.eventId },
      externalRef: String(p.eventId),
      undo: { eventId: p.eventId },
    };
  },
  async compensate(u, ctx) {
    await composioExecute(ctx.gw, ctx.config, {
      slug: 'GOOGLECALENDAR_PATCH_EVENT',
      toolkit: 'googlecalendar',
      retries: 0,
      args: { calendar_id: 'primary', event_id: u.eventId, rsvp_response: 'accepted' },
    });
    return { reaccepted: u.eventId };
  },
};

const deleteEvent: ActionKind<{ eventId: string }> = {
  kind: 'calendar.delete',
  title: 'Delete a calendar event',
  schema: z.object({ eventId: z.string().min(1).max(200) }),
  floor: () => 'Deletes always ask.',
  target: (a) => `event:${a.eventId}`,
  render: (a) => ({ eventId: a.eventId }),
  fields: (a) => [{ label: 'Event id', value: a.eventId }],
  volatile: [],
  freeText: false,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  irreversible: 'A deleted event cannot be restored exactly.',
  resolve: (a, ctx) => resolveEventCard(a.eventId, ctx),
  revalidate: eventUnchanged,
  async execute(p, ctx) {
    await composioExecute(ctx.gw, ctx.config, {
      slug: 'GOOGLECALENDAR_DELETE_EVENT',
      toolkit: 'googlecalendar',
      retries: 0,
      args: { calendar_id: 'primary', event_id: p.eventId, send_updates: 'all' },
    });
    return { result: { eventId: p.eventId }, externalRef: String(p.eventId) };
  },
};

// ── Phone calls (ElevenLabs on the owner's Twilio number, S06) ──────────────

const e164 = z
  .string()
  .regex(/^\+[1-9]\d{6,14}$/, 'a phone number in international form, like +2348012345678');

type CallArgs = {
  to: string;
  business: string;
  topic: string;
  goal: string;
  mayAgree: string;
  ownerName: string;
  callId: string;
};

const placeCallKind: ActionKind<CallArgs> = {
  kind: 'call.place',
  title: 'Call a business for you',
  schema: z.object({
    to: e164,
    business: z.string().trim().min(1).max(120),
    topic: z.string().trim().min(3).max(160),
    goal: z.string().trim().min(3).max(600),
    mayAgree: z.string().trim().min(3).max(400),
    ownerName: z.string().trim().min(1).max(80),
    callId: z.string().min(1).max(100),
  }),
  floor: () => 'Phone calls always ask.',
  target: (a) => `tel:${a.to}`,
  render: (a) => ({
    to: a.to,
    business: a.business,
    topic: a.topic,
    goal: a.goal,
    mayAgree: a.mayAgree,
    ownerName: a.ownerName,
    callId: a.callId,
  }),
  fields: (a) => [
    { label: 'Calls', value: `${a.business} · ${a.to}` },
    {
      label: 'Opens with',
      value: FIRST_MESSAGE.replace('{{owner_name}}', a.ownerName).replace('{{topic}}', a.topic),
    },
    { label: 'Goal', value: a.goal },
    { label: 'May agree to', value: a.mayAgree },
  ],
  volatile: ['callId'],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  irreversible: "A call can't be undone once it starts ringing.",
  // The caller agent and the owner's outbound number are looked up here and bound to the card.
  async resolve(a, ctx) {
    const number = await outboundNumber(ctx.gw);
    if (!number) return null;
    const agentId = await callerAgent(ctx.gw);
    return {
      binding: { agentId, phoneNumberId: number.phone_number_id, from: number.phone_number },
      fields: [
        { label: 'Calls', value: `${a.business} · ${a.to}` },
        { label: 'From', value: number.phone_number },
        {
          label: 'Opens with',
          value: FIRST_MESSAGE.replace('{{owner_name}}', a.ownerName).replace('{{topic}}', a.topic),
        },
        { label: 'Goal', value: a.goal },
        { label: 'May agree to', value: a.mayAgree },
      ],
      target: `tel:${a.to}`,
    };
  },
  // Right before dialing: same number, the agent still says what the card says, and it is not
  // the middle of the night where the phone rings (the card may have waited for hours).
  async revalidate(p, ctx) {
    // Deleted while the card waited: nothing rings for a call that no longer exists.
    if (
      ctx.db &&
      !ctx.db
        .select({ id: calls.id })
        .from(calls)
        .where(eq(calls.id, String(p.callId)))
        .get()
    )
      return 'the call was deleted';
    const bound = p.binding as { phoneNumberId: string; agentId: string } | undefined;
    const number = await outboundNumber(ctx.gw);
    if (!bound || number?.phone_number_id !== bound.phoneNumberId)
      return 'the number it calls from changed';
    if (!(await agentIsIntact(ctx.gw, bound.agentId)))
      return 'the caller agent was changed outside Rusuban';
    return outsideCallingHours(String(p.to), Date.now(), ctx.config.OWNER_TIMEZONE);
  },
  async execute(p, ctx) {
    const bound = p.binding as { agentId: string; phoneNumberId: string };
    const res = await placeCall(ctx.gw, {
      agentId: bound.agentId,
      phoneNumberId: bound.phoneNumberId,
      to: String(p.to),
      variables: {
        owner_name: cleanVariable(String(p.ownerName), 80),
        business: cleanVariable(String(p.business), 80),
        topic: cleanVariable(String(p.topic), 120),
        goal: cleanVariable(String(p.goal), 400),
        may_agree: cleanVariable(String(p.mayAgree), 300),
        call_id: String(p.callId),
        call_date: callDate(ctx.config.OWNER_TIMEZONE),
      },
    });
    // ElevenLabs answered and said no: nothing rang.
    if (res.success === false)
      throw new NotRunError(callError(res.message ?? 'The call did not start.'));
    // "Placed" without an id to follow: it may be ringing; never call it done.
    if (res.success !== true || !res.conversation_id)
      throw new Error('The call service gave no id to follow this call; it may have started.');
    return {
      result: { conversationId: res.conversation_id, callSid: res.callSid, callId: p.callId },
      externalRef: res.conversation_id,
    };
  },
};

/** "Saturday 28 November 2026, Africa/Lagos time": today, so the caller can date "Thursday". */
function callDate(tz: string, now = new Date()): string {
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
  return `${day.replace(',', '')}, ${tz} time`;
}

// ── Web errands (Browserbase) ────────────────────────────────────────────

const host = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'a site name like shop.example.com');

/** What an errand may do inside its plan; anything that buys, pays, sends or deletes asks again. */
export const ERRAND_ACTIONS = {
  browse: 'Open pages and read them',
  search: 'Search and filter on the sites',
  fill_forms: 'Fill in forms (never card numbers or passwords)',
  add_to_cart: 'Add items to a cart',
} as const;

type ErrandArgs = {
  goal: string;
  startUrl: string;
  domains: string[];
  allowed: (keyof typeof ERRAND_ACTIONS)[];
  budget: string | null;
  shopping: boolean;
  errandId: string;
  checkFirst?: string;
};

const errandPlanKind: ActionKind<ErrandArgs> = {
  kind: 'errand.plan',
  title: 'Run a web errand for you',
  schema: z.object({
    goal: z.string().trim().min(3).max(500),
    startUrl: z.url().max(2_000),
    domains: z.array(host).min(1).max(8),
    allowed: z
      .array(z.enum(Object.keys(ERRAND_ACTIONS) as [keyof typeof ERRAND_ACTIONS]))
      .min(1)
      .max(4),
    budget: z.string().trim().max(40).nullable(),
    shopping: z.boolean(),
    errandId: z.string().min(1).max(100),
    /** A retry after a press that sent or paid: check the site before it runs again. */
    checkFirst: z.string().max(300).optional(),
  }),
  floor: () => 'A browser errand asks before it starts.',
  target: (a) => a.domains.join(','),
  render: (a) => ({ ...a }),
  fields: (a) => [
    { label: 'Goal', value: a.goal },
    { label: 'Starts at', value: a.startUrl },
    { label: 'Sites', value: a.domains.join(', ') },
    { label: 'May', value: a.allowed.map((k) => ERRAND_ACTIONS[k]).join('; ') },
    {
      label: 'Asks first',
      value: a.shopping
        ? 'Paying: it stops at checkout and you pay yourself'
        : 'Anything that buys, pays, sends, posts, deletes or confirms',
    },
    ...(a.budget ? [{ label: 'Budget', value: a.budget }] : []),
    ...(a.checkFirst ? [{ label: 'Check first', value: a.checkFirst }] : []),
  ],
  volatile: ['errandId'],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  irreversible: 'You can stop it at any time from the errand page.',
  // Approving starts the run; the run itself lives in the errand runner, not here.
  async execute(p) {
    return { result: { errandId: p.errandId } };
  },
};

type ActArgs = {
  errandId: string;
  button: string;
  page: string;
  why: string;
  sends: string | null;
  target: string | null;
};

const browserActKind: ActionKind<ActArgs> = {
  kind: 'browser.act',
  title: 'Press a button on a website for you',
  schema: z.object({
    errandId: z.string().min(1).max(100),
    button: z.string().trim().min(1).max(200),
    page: z.string().max(2_000),
    why: z.string().trim().min(1).max(300),
    /** The form's fields and values as they were when the card was made (secrets masked). */
    sends: z.string().max(2_000).nullable(),
    /** Where the form submits to. */
    target: z.string().max(2_000).nullable(),
  }),
  floor: () => 'Buttons that buy, pay, send, post, delete or confirm always ask.',
  target: (a) => a.page,
  render: (a) => ({ ...a }),
  fields: (a) => [
    { label: 'Button', value: a.button },
    { label: 'On', value: a.page },
    ...(a.sends ? [{ label: 'Sends', value: a.sends }] : []),
    ...(a.target && a.target !== a.page ? [{ label: 'To', value: a.target }] : []),
    { label: 'Why', value: a.why },
  ],
  volatile: [],
  freeText: true,
  undoWindowMs: APPROVAL.undoWindowMs.default,
  irreversible: 'What the site does after this button may not be undoable.',
  // The waiting errand presses the button once this card is approved; with no browser waiting
  // for it (the session ended), nothing can be pressed and the card says so.
  async execute(p) {
    if (!browsers.has(String(p.errandId)))
      throw new NotRunError('The browser for this errand had closed, so nothing was pressed.');
    return { result: { errandId: p.errandId } };
  },
};

/** Twilio's geo-permission refusals, in words the owner can act on. */
export function callError(message: string): string {
  if (/\b(21215|32205|13227)\b|geo.?permission/i.test(message))
    return "This country isn't enabled in your Twilio geo permissions (Twilio Console → Voice → Settings → Geo permissions).";
  return message;
}

/** Kinds are typed per argument shape; the registry holds them by name with the shape erased. */
const erase = <A extends Record<string, unknown>>(k: ActionKind<A>) => k as unknown as ActionKind;

export const ACTION_KINDS = new Map<string, ActionKind>(
  [
    erase(sendEmail),
    erase(replyEmail),
    erase(draftEmail),
    erase(createEvent),
    erase(moveEvent),
    erase(declineEvent),
    erase(deleteEvent),
    erase(placeCallKind),
    erase(errandPlanKind),
    erase(browserActKind),
    erase(codePrKind),
    erase(appPublishKind),
    erase(appShareKind),
    erase(agentmailReplyKind),
    erase(linkedActionKind),
    erase(jobDeleteKind),
  ].map((k) => [k.kind, k]),
);

export function actionKind(kind: string): ActionKind {
  const spec = ACTION_KINDS.get(kind);
  if (!spec) throw new Error(`unknown action kind ${kind}`);
  return spec;
}

/**
 * Whether a card may become a rule ("Allow in this chat", "Always allow"): only action kinds off
 * the always-ask floor. Every copy of a card the app sees (lists and the live stream) carries it.
 */
export function isAllowable(a: { kind: string; action: unknown }): boolean {
  const spec = ACTION_KINDS.get(a.kind);
  if (!spec) return false;
  try {
    return !spec.floor?.(a.action as never);
  } catch {
    return false;
  }
}

export const withAllowable = <T extends { kind: string; action: unknown }>(a: T) => ({
  ...a,
  allowable: isAllowable(a),
});
