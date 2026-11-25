import { JEV } from '@rusuban/shared';
import { and, eq, isNull, or } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { type RuleEffect, rules } from '../db/schema.ts';
import type { ActionKind, Resolved } from './kinds.ts';

/**
 * The gate every proposal passes before it becomes a card (PLAN §2.4.1, §2.8.7). Order: the
 * locked floor, then rules (strictest wins), then for a rule-allowed action the taint, recipient
 * and trust checks. "run" happens only when a rule allows it and every check passes.
 */

export type Verdict = 'ask' | 'deny' | 'run';

export interface GateResult {
  verdict: Verdict;
  /** Why it asks or refuses; shown on the card. */
  reasons: string[];
  ruleId?: number;
}

export interface GateInput {
  spec: ActionKind;
  args: Record<string, unknown>;
  conversationId: string | null;
  /** The owner's latest own words in this conversation (never tool output). */
  ownerText: string | null;
  /** Did untrusted content (email, web, transcripts, visitor mail) enter this run? */
  untrustedSeen: boolean;
  /** The server-side lookup of the target, when the kind has one. */
  resolved?: Resolved | null;
}

export interface GateDeps {
  db: Db;
  /** True when the address appears in the owner's own sent mail (§2.8.7). */
  knownRecipient: (address: string) => Promise<boolean>;
  /** Jev's probability that the owner's words ask for this action; null = can't tell. */
  ownerAsked: (ownerText: string, action: string) => Promise<number | null>;
}

const STRICTNESS: Record<RuleEffect, number> = { deny: 3, ask: 2, handoff: 2, allow: 1 };

/** `*` matches anything; everything else is literal. */
export function globMatch(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(value);
}

export function matchingRules(db: Db, kind: string, target: string, conversationId: string | null) {
  return db
    .select()
    .from(rules)
    .where(
      and(
        isNull(rules.revokedAt),
        or(
          eq(rules.scope, 'global'),
          conversationId ? eq(rules.conversationId, conversationId) : undefined,
        ),
      ),
    )
    .all()
    .filter(
      (r) =>
        (r.scope === 'global' || r.conversationId === conversationId) &&
        globMatch(r.kind, kind) &&
        globMatch(r.target, target),
    );
}

const ADDRESS_IN_TEXT = /[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+/g;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/**
 * Hard terms code compares for an auto-run (§2.4.2): recipients must match exactly when the owner
 * typed addresses, or by name otherwise (and still be in sent mail); a calendar time must match a
 * date or weekday the owner wrote. Any mismatch keeps it on the card.
 */
export function missingTerms(
  spec: ActionKind,
  args: Record<string, unknown>,
  recipients: string[],
  ownerText: string,
): string[] {
  const text = ownerText.toLowerCase();
  const typed = new Set((text.match(ADDRESS_IN_TEXT) ?? []).map((a) => a.replace(/[.)]+$/, '')));
  const missing = recipients.filter((addr) => {
    const a = addr.toLowerCase();
    if (typed.size) return !typed.has(a);
    const name = a.split('@')[0] ?? a;
    return !name.split(/[._-]/).some((part) => part.length > 1 && text.includes(part));
  });
  // The date as written (in the event's own offset), not as UTC: an evening event keeps its day.
  const iso = typeof args.start === 'string' ? args.start.slice(0, 10) : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso) && spec.kind.startsWith('calendar.')) {
    const local = new Date(`${iso}T12:00:00Z`);
    const day = local.getUTCDate();
    const month = MONTHS[local.getUTCMonth()];
    const words = [WEEKDAYS[local.getUTCDay()], `${month} ${day}`, `${day} ${month}`];
    const relative = ['today', 'tomorrow', 'tonight'];
    const mentioned =
      text.includes(iso) ||
      words.some((w) => w && text.includes(w)) ||
      relative.some((w) => text.includes(w));
    if (!mentioned) missing.push(`the date ${iso}`);
  }
  return missing;
}

export async function gate(input: GateInput, deps: GateDeps): Promise<GateResult> {
  const { spec, args } = input;
  const target = input.resolved?.target ?? spec.target(args);
  const recipients = input.resolved?.recipients ?? spec.recipients?.(args) ?? [];
  const matched = matchingRules(deps.db, spec.kind, target, input.conversationId);
  // A deny rule wins over everything, the floor included (strictest wins, §2.4.1).
  const deny = matched.find((r) => r.effect === 'deny');
  if (deny) return { verdict: 'deny', reasons: ['A rule of yours blocks this.'], ruleId: deny.id };
  const floor = spec.floor?.(args);
  if (floor) return { verdict: 'ask', reasons: [floor] };

  if (matched.length === 0) return { verdict: 'ask', reasons: [] };
  const strictest = matched.reduce((a, b) => (STRICTNESS[b.effect] > STRICTNESS[a.effect] ? b : a));
  if (strictest.effect !== 'allow') return { verdict: 'ask', reasons: [], ruleId: strictest.id };

  // A rule allows it. Auto-run only if nothing below objects.
  const reasons: string[] = [];
  if (input.untrustedSeen && spec.freeText)
    reasons.push('Outside content was read in this conversation, so messages with free text ask.');
  for (const addr of recipients) {
    if (!(await deps.knownRecipient(addr))) reasons.push(`${addr} is not in your sent mail yet.`);
  }
  if (!input.ownerText) reasons.push('No message of yours asks for this.');
  else {
    const missing = missingTerms(spec, args, recipients, input.ownerText);
    if (missing.length) reasons.push(`Your message doesn't mention ${missing.join(', ')}.`);
    const p = await deps.ownerAsked(input.ownerText, `${spec.title}: ${JSON.stringify(args)}`);
    if (p === null) reasons.push("Couldn't confirm this matches what you asked.");
    else if (p < JEV.noulYes) reasons.push("This doesn't clearly match what you asked.");
  }
  return reasons.length
    ? { verdict: 'ask', reasons, ruleId: strictest.id }
    : { verdict: 'run', reasons: [], ruleId: strictest.id };
}
