import { randomUUID } from 'node:crypto';
import { MS } from '@rusuban/shared';
import { acquireLease, type GatewayClient } from '@rusuban/sprites';
import { gate } from '../../approvals/gate.ts';
import { gateDeps } from '../../approvals/gate-deps.ts';
import { actionKind } from '../../approvals/kinds.ts';
import { onReplaced, onSettled, type Settled } from '../../approvals/settled.ts';
import { type Approval, getApproval, propose } from '../../approvals/store.ts';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { gateway } from '../../core/gateway.ts';
import { sendPush } from '../../core/push.ts';
import { getSetting } from '../../core/settings.ts';
import { onDrain } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import {
  CALL_MAX_SECONDS,
  type Conversation,
  getConversation,
} from '../../integrations/elevenlabs.ts';
import { addCaseEvent } from '../money/cases.ts';
import { type Call, getCall, insertCall, LIVE, liveCalls, updateCall } from './store.ts';

/**
 * Phone calls (PLAN C7, S06). A call starts as a card on the always-ask floor; once approved the
 * executor dials and a watcher, holding a Sprite lease so the agent stays awake, polls the
 * conversation until ElevenLabs has the transcript, summary and outcome. A restart re-arms the
 * watcher for any call still live; a call that never reports back is closed after the cap.
 */

const POLL_MS = 4 * MS.second;
/** Ringing + the 5-minute cap + ElevenLabs' write-up, with room to spare. */
const GIVE_UP_MS = (CALL_MAX_SECONDS + 600) * MS.second;
/** TCPA calling window (8am to 9pm local), shown on the card when the owner's clock is outside it. */
const CALL_HOURS = { from: 8, to: 21 };

export interface CallInput {
  to: string;
  business: string;
  topic: string;
  goal: string;
  mayAgree: string;
  caseId?: string | null;
  conversationId?: string | null;
  runId?: string | null;
  toolCallId?: string | null;
  basis: string | null;
  ownerMessageAt?: number;
  untrustedSeen: boolean;
  ownerText?: string | null;
}

function ownerHour(tz: string): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(
      new Date(clock.now()),
    ),
  );
}

/** Drafts the call card. Nothing dials until the owner approves it. */
export async function draftCall(
  deps: { db: Db; config: Config; gw: GatewayClient },
  input: CallInput,
) {
  const { db, config, gw } = deps;
  const spec = actionKind('call.place');
  const callId = randomUUID();
  const ownerName = getSetting<string>(db, 'owner.name') ?? 'the owner';
  const args = spec.schema.parse({
    to: input.to.replace(/[\s()-]/g, ''),
    business: input.business,
    topic: input.topic,
    goal: input.goal,
    mayAgree: input.mayAgree,
    ownerName,
    callId,
  }) as Record<string, unknown>;
  const resolved = await spec.resolve?.(args, { gw, config });
  if (!resolved) return { status: 'no_number' as const };
  const verdict = await gate(
    {
      spec,
      args,
      conversationId: input.conversationId ?? null,
      ownerText: input.ownerText ?? null,
      untrustedSeen: input.untrustedSeen,
      resolved,
    },
    gateDeps(db, gw, config),
  );
  const tz = getSetting<string>(db, 'owner.timezone') ?? config.OWNER_TIMEZONE;
  const hour = ownerHour(tz);
  if (hour < CALL_HOURS.from || hour >= CALL_HOURS.to)
    verdict.reasons.push(
      `It's ${hour}:00 for you; many businesses are closed and calls outside 8am–9pm may be unwelcome.`,
    );
  const result = propose(db, config, {
    runId: input.runId ?? null,
    toolCallId: input.toolCallId ?? null,
    conversationId: input.conversationId ?? null,
    jobId: callId,
    kind: 'call.place',
    args,
    basis: input.basis,
    ownerMessageAt: input.ownerMessageAt ?? 0,
    gate: verdict,
    resolved,
  });
  if (result.status !== 'pending_approval' && result.status !== 'auto_approved')
    return { status: result.status };
  if ('reused' in result && result.reused) {
    const existing = result.approval.jobId ? getCall(db, result.approval.jobId) : undefined;
    return { status: 'pending_approval' as const, approval: result.approval, call: existing };
  }
  const call = insertCall(db, {
    id: callId,
    caseId: input.caseId ?? null,
    conversationId: input.conversationId ?? null,
    approvalId: result.approval.id,
    business: input.business,
    toNumber: String(args.to),
    goal: input.goal,
    mayAgree: input.mayAgree,
    status: 'awaiting_ok',
  });
  if (input.caseId)
    addCaseEvent(db, input.caseId, 'call_drafted', `Drafted a call to ${input.business}`, {
      callId,
      approvalId: result.approval.id,
    });
  return { status: 'pending_approval' as const, approval: result.approval, call };
}

/** Folds a finished conversation into the call row (and its case). */
export function applyConversation(db: Db, c: Call, conv: Conversation): Call | undefined {
  const status = conv.status;
  const live =
    status === 'in-progress' ? 'in_progress' : status === 'processing' ? 'processing' : null;
  if (live) {
    return updateCall(db, c.id, {
      status: live,
      startedAt: c.startedAt ?? ((conv.metadata?.start_time_unix_secs ?? 0) * 1000 || clock.now()),
    });
  }
  if (status !== 'done' && status !== 'failed') return undefined;
  const transcript = (conv.transcript ?? [])
    .filter((t) => t.message)
    .map((t) => ({ role: t.role ?? 'user', message: String(t.message), at: t.time_in_call_secs }));
  const outcome = conv.analysis?.data_collection_results ?? {};
  const row = updateCall(db, c.id, {
    status: status === 'done' ? 'done' : 'failed',
    endedAt: clock.now(),
    durationSecs: conv.metadata?.call_duration_secs ?? null,
    transcript,
    summary: conv.analysis?.transcript_summary ?? null,
    outcome,
    error: status === 'failed' ? (conv.metadata?.termination_reason ?? 'The call failed') : null,
  });
  const said = (outcome.outcome as { value?: unknown } | undefined)?.value;
  if (c.caseId)
    addCaseEvent(
      db,
      c.caseId,
      'call',
      status === 'done'
        ? `Called ${c.business}${said ? `: ${String(said)}` : ''}`
        : `The call to ${c.business} failed`,
      { callId: c.id },
    );
  recordActivity(db, {
    kind: 'call_ended',
    title: status === 'done' ? `Called ${c.business}` : `Call to ${c.business} failed`,
    startedBy: 'you',
    outcome: status === 'done' ? 'done' : 'failed',
    jobId: c.id,
    detail: { callId: c.id, durationSecs: conv.metadata?.call_duration_secs ?? null },
  });
  return row;
}

const watching = new Set<string>();

/** Polls a live call until it is written up; holds a lease so the Sprite stays awake meanwhile. */
export function watchCall(db: Db, config: Config, callId: string, log: (m: string) => void) {
  if (watching.has(callId)) return;
  watching.add(callId);
  void (async () => {
    const lease = await acquireLease('call', log);
    try {
      for (;;) {
        const c = getCall(db, callId);
        if (!c || !LIVE.includes(c.status) || !c.elevenConversationId) return;
        if (clock.now() - c.updatedAt > GIVE_UP_MS && c.status !== 'processing') {
          updateCall(db, c.id, {
            status: 'uncertain',
            error: 'No word from the call service; check the call log in ElevenLabs.',
          });
          return;
        }
        const gw = await gateway(db, log);
        if (gw) {
          try {
            const conv = await getConversation(gw, c.elevenConversationId);
            const after = applyConversation(db, c, conv);
            if (after && !LIVE.includes(after.status)) {
              if (config.PUBLIC_URL)
                await sendPush(
                  db,
                  {
                    title: after.status === 'done' ? `Call with ${c.business} done` : 'Call failed',
                    body: after.summary ?? after.error ?? '',
                    url: `/call/${c.id}`,
                  },
                  { publicUrl: config.PUBLIC_URL },
                ).catch(() => undefined);
              return;
            }
          } catch (err) {
            log(`[call] poll ${callId}: ${String(err)}`);
          }
        }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
    } finally {
      watching.delete(callId);
      await lease.release();
    }
  })().catch((err) => log(`[call] watch ${callId}: ${String(err)}`));
}

/** A call card ended: dial-out started (watch it), or nothing was placed. */
export function applyCallCard(
  db: Db,
  config: Config,
  approval: Approval,
  status: Settled,
  log: (m: string) => void,
): void {
  if (approval.kind !== 'call.place' || !approval.jobId) return;
  const c = getCall(db, approval.jobId);
  if (!c || c.approvalId !== approval.id || c.status !== 'awaiting_ok') return;
  if (status === 'done') {
    const r = (approval.result ?? {}) as { conversationId?: string; callSid?: string };
    updateCall(db, c.id, {
      status: 'dialing',
      elevenConversationId: r.conversationId ?? null,
      callSid: r.callSid ?? null,
      startedAt: clock.now(),
    });
    if (r.conversationId) watchCall(db, config, c.id, log);
    return;
  }
  updateCall(db, c.id, {
    status: status === 'uncertain' ? 'uncertain' : 'not_placed',
    error:
      status === 'not_run'
        ? (((approval.result ?? {}) as { error?: string }).error ?? "The call didn't start.")
        : status === 'uncertain'
          ? 'The call may or may not have started.'
          : null,
  });
}

export function wireCalls(db: Db, config: Config, log: (m: string) => void): void {
  onSettled((approval, status) => applyCallCard(db, config, approval, status, log));
  onReplaced((before, after) => {
    if (before.kind !== 'call.place' || !before.jobId) return;
    const c = getCall(db, before.jobId);
    if (c?.approvalId === before.id) updateCall(db, c.id, { approvalId: after.id });
  });
  // Boot: a call card that finished while the process was down, and calls still live.
  for (const c of liveCalls(db)) watchCall(db, config, c.id, log);
}

// Every drain re-arms watchers (cheap: only live calls), e.g. after a warm wake.
onDrain('calls.watch', async (ctx) => {
  for (const c of liveCalls(ctx.db)) watchCall(ctx.db, ctx.config, c.id, ctx.log);
  return 0;
});

export function callApproval(db: Db, c: Call) {
  return c.approvalId ? (getApproval(db, c.approvalId) ?? null) : null;
}
