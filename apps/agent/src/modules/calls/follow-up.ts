import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MS } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { and, eq, or } from 'drizzle-orm';
import { gate } from '../../approvals/gate.ts';
import { gateDeps } from '../../approvals/gate-deps.ts';
import { actionKind } from '../../approvals/kinds.ts';
import { propose } from '../../approvals/store.ts';
import type { Config } from '../../config.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { gateway } from '../../core/gateway.ts';
import { sendPush } from '../../core/push.ts';
import { getSetting } from '../../core/settings.ts';
import { onDrain } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import { approvals, calls, cases } from '../../db/schema.ts';
import { conversationAudio, getConversation } from '../../integrations/elevenlabs.ts';
import { appAccess, rememberResume } from '../apps/access.ts';
import { reportJob } from '../notes/notes.ts';
import { type Agreement, resolveAgreement } from './agreement.ts';

/**
 * What follows a call once it has ended: the note in the thread that says what was agreed, the
 * cards that act on it (a calendar event for a booked time, the agreement in writing for a
 * refund, a draft to the person who gave an email), and the recording kept on this agent.
 *
 * Durable and once: the call's end sets `followUp = pending` in the same transaction, and this
 * runs from the drain until it's done. Cards are keyed by the call (run `call:<id>`), the note by
 * `call-<id>-report`, and only the step that marks it done sends the push, so a restart anywhere
 * in between never doubles anything. The recording is fetched on its own, so a late recording
 * never holds up the report.
 */

type Call = typeof calls.$inferSelect;

const RECORDING_GIVE_UP_MS = 2 * MS.hour;
/** When this agent first failed to get each recording (a backfilled old call gets the same 2 hours). */
const firstMiss = new Map<string, number>();

/** Smaller than this is not a call recording (an error page, an empty file). */
const MIN_AUDIO_BYTES = 1_000;

export const recordingFile = (config: Pick<Config, 'DATA_DIR'>, id: string) =>
  join(config.DATA_DIR, 'calls', id, 'audio.mp3');

/** Removes what this agent keeps of a call's recording (the call's own folder). */
export function deleteRecording(config: Pick<Config, 'DATA_DIR'>, id: string): void {
  rmSync(join(config.DATA_DIR, 'calls', id), { recursive: true, force: true });
}

function row(db: Db, id: string): Call | undefined {
  return db.select().from(calls).where(eq(calls.id, id)).get();
}

function update(db: Db, id: string, set: Partial<typeof calls.$inferInsert>): Call | undefined {
  const r = db
    .update(calls)
    .set({ ...set, updatedAt: clock.now() })
    .where(eq(calls.id, id))
    .returning()
    .get();
  if (r) appendEvent(db, GLOBAL_STREAM, 'call', r);
  return r;
}

/** "Thu 3 Dec, 3:00 pm" on the owner's clock. */
export function whenWords(iso: string, tz: string): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(d);
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    minute: '2-digit',
  })
    .format(d)
    .replace(' AM', ' am')
    .replace(' PM', ' pm');
  return `${day.replace(',', '')}, ${time}`;
}

const TIME_WORDS: Record<string, (b: string) => string> = {
  appointment_booked: (b) => `Booked with ${b}`,
  delivery_scheduled: (b) => `Delivery from ${b}`,
  callback_promised: (b) => `${b} will call you back`,
};
const EVENT_TITLE: Record<string, (b: string) => string> = {
  appointment_booked: (b) => `Appointment: ${b}`,
  delivery_scheduled: (b) => `Delivery: ${b}`,
  callback_promised: (b) => `${b} calls back`,
};

async function card(
  db: Db,
  config: Config,
  gw: GatewayClient,
  c: Call,
  key: string,
  kind: 'calendar.create' | 'email.reply' | 'email.draft',
  args: Record<string, unknown>,
  basis: string,
): Promise<string | null> {
  // Made before a restart: that card, as it is (its binding may differ from now).
  const made = db
    .select({ id: approvals.id })
    .from(approvals)
    .where(and(eq(approvals.runId, `call:${c.id}`), eq(approvals.toolCallId, key)))
    .get();
  if (made) return made.id;
  const spec = actionKind(kind);
  // A field the card can't take (a 400-character place) must not stop the report: no card.
  if (!spec.schema.safeParse(args).success) return null;
  const resolved = (await spec.resolve?.(args as never, { gw, config, db })) ?? null;
  if (spec.resolve && !resolved) return null;
  const verdict = await gate(
    {
      spec,
      args,
      conversationId: c.conversationId,
      ownerText: null,
      // What came back from a call is the other side's words: every card from it asks.
      untrustedSeen: true,
      resolved,
    },
    gateDeps(db, gw, config),
  );
  const r = propose(db, config, {
    runId: `call:${c.id}`,
    toolCallId: key,
    conversationId: c.conversationId,
    jobId: c.id,
    kind,
    args,
    basis,
    ownerMessageAt: 0,
    gate: verdict,
    resolved,
  });
  return r.status === 'pending_approval' || r.status === 'auto_approved' ? r.approval.id : null;
}

interface Plan {
  text: string;
  tone: 'good' | 'bad' | 'needs' | 'info';
  cards: string[];
}

async function plan(
  db: Db,
  config: Config,
  gw: GatewayClient,
  c: Call,
  a: Agreement,
): Promise<Plan> {
  const tz = config.OWNER_TIMEZONE;
  const f = a.facts;
  const ref = f.reference ? ` · Ref ${f.reference}` : '';
  const said = f.outcome ?? c.summary ?? '';
  switch (a.kind) {
    case 'time': {
      const when = whenWords(a.start, tz);
      const lead = (TIME_WORDS[f.result ?? ''] ?? ((b: string) => `Agreed with ${b}`))(c.business);
      if (appAccess(db, gw, config, 'googlecalendar').state !== 'ok') {
        // No calendar to add it to: say so, and add it once Calendar is connected.
        if (c.conversationId)
          rememberResume(db, {
            slug: 'googlecalendar',
            conversationId: c.conversationId,
            what: `Add "${(EVENT_TITLE[f.result ?? ''] ?? ((b: string) => b))(c.business)}" on ${when} to the calendar (agreed on the call with ${c.business})`,
          });
        return {
          text: `${lead}: ${when}${ref}. Connect Google Calendar and I'll add it.`,
          tone: 'good',
          cards: [],
        };
      }
      const description = [
        f.ownerAction ? `You need to: ${f.ownerAction}` : null,
        f.reference ? `Reference: ${f.reference}` : null,
        f.contactName ? `Spoke to: ${f.contactName}` : null,
        `Agreed on a call Rusuban made for you (${c.toNumber}).`,
      ]
        .filter(Boolean)
        .join('\n');
      const id = await card(
        db,
        config,
        gw,
        c,
        'calendar',
        'calendar.create',
        {
          title: (EVENT_TITLE[f.result ?? ''] ?? ((b: string) => b))(c.business),
          start: a.start,
          end: a.end,
          description,
          ...(f.location ? { location: f.location.slice(0, 300) } : {}),
        },
        `From your call with ${c.business}`,
      );
      return {
        text: `${lead}: ${when}${ref}.${id ? ' Add it to your calendar?' : ''}`,
        tone: 'good',
        cards: id ? [id] : [],
      };
    }
    case 'unclear_time':
      return {
        text: `${c.business} agreed a time${f.saidAs ? ` ("${f.saidAs}")` : ''}, but I couldn't pin down exactly when. What time should I put in your calendar?`,
        tone: 'needs',
        cards: [],
      };
    case 'refund': {
      const what = [
        f.refundAmount ? `a refund of ${f.refundAmount}` : 'a refund',
        f.refundTimeline ? f.refundTimeline : null,
      ]
        .filter(Boolean)
        .join(', ');
      const kase = c.caseId ? db.select().from(cases).where(eq(cases.id, c.caseId)).get() : null;
      let id: string | null = null;
      if (kase?.threadId) {
        const owner = getSetting<string>(db, 'owner.name')?.trim().split(/\s+/)[0];
        const body = [
          'Hello,',
          '',
          `Thank you for speaking with us today. To confirm what we agreed on the phone: ${what}.${f.reference ? ` Reference: ${f.reference}.` : ''}`,
          '',
          'Please reply to confirm.',
          '',
          owner ? `Kind regards,\n${owner}` : 'Kind regards',
        ].join('\n');
        id = await card(
          db,
          config,
          gw,
          c,
          'confirm',
          'email.reply',
          { threadId: kase.threadId, body },
          `Puts in writing what ${c.business} agreed on your call`,
        );
      }
      return {
        text: `${c.business} agreed ${what}${ref}.${id ? ' I drafted a reply that puts it in writing.' : ''}`,
        tone: 'good',
        cards: id ? [id] : [],
      };
    }
    case 'contact': {
      const id = await card(
        db,
        config,
        gw,
        c,
        'draft',
        'email.draft',
        {
          to: [f.contactEmail],
          subject: `Following up on our call`,
          body: `Hello${f.contactName ? ` ${f.contactName}` : ''},\n\nFollowing up on our call today${f.reference ? ` (reference ${f.reference})` : ''}.\n\n`,
        },
        `${c.business} gave this address on your call`,
      );
      return {
        text: `Call with ${c.business} done. ${said}${id ? ` They gave ${f.contactEmail}: I started a draft to them.` : ''}`.trim(),
        tone: 'good',
        cards: id ? [id] : [],
      };
    }
    case 'no_answer':
      return {
        text: `No answer from ${c.business}${said ? `: ${said}` : ''}. You can call again from the call's page.`,
        tone: 'bad',
        cards: [],
      };
    case 'refused':
      return { text: `${c.business} said no. ${said}`.trim(), tone: 'bad', cards: [] };
    default:
      return { text: `Call with ${c.business} done. ${said}`.trim(), tone: 'good', cards: [] };
  }
}

/** The note and cards for one ended call, once. */
export async function followUpCall(
  db: Db,
  config: Config,
  gw: GatewayClient,
  id: string,
): Promise<void> {
  const c = row(db, id);
  if (c?.followUp !== 'pending') return;
  let p: Plan;
  let agreed: Agreement | null = null;
  if (c.status === 'done') {
    agreed = resolveAgreement(c.outcome ?? {}, {
      callAt: c.startedAt ?? c.createdAt,
      tz: config.OWNER_TIMEZONE,
    });
    const a = agreed;
    // A card that can't be made still leaves the report: the note says what was agreed.
    p = await plan(db, config, gw, c, a).catch(() => ({
      text: `Call with ${c.business} done. ${a.facts.outcome ?? c.summary ?? ''}`.trim(),
      tone: 'good' as const,
      cards: [],
    }));
  } else
    p = {
      text: `Call with ${c.business} didn't go through. ${c.error ?? ''}`.trim(),
      tone: 'bad',
      cards: [],
    };
  reportJob(db, {
    kind: 'call',
    source: 'phone',
    title: c.business,
    text: p.text,
    href: `/call/${c.id}`,
    tone: p.tone,
    conversationId: c.conversationId,
    approvals: p.cards,
    key: `call-${c.id}-report`,
  });
  // Claimed once: only this step marks it done, and only the claim pushes.
  const claimed = db
    .update(calls)
    .set({
      followUp: 'done',
      followUps: p.cards,
      agreed: agreed ? { ...agreed } : null,
      updatedAt: clock.now(),
    })
    .where(and(eq(calls.id, c.id), eq(calls.followUp, 'pending')))
    .returning()
    .get();
  if (!claimed) return;
  appendEvent(db, GLOBAL_STREAM, 'call', claimed);
  if (config.PUBLIC_URL)
    await sendPush(
      db,
      {
        title: c.status === 'done' ? `Call with ${c.business}` : 'Call failed',
        body: p.text.slice(0, 160),
        url: `/call/${c.id}`,
      },
      { publicUrl: config.PUBLIC_URL },
    ).catch(() => undefined);
}

/** Keeps the call's recording on this agent (it plays and seeks on the call's page). */
export async function saveRecording(
  db: Db,
  config: Config,
  gw: GatewayClient,
  id: string,
): Promise<void> {
  const c = row(db, id);
  if (c?.recording !== 'pending' || !c.elevenConversationId) return;
  const file = recordingFile(config, c.id);
  if (existsSync(file) && statSync(file).size > MIN_AUDIO_BYTES) {
    update(db, c.id, { recording: 'saved', recordingBytes: statSync(file).size });
    return;
  }
  const conv = await getConversation(gw, c.elevenConversationId).catch(() => null);
  if (conv?.has_audio === false) {
    update(db, c.id, { recording: 'none' });
    return;
  }
  const audio = conv ? await conversationAudio(gw, c.elevenConversationId).catch(() => null) : null;
  if (!audio || audio.length <= MIN_AUDIO_BYTES) {
    // ElevenLabs can take a while after the call; give up quietly two hours after the first miss.
    const first = firstMiss.get(c.id) ?? clock.now();
    firstMiss.set(c.id, first);
    if (clock.now() - first > RECORDING_GIVE_UP_MS) {
      firstMiss.delete(c.id);
      update(db, c.id, { recording: 'none' });
    }
    return;
  }
  // Deleted (or erased) while the audio was on its way: nothing is written back.
  if (!db.select({ id: calls.id }).from(calls).where(eq(calls.id, c.id)).get()) return;
  // Written whole or not at all: a crash or a full disk never leaves half a recording as "saved".
  mkdirSync(join(config.DATA_DIR, 'calls', c.id), { recursive: true });
  const part = `${file}.part`;
  writeFileSync(part, audio);
  renameSync(part, file);
  firstMiss.delete(c.id);
  update(db, c.id, { recording: 'saved', recordingBytes: audio.length });
}

/** Runs whatever follow-up a call still owes: on every drain, and right after a call ends. */
export async function followUpCalls(
  db: Db,
  config: Config,
  log: (m: string) => void,
  only?: string,
): Promise<number> {
  const owed = db
    .select({ id: calls.id })
    .from(calls)
    .where(
      only ? eq(calls.id, only) : or(eq(calls.followUp, 'pending'), eq(calls.recording, 'pending')),
    )
    .limit(10)
    .all();
  if (!owed.length) return 0;
  const gw = await gateway(db, log);
  if (!gw) return 0;
  for (const { id } of owed) {
    await followUpCall(db, config, gw, id).catch((err) =>
      log(`[call] follow-up ${id}: ${String(err)}`),
    );
    await saveRecording(db, config, gw, id).catch((err) =>
      log(`[call] recording ${id}: ${String(err)}`),
    );
  }
  return owed.length;
}

onDrain('calls.follow-up', ({ db, config, log }) => followUpCalls(db, config, log));
