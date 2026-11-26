import type { ActivityRow } from '../core/activity.ts';

/**
 * The live view's allowlist (PLAN §2.8.11, C17). Each activity kind maps to a line written by code
 * from fields that may be shown to anyone: action names, merchants and amounts (money back),
 * public web domains (watchers), service names. People's names, addresses, message text, repo
 * names and ids never leave through here. Kinds not listed are dropped, and so is any row the
 * owner hid. New kinds join this map in the stage that creates them, with a test.
 */

export interface PublicActivity {
  kind: string;
  at: number;
  title: string;
  outcome?: string;
}

/** What the mappers may look up (by id, from the agent's own tables). */
export interface PublicLookups {
  /** The action kind of an approval, e.g. "email.reply". */
  approvalKind(id: string): string | null;
  /** A money-back case's merchant and amount line, e.g. "Google Play · ₦253.33". */
  caseLine(id: string): string | null;
  /** A watcher's public domain. */
  watcherDomain(id: string): string | null;
  /** How the live view names the owner: their first name from Settings, or "the owner". */
  owner?: string;
}

const ownerOf = (look: PublicLookups) => look.owner || 'the owner';
const ownerTitle = (look: PublicLookups) => {
  const o = ownerOf(look);
  return o === 'the owner' ? 'The owner' : o;
};

/** Past-tense verbs for every action kind (code-owned). */
export const DONE_VERB: Record<string, string> = {
  'email.send': 'Sent an email',
  'email.reply': 'Replied to an email',
  'email.draft': 'Saved a draft in Gmail',
  'calendar.create': 'Added a calendar event',
  'calendar.move': 'Moved a calendar event',
  'calendar.decline': 'Declined an invitation',
  'calendar.delete': 'Deleted a calendar event',
  'call.place': 'Called a business',
  'errand.plan': 'Started a web errand',
  'browser.act': 'Pressed a button on a website',
  'code.pr': 'Opened a pull request',
  'app.publish': 'Published a mini-app',
  'app.share': 'Shared a mini-app',
  'agentmail.reply': "Replied to a visitor from Rusuban's address",
  'rule.add': 'Added a rule',
  'device.add': 'Added a device',
};

/** What a waiting card asks for (code-owned, no target). */
export const ASK_VERB: Record<string, string> = {
  'email.send': 'send an email',
  'email.reply': 'reply to an email',
  'email.draft': 'save a draft',
  'calendar.create': 'add a calendar event',
  'calendar.move': 'move a calendar event',
  'calendar.decline': 'decline an invitation',
  'calendar.delete': 'delete a calendar event',
  'call.place': 'call a business',
  'errand.plan': 'run a web errand',
  'browser.act': 'press a button on a website',
  'code.pr': 'open a pull request',
  'app.publish': 'publish a mini-app',
  'app.share': 'share a mini-app',
  'agentmail.reply': 'reply to a visitor',
  'rule.add': 'add a rule',
  'device.add': 'add a device',
};

const SOURCE: Record<string, string> = {
  gmail: 'Gmail',
  calendar: 'Calendar',
  drive: 'Drive',
  slack: 'Slack',
  box: 'Box',
  agentmail: "Rusuban's inbox",
};

type Mapper = (row: ActivityRow, look: PublicLookups) => string | null;

const fixed =
  (title: string): Mapper =>
  () =>
    title;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const detail = (row: ActivityRow, key: string) => (row.detail as Record<string, unknown>)[key];

const PUBLIC_KINDS = new Map<string, Mapper>(
  Object.entries({
    // Lines our own code writes with counts only.
    tick: (row) => row.title,
    boot: fixed('Woke up'),
    recovery: fixed('Recovered after a restart'),
    usage_limit: fixed('Paused background work at the monthly limit'),
    checkpoint: fixed('Saved a checkpoint'),
    rewind_started: fixed('Started a Rewind to a checkpoint'),
    rewind_applied: fixed('Rewound to a checkpoint: nothing sent twice'),
    // Devices and rules: never which device or which rule.
    pair: fixed('Paired a new device'),
    device_revoked: fixed('Removed a device'),
    device_code: fixed('Made a pairing code'),
    rule_added: fixed('Added a rule'),
    rule_revoked: fixed('Removed a rule'),
    routine_created: fixed('Set up a routine'),
    routine_ran: fixed('Ran a routine'),
    memory_saved: fixed('Remembered a fact'),
    memory_forgotten: (row) => {
      const s = SOURCE[str(detail(row, 'source'))];
      return s ? `Forgot everything from ${s}` : 'Forgot a fact';
    },
    source_disconnected: (row) => `Disconnected ${SOURCE[str(row.source)] ?? 'a source'}`,
    source_reconnected: (row) => `Turned ${SOURCE[str(row.source)] ?? 'a source'} back on`,
    triaged: (row, look) => {
      const s = SOURCE[str(row.source)] ?? 'a source';
      const bucket = str(detail(row, 'bucket'));
      return bucket === 'needs_you'
        ? `Sorted something new from ${s}: needs ${ownerOf(look)}`
        : `Sorted something new from ${s}: can wait`;
    },
    // Cards and actions: the verb only, never the recipient or the text.
    action: (row, look) => {
      const kind = look.approvalKind(str(detail(row, 'approvalId')));
      const verb = kind ? DONE_VERB[kind] : null;
      if (!verb) return null;
      if (row.outcome === 'done') return `${verb} with ${ownerOf(look)}'s OK`;
      if (row.outcome === 'uncertain') return `${verb}? (may have run)`;
      return `Didn't go through: ${verb.toLowerCase()}`;
    },
    undo: fixed('Undid an action before it went out'),
    approval_decided: (row, look) => {
      const kind = look.approvalKind(str(detail(row, 'approvalId')));
      const ask = kind ? ASK_VERB[kind] : null;
      if (!ask) return null;
      return row.title.startsWith('Said no')
        ? `${ownerTitle(look)} said no to: ${ask}`
        : `${ownerTitle(look)} approved: ${ask}`;
    },
    approval_expired: fixed('A card expired; nothing was sent'),
    approval_withdrawn: fixed('Withdrew a card; nothing was sent'),
    // Money back: merchants and amounts are shown (surfaces §7).
    case_found: (row, look) => {
      const line = look.caseLine(str(detail(row, 'caseId')));
      return line ? `Found money owed: ${line}` : null;
    },
    case_resolved: (row, look) => {
      const line = look.caseLine(str(detail(row, 'caseId')));
      return line ? `Resolved: ${line}` : 'Resolved a money-back case';
    },
    evidence_saved: fixed('Saved evidence to Box'),
    call_ended: (row) => (row.outcome === 'done' ? 'Finished a phone call' : 'A phone call failed'),
    // Watchers: public sites only.
    watcher_created: (row, look) => {
      const d = look.watcherDomain(str(detail(row, 'watcherId')));
      return d ? `Started watching a page on ${d}` : null;
    },
    watcher_hit: (row, look) => {
      const d = look.watcherDomain(str(detail(row, 'watcherId')));
      return d ? `A watched page on ${d} changed` : null;
    },
    errand_done: fixed('Finished a web errand'),
    errand_ended: fixed('A web errand stopped'),
    'code.task': fixed('Started a code task in its sandbox'),
    'app.build': fixed('Built a mini-app'),
    // The visitor lane (S10).
    visitor_mail: fixed('A visitor emailed the agent'),
    visitor_draft: (_row, look) =>
      `Drafted a reply to a visitor; it waits for ${ownerOf(look)}'s OK`,
    visitor_limited: fixed('Paused replies to a visitor who wrote too often'),
  }),
);

export function toPublic(row: ActivityRow, look: PublicLookups): PublicActivity | null {
  if (row.hideFromLiveView) return null;
  const map = PUBLIC_KINDS.get(row.kind);
  const title = map?.(row, look) ?? null;
  return title ? { kind: row.kind, at: row.at, title, outcome: row.outcome } : null;
}
