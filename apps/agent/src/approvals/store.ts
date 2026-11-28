import { randomUUID } from 'node:crypto';
import { APPROVAL } from '@rusuban/shared';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import { createPairingCode } from '../auth/pairing.ts';
import type { Config } from '../config.ts';
import { recordActivity } from '../core/activity.ts';
import { clock } from '../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../core/events.ts';
import { dayWords } from '../core/localtime.ts';
import { sendPush } from '../core/push.ts';
import { scheduleTimer } from '../core/timers.ts';
import type { Db } from '../db/client.ts';
import { type ApprovalDecision, approvals, outbox, rules } from '../db/schema.ts';
import { hashOf, withoutKeys } from './canonical.ts';
import type { GateResult } from './gate.ts';
import {
  ACTION_KINDS,
  type ActionKind,
  actionKind,
  type ExecContext,
  type Resolved,
  withAllowable,
} from './kinds.ts';
import { replaced } from './settled.ts';

/**
 * The approval lifecycle: propose → pending → decide → outbox → executor. Every
 * transition is a compare-and-set on `status`, so a double tap or a second device can't apply a
 * decision twice. The model only ever reaches `propose`.
 */

export type Approval = typeof approvals.$inferSelect;

/** Kind of the card that turns an "Always allow" into a rule; decided from another device. */
export const RULE_ADD = 'rule.add';
/** Kind of the card that adds an owner device; decided from another device. */
export const DEVICE_ADD = 'device.add';
/** Cards the requesting device can't approve itself. */
const OTHER_DEVICE = new Set([RULE_ADD, DEVICE_ADD]);

/**
 * Pairing codes issued by approved "Add a device" cards, kept in memory only for their ten
 * minutes (the database holds only the code's hash). A restart loses them: ask again.
 */
const issuedCodes = new Map<string, { code: string; expiresAt: number }>();

export function issuedCode(approvalId: string): { code: string; expiresAt: number } | null {
  const c = issuedCodes.get(approvalId);
  if (!c) return null;
  if (c.expiresAt <= clock.now()) {
    issuedCodes.delete(approvalId);
    return null;
  }
  return c;
}

export function proposeDeviceCard(
  db: Db,
  input: { requestedByDeviceId: string; label: string },
): Approval {
  const now = clock.now();
  const card = db
    .insert(approvals)
    .values({
      id: randomUUID(),
      conversationId: null,
      kind: DEVICE_ADD,
      action: { role: 'owner', label: input.label, requestedByDeviceId: input.requestedByDeviceId },
      payload: { role: 'owner', label: input.label },
      actionHash: hashOf({ kind: DEVICE_ADD, label: input.label, at: now }),
      equivalenceHash: hashOf({ kind: DEVICE_ADD, label: input.label, at: now }),
      preview: {
        title: 'Add a device that can act for you',
        fields: [
          { label: 'Device', value: input.label },
          { label: 'Can', value: 'Approve cards, chat, change settings' },
        ],
        reasons: ['Confirm on a different paired device. The code shows on the device that asked.'],
        undoWindowMs: 0,
        irreversible: null,
      },
      basis: null,
      remindAt: now + APPROVAL.remindAfterMs,
      expiresAt: now + APPROVAL.expireAfterMs,
      createdAt: now,
    })
    .returning()
    .get();
  scheduleApprovalTimers(db, card);
  announce(db, card);
  return card;
}

export interface ProposeInput {
  runId: string | null;
  toolCallId: string | null;
  conversationId: string | null;
  groupId?: string;
  /** The job or case this card belongs to (a money-back claim, a chase). */
  jobId?: string;
  kind: string;
  args: Record<string, unknown>;
  /** The owner's words this rests on (shown as "Because you said …"). */
  basis: string | null;
  /** When the owner last wrote in this conversation (no re-asking after a "no" since then). */
  ownerMessageAt: number;
  gate: GateResult;
  /** What the server looked up for this target (bound into the payload, shown on the card). */
  resolved?: Resolved | null;
  supersedesId?: string;
}

export type ProposeResult =
  | { status: 'pending_approval'; approval: Approval; reused: boolean }
  | { status: 'auto_approved'; approval: Approval; sendAt: number }
  | { status: 'blocked_by_rule'; reasons: string[] }
  | { status: 'already_declined'; approvalId: string }
  | { status: 'already_done'; approvalId: string };

const DONE_LIKE = ['approved', 'consumed', 'done', 'uncertain'] as const;

export function previewFor(
  spec: ActionKind,
  args: Record<string, unknown>,
  gate: GateResult,
  resolved?: Resolved | null,
) {
  return {
    title: spec.titleOf?.(args) ?? spec.title,
    fields: resolved?.fields ?? spec.fields(args),
    reasons: gate.reasons,
    undoWindowMs: spec.undoWindowMs,
    irreversible: spec.irreversible ?? null,
  };
}

function announce(db: Db, approval: Approval): void {
  appendEvent(db, GLOBAL_STREAM, 'approval', withAllowable(approval));
}

export function getApproval(db: Db, id: string): Approval | undefined {
  return db.select().from(approvals).where(eq(approvals.id, id)).get();
}

/** A card as the app sees it, with `allowable`, wherever a response embeds one (case, task, call…). */
export function viewOf<A extends { kind: string; action: unknown }>(a: A | null | undefined) {
  return a ? withAllowable(a) : null;
}

/** Called by propose tools only. Never causes an outside effect by itself. */
export function propose(db: Db, config: Config, input: ProposeInput): ProposeResult {
  const spec = actionKind(input.kind);
  const args = spec.schema.parse(input.args) as Record<string, unknown>;
  const payload = {
    ...spec.render(args, config),
    ...(input.resolved ? { binding: input.resolved.binding } : {}),
  };
  const actionHash = hashOf({ kind: spec.kind, payload });
  const equivalenceHash = hashOf({ kind: spec.kind, args: withoutKeys(args, spec.volatile) });
  const now = clock.now();

  const result = db.transaction(
    (tx): ProposeResult => {
      if (input.runId && input.toolCallId) {
        const same = tx
          .select()
          .from(approvals)
          .where(and(eq(approvals.runId, input.runId), eq(approvals.toolCallId, input.toolCallId)))
          .get();
        if (same) {
          if (same.actionHash !== actionHash)
            throw new Error('tool call re-proposed with different content');
          return { status: 'pending_approval', approval: same, reused: true };
        }
      }
      if (input.gate.verdict === 'deny')
        return { status: 'blocked_by_rule', reasons: input.gate.reasons };

      const twins = tx
        .select()
        .from(approvals)
        .where(eq(approvals.equivalenceHash, equivalenceHash))
        .orderBy(desc(approvals.createdAt))
        .all();
      const open = twins.find((a) => a.status === 'pending');
      if (open && open.id !== input.supersedesId)
        return { status: 'pending_approval', approval: open, reused: true };
      const declined = twins.find(
        (a) => a.status === 'denied' && (a.decidedAt ?? 0) > input.ownerMessageAt,
      );
      if (declined) return { status: 'already_declined', approvalId: declined.id };
      // An interrupted run must not get the same thing approved twice.
      const done = twins.find(
        (a) =>
          (DONE_LIKE as readonly string[]).includes(a.status) &&
          (a.decidedAt ?? a.createdAt) > input.ownerMessageAt,
      );
      if (done) return { status: 'already_done', approvalId: done.id };

      // An edit replaces its card only if that card is still waiting: approved meanwhile (the edit
      // took a moment to look the target up) means the edit loses and nothing new is created, so
      // two cards can never both run.
      if (input.supersedesId) {
        const old = tx
          .update(approvals)
          .set({ status: 'superseded' })
          .where(and(eq(approvals.id, input.supersedesId), eq(approvals.status, 'pending')))
          .returning()
          .get();
        if (!old) return { status: 'already_done', approvalId: input.supersedesId };
        // Devices drop the replaced card from their lists at once.
        announce(tx as unknown as Db, old);
      }
      const auto = input.gate.verdict === 'run';
      // An auto-run rests on the owner's earlier decision: the rule's own basis.
      const basis =
        auto && input.gate.ruleId ? ruleBasis(tx as unknown as Db, input.gate.ruleId) : null;
      const row = tx
        .insert(approvals)
        .values({
          id: randomUUID(),
          runId: input.runId,
          toolCallId: input.toolCallId,
          conversationId: input.conversationId,
          groupId: input.groupId,
          jobId: input.jobId ?? null,
          kind: spec.kind,
          action: args,
          payload,
          actionHash,
          equivalenceHash,
          preview: previewFor(spec, args, input.gate, input.resolved),
          basis: basis ?? input.basis,
          status: auto ? 'approved' : 'pending',
          decision: auto ? 'auto' : null,
          ruleId: input.gate.ruleId ?? null,
          decidedAt: auto ? now : null,
          supersedesId: input.supersedesId ?? null,
          remindAt: now + APPROVAL.remindAfterMs,
          expiresAt: now + APPROVAL.expireAfterMs,
          createdAt: now,
        })
        .returning()
        .get();
      let sendAt = 0;
      if (auto) sendAt = enqueueSend(tx as unknown as Db, row, spec);
      else scheduleApprovalTimers(tx as unknown as Db, row);
      announce(tx as unknown as Db, row);
      return auto
        ? { status: 'auto_approved', approval: row, sendAt }
        : { status: 'pending_approval', approval: row, reused: false };
    },
    { behavior: 'immediate' },
  );
  // A new card that waits on the owner tells their devices at once (held in quiet hours); an
  // edit replaces a card they are already looking at, so it doesn't.
  if (result.status === 'pending_approval' && !result.reused && !input.supersedesId) {
    pushNewCard(db, config, result.approval);
  }
  return result;
}

/** A card approved only after reading it: a floor kind (calls, money, deletes) or one of ours. */
function onFloor(card: Approval): boolean {
  const spec = ACTION_KINDS.get(card.kind);
  if (!spec) return true;
  try {
    return Boolean(spec.floor?.(card.action as never));
  } catch {
    return true;
  }
}

function pushNewCard(db: Db, config: Config, card: Approval): void {
  if (!config.PUBLIC_URL) return;
  const title = (card.preview as { title?: string }).title ?? card.kind;
  void sendPush(
    db,
    {
      title: 'Waiting for your OK',
      body: title,
      url: `/approval/${card.id}`,
      card: { approvalId: card.id, floor: onFloor(card) },
    },
    { publicUrl: config.PUBLIC_URL },
  ).catch(() => {
    // A push that can't go out never blocks the card: it waits in Approvals either way.
  });
}

/** Reminder at 48 h and expiry at 72 h for any card that waits on the owner. */
function scheduleApprovalTimers(db: Db, row: Approval): void {
  scheduleTimer(db, { kind: 'approval.remind', ref: row.id, dueAt: row.remindAt ?? row.expiresAt });
  scheduleTimer(db, { kind: 'approval.expire', ref: row.id, dueAt: row.expiresAt });
}

function enqueueSend(db: Db, approval: Approval, spec: ActionKind): number {
  const notBefore = clock.now() + spec.undoWindowMs;
  db.insert(outbox)
    .values({
      approvalId: approval.id,
      kind: approval.kind,
      payload: approval.payload,
      idempotencyKey: approval.id,
      notBefore,
    })
    .onConflictDoNothing()
    .run();
  return notBefore;
}

/** "Always allowed on 26 Nov: 'reply to Dana…'" — the decision a rule came from. */
export function ruleBasis(db: Db, ruleId: number): string | null {
  const rule = db.select().from(rules).where(eq(rules.id, ruleId)).get();
  if (!rule) return null;
  const origin = rule.originApprovalId ? getApproval(db, rule.originApprovalId) : undefined;
  const when = dayWords(db, rule.createdAt);
  const said = origin?.basis ? `: "${origin.basis.slice(0, 200)}"` : '';
  return `Your rule from ${when} (${rule.scope === 'global' ? 'Always allow' : 'this conversation'})${said}`;
}

/**
 * A rule the owner adds from the Rules screen that allows something without asking: like an
 * "Always allow", it is a card only a different paired device can confirm.
 */
export function proposeRuleCard(
  db: Db,
  input: { kind: string; target: string; requestedByDeviceId: string; note?: string },
): Approval {
  const spec = actionKind(input.kind);
  const now = clock.now();
  const card = db
    .insert(approvals)
    .values({
      id: randomUUID(),
      conversationId: null,
      kind: RULE_ADD,
      action: {
        kind: input.kind,
        target: input.target,
        originApprovalId: null,
        requestedByDeviceId: input.requestedByDeviceId,
      },
      payload: { kind: input.kind, target: input.target, effect: 'allow' },
      actionHash: hashOf({ kind: RULE_ADD, kind2: input.kind, target: input.target, at: now }),
      equivalenceHash: hashOf({ kind: RULE_ADD, kind2: input.kind, target: input.target }),
      preview: {
        title: 'Always allow this without asking',
        fields: [
          { label: 'Action', value: spec.title },
          { label: 'For', value: input.target },
        ],
        reasons: ['Added on the Rules screen. Confirm on a different paired device.'],
        undoWindowMs: 0,
        irreversible: null,
      },
      basis: input.note ?? null,
      remindAt: now + APPROVAL.remindAfterMs,
      expiresAt: now + APPROVAL.expireAfterMs,
      createdAt: now,
    })
    .returning()
    .get();
  scheduleApprovalTimers(db, card);
  announce(db, card);
  return card;
}

export type DecideResult =
  | { ok: true; approval: Approval; sendAt?: number; ruleCard?: Approval }
  | { ok: false; reason: 'not_found' | 'not_pending' | 'expired' | 'same_device' };

/**
 * Applies a decision with compare-and-set on `pending`. "Always" approves this action once and
 * opens a rule card that only a different paired device can confirm, or the code emailed to
 * the owner when they have one device.
 */
export function decide(
  db: Db,
  id: string,
  decision: Exclude<ApprovalDecision, 'auto' | 'handled'> | 'handled',
  deviceId: string,
  /** The owner typed the code emailed for this card: it stands in for a second device. */
  confirmedByEmail = false,
): DecideResult {
  const now = clock.now();
  return db.transaction(
    (tx): DecideResult => {
      const current = tx.select().from(approvals).where(eq(approvals.id, id)).get();
      if (!current) return { ok: false, reason: 'not_found' };
      if (current.status !== 'pending') return { ok: false, reason: 'not_pending' };
      if (current.expiresAt <= now) return { ok: false, reason: 'expired' };

      if (OTHER_DEVICE.has(current.kind)) {
        const requestedBy = (current.action as { requestedByDeviceId?: string })
          .requestedByDeviceId;
        if (
          decision !== 'deny' &&
          decision !== 'handled' &&
          requestedBy === deviceId &&
          !confirmedByEmail
        )
          return { ok: false, reason: 'same_device' };
      }

      const status =
        decision === 'deny' ? 'denied' : decision === 'handled' ? 'handled' : 'approved';
      const updated = tx
        .update(approvals)
        .set({ status, decision, decidedByDeviceId: deviceId, decidedAt: now })
        .where(and(eq(approvals.id, id), eq(approvals.status, 'pending')))
        .returning()
        .get();
      if (!updated) return { ok: false, reason: 'not_pending' };
      announce(tx as unknown as Db, updated);
      if (status !== 'approved') return { ok: true, approval: updated };

      if (updated.kind === DEVICE_ADD) {
        const a = updated.action as { label: string };
        const issued = createPairingCode(tx as unknown as Db, { role: 'owner', label: a.label });
        issuedCodes.set(updated.id, issued);
        const done = tx
          .update(approvals)
          .set({ status: 'done', result: { codeIssued: true, expiresAt: issued.expiresAt } })
          .where(eq(approvals.id, id))
          .returning()
          .get();
        if (done) announce(tx as unknown as Db, done);
        return { ok: true, approval: done ?? updated };
      }

      if (updated.kind === RULE_ADD) {
        const r = updated.action as {
          kind: string;
          target: string;
          originApprovalId: string | null;
        };
        tx.insert(rules)
          .values({
            scope: 'global',
            kind: r.kind,
            target: r.target,
            effect: 'allow',
            // A rule added on the Rules screen comes from this card itself.
            originApprovalId: r.originApprovalId ?? updated.id,
          })
          .run();
        tx.update(approvals)
          .set({ status: 'done', result: { ruleAdded: true } })
          .where(eq(approvals.id, id))
          .run();
        return { ok: true, approval: { ...updated, status: 'done' } };
      }

      const spec = actionKind(updated.kind);
      if (decision === 'conversation' && updated.conversationId) {
        tx.insert(rules)
          .values({
            scope: 'conversation',
            conversationId: updated.conversationId,
            kind: updated.kind,
            target: spec.target(updated.action),
            effect: 'allow',
            originApprovalId: updated.id,
          })
          .run();
      }
      let ruleCard: Approval | undefined;
      if (decision === 'always') {
        const target = spec.target(updated.action);
        ruleCard = tx
          .insert(approvals)
          .values({
            id: randomUUID(),
            conversationId: updated.conversationId,
            kind: RULE_ADD,
            action: {
              kind: updated.kind,
              target,
              originApprovalId: updated.id,
              requestedByDeviceId: deviceId,
            },
            payload: { kind: updated.kind, target, effect: 'allow' },
            actionHash: hashOf({ kind: RULE_ADD, kind2: updated.kind, target }),
            equivalenceHash: hashOf({ kind: RULE_ADD, kind2: updated.kind, target }),
            preview: {
              title: 'Always allow this without asking',
              fields: [
                { label: 'Action', value: spec.title },
                { label: 'For', value: target },
              ],
              reasons: ['Confirm on a different paired device.'],
              undoWindowMs: 0,
              irreversible: null,
            },
            basis: updated.basis,
            remindAt: now + APPROVAL.remindAfterMs,
            expiresAt: now + APPROVAL.expireAfterMs,
            createdAt: now,
          })
          .returning()
          .get();
        scheduleApprovalTimers(tx as unknown as Db, ruleCard);
        announce(tx as unknown as Db, ruleCard);
      }
      const sendAt = enqueueSend(tx as unknown as Db, updated, spec);
      return { ok: true, approval: updated, sendAt, ruleCard };
    },
    { behavior: 'immediate' },
  );
}

/**
 * Edit before approve: a new approval with the edited fields supersedes the old one. The
 * target is looked up again on the server (the edited card shows what Gmail says, never the old
 * binding), and the new card keeps the old one's job (a money-back case follows its claim).
 */
export async function edit(
  db: Db,
  config: Config,
  id: string,
  args: Record<string, unknown>,
  ctx: ExecContext | null,
): Promise<ProposeResult | { status: 'not_pending' } | { status: 'target_gone' }> {
  const current = getApproval(db, id);
  if (current?.status !== 'pending' || OTHER_DEVICE.has(current.kind))
    return { status: 'not_pending' };
  const spec = actionKind(current.kind);
  const nextArgs = spec.schema.parse({ ...current.action, ...args }) as Record<string, unknown>;
  let resolved: Resolved | null = null;
  if (spec.resolve) {
    if (!ctx) return { status: 'target_gone' };
    resolved = await spec.resolve(nextArgs, ctx);
    if (!resolved) return { status: 'target_gone' };
  }
  const result = propose(db, config, {
    runId: null,
    toolCallId: null,
    conversationId: current.conversationId,
    groupId: current.groupId ?? undefined,
    jobId: current.jobId ?? undefined,
    kind: current.kind,
    args: nextArgs,
    basis: current.basis,
    // An edit is the owner's own act: it never counts as re-asking after a "no".
    ownerMessageAt: clock.now(),
    gate: { verdict: 'ask', reasons: ['Edited by you.'] },
    supersedesId: id,
    resolved,
  });
  if (result.status === 'already_done') return { status: 'not_pending' };
  if (result.status === 'pending_approval' && !result.reused) replaced(current, result.approval);
  return result;
}

export function pendingApprovals(db: Db): Approval[] {
  return db
    .select()
    .from(approvals)
    .where(and(eq(approvals.status, 'pending'), gt(approvals.expiresAt, clock.now())))
    .orderBy(desc(approvals.createdAt))
    .all();
}

export function recentApprovals(db: Db, limit: number): Approval[] {
  return db.select().from(approvals).orderBy(desc(approvals.createdAt)).limit(limit).all();
}

/** The agent takes back a card that no longer applies (its case was dismissed). Nothing was sent. */
export function withdrawApproval(db: Db, id: string, why: string): boolean {
  const row = db
    .update(approvals)
    .set({ status: 'superseded' })
    .where(and(eq(approvals.id, id), eq(approvals.status, 'pending')))
    .returning()
    .get();
  if (!row) return false;
  announce(db, row);
  recordActivity(db, {
    kind: 'approval_withdrawn',
    title: `Withdrew: ${(row.preview as { title?: string }).title ?? row.kind}. ${why} Nothing was sent.`,
    startedBy: 'system',
    outcome: 'not_run',
    detail: { approvalId: id },
  });
  return true;
}

/** 72-hour expiry: nothing was sent; no run is started. */
export function expireApproval(db: Db, id: string): boolean {
  const row = db
    .update(approvals)
    .set({ status: 'expired' })
    .where(and(eq(approvals.id, id), eq(approvals.status, 'pending')))
    .returning()
    .get();
  if (!row) return false;
  announce(db, row);
  recordActivity(db, {
    kind: 'approval_expired',
    title: `Expired without an answer: ${(row.preview as { title?: string }).title ?? row.kind}. Nothing was sent.`,
    startedBy: 'system',
    outcome: 'not_run',
    detail: { approvalId: row.id },
  });
  return true;
}

export function stillPending(db: Db, ids: string[]): Approval[] {
  if (!ids.length) return [];
  return db
    .select()
    .from(approvals)
    .where(and(inArray(approvals.id, ids), eq(approvals.status, 'pending')))
    .all();
}
