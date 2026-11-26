import type { GatewayClient } from '@rusuban/sprites';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { gate, matchingRules } from '../../approvals/gate.ts';
import { gateDeps } from '../../approvals/gate-deps.ts';
import { ACTION_KINDS, type ActionKind } from '../../approvals/kinds.ts';
import { getApproval, RULE_ADD, ruleBasis } from '../../approvals/store.ts';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import type { Db } from '../../db/client.ts';
import { approvals, conversations, type RuleEffect, rules } from '../../db/schema.ts';

/**
 * Rules (PLAN C12, R2): the locked floor, the owner's own rules and this-conversation allowances,
 * and the "What would happen" tester, which runs the real gate on a pretend action.
 */

/** The always-ask floor (R2, §2.8.7), as the Rules screen shows it. Locked: no rule lifts it. */
export const FLOOR = [
  {
    id: 'money',
    title: 'Money',
    detail: 'Buying, paying or anything that spends. You pay yourself.',
  },
  {
    id: 'calls',
    title: 'Phone calls',
    detail: 'Every call shows the number, the brief and what it may agree to.',
  },
  { id: 'deletes', title: 'Deletes', detail: 'Deleting an event, a file or a message.' },
  {
    id: 'new_recipients',
    title: 'New recipients',
    detail: "Mail to someone you haven't written to before.",
  },
  { id: 'tools', title: 'Connecting tools', detail: 'Connecting or disconnecting an account.' },
  {
    id: 'rules',
    title: 'Rule changes',
    detail: 'A rule that allows something is confirmed on another device.',
  },
  {
    id: 'public',
    title: 'Publishing and sharing',
    detail: 'Mini-apps, share links, pull requests: anything others can see.',
  },
  {
    id: 'errands',
    title: 'Web errands',
    detail: 'A browser errand asks before it starts, and before any button that commits.',
  },
] as const;

const EFFECT_WORDS: Record<RuleEffect, string> = {
  allow: 'Allow without asking',
  ask: 'Always ask',
  deny: 'Never do',
  handoff: 'Hand to you',
};

export function kindList() {
  return [...ACTION_KINDS.values()].map((k) => ({
    kind: k.kind,
    title: k.title,
    locked: Boolean(k.floor),
  }));
}

function kindTitle(kind: string): string {
  return ACTION_KINDS.get(kind)?.title ?? kind;
}

export function listRules(db: Db) {
  const active = db
    .select()
    .from(rules)
    .where(isNull(rules.revokedAt))
    .orderBy(desc(rules.createdAt))
    .all();
  const convIds = [...new Set(active.map((r) => r.conversationId).filter(Boolean))] as string[];
  const titles = new Map(
    convIds.length
      ? db
          .select({ id: conversations.id, title: conversations.title })
          .from(conversations)
          .where(inArray(conversations.id, convIds))
          .all()
          .map((c) => [c.id, c.title])
      : [],
  );
  const view = (r: (typeof active)[number]) => ({
    id: r.id,
    kind: r.kind,
    kindTitle: kindTitle(r.kind),
    target: r.target,
    effect: r.effect,
    effectText: EFFECT_WORDS[r.effect],
    createdAt: r.createdAt,
    basis: ruleBasis(db, r.id),
    conversationId: r.conversationId,
    conversationTitle: r.conversationId ? (titles.get(r.conversationId) ?? 'A conversation') : null,
  });
  const pending = db
    .select()
    .from(approvals)
    .where(and(eq(approvals.kind, RULE_ADD), eq(approvals.status, 'pending')))
    .all()
    .map((a) => {
      const act = a.action as { kind: string; target: string };
      return {
        approvalId: a.id,
        kind: act.kind,
        kindTitle: kindTitle(act.kind),
        target: act.target,
      };
    });
  return {
    floor: FLOOR,
    rules: active.filter((r) => r.scope === 'global').map(view),
    allowances: active.filter((r) => r.scope === 'conversation').map(view),
    pending,
    kinds: kindList(),
  };
}

/** Rules that only make Rusuban stricter apply at once; "allow" goes through a card (store). */
export function addStrictRule(
  db: Db,
  input: { kind: string; target: string; effect: Exclude<RuleEffect, 'allow'>; note?: string },
) {
  const row = db
    .insert(rules)
    .values({
      scope: 'global',
      kind: input.kind,
      target: input.target,
      effect: input.effect,
      note: input.note ?? null,
    })
    .returning()
    .get();
  appendEvent(db, GLOBAL_STREAM, 'rule', { id: row.id });
  recordActivity(db, {
    kind: 'rule_added',
    title: `New rule: ${EFFECT_WORDS[input.effect]} — ${kindTitle(input.kind)}${input.target === '*' ? '' : ` for ${input.target}`}`,
    startedBy: 'you',
    outcome: 'done',
    detail: { ruleId: row.id },
  });
  return row;
}

export function revokeRule(db: Db, id: number): boolean {
  const row = db
    .update(rules)
    .set({ revokedAt: clock.now() })
    .where(and(eq(rules.id, id), isNull(rules.revokedAt)))
    .returning()
    .get();
  if (!row) return false;
  appendEvent(db, GLOBAL_STREAM, 'rule', { id });
  recordActivity(db, {
    kind: 'rule_revoked',
    title: `Removed the rule: ${EFFECT_WORDS[row.effect]} — ${kindTitle(row.kind)}${row.target === '*' ? '' : ` for ${row.target}`}`,
    startedBy: 'you',
    outcome: 'done',
    detail: { ruleId: id },
  });
  return true;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * What would happen (C12): the real gate, run on a pretend action with this target, these words
 * and this taint. Nothing is created; the recipient and owner-words checks are the live ones.
 */
export async function whatWouldHappen(
  db: Db,
  gw: GatewayClient | null,
  config: Config,
  input: { kind: string; target: string; ownerText: string | null; untrusted: boolean },
) {
  const spec = ACTION_KINDS.get(input.kind);
  if (!spec) return null;
  const target = input.target.trim() || '*';
  const probe: ActionKind = {
    ...spec,
    target: () => target,
    recipients: () => (EMAIL.test(target) ? [target.toLowerCase()] : []),
  };
  const matched = matchingRules(db, spec.kind, target, null).map((r) => ({
    id: r.id,
    effect: r.effect,
    effectText: EFFECT_WORDS[r.effect],
    target: r.target,
  }));
  const deps = gw
    ? gateDeps(db, gw, config)
    : { db, knownRecipient: async () => false, ownerAsked: async () => null };
  const result = await gate(
    {
      spec: probe,
      args: { target },
      conversationId: null,
      ownerText: input.ownerText,
      untrustedSeen: input.untrusted,
      resolved: null,
    },
    deps,
  );
  const floor = spec.floor?.({}) ?? null;
  return {
    verdict: result.verdict,
    reasons: result.verdict === 'ask' && floor && !result.reasons.length ? [floor] : result.reasons,
    locked: Boolean(floor),
    rule: matched.find((m) => m.id === result.ruleId) ?? null,
    matched,
  };
}

/** The approval a rule came from (for the Rules screen's "because"). */
export function ruleOrigin(db: Db, id: number) {
  const rule = db.select().from(rules).where(eq(rules.id, id)).get();
  return rule?.originApprovalId ? getApproval(db, rule.originApprovalId) : undefined;
}
