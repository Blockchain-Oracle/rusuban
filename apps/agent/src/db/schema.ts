import { sql } from 'drizzle-orm';
import {
  blob,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * SQLite schema, S01 core. Times are epoch milliseconds; JSON columns are text.
 * Approvals, rules, jobs, items and module tables arrive as their own migrations in the stage
 * that builds them (S02+), so each table is designed next to the code that uses it.
 */

/** SQLite's own clock in epoch ms (needs SQLite 3.42+; better-sqlite3 13 ships 3.54). */
const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const createdAt = () => integer('created_at').notNull().default(nowMs);

export type DeviceRole = 'owner' | 'viewer';
export type DevicePlatform = 'ios' | 'android' | 'web' | 'cli';

export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  platform: text('platform').$type<DevicePlatform>().notNull(),
  role: text('role').$type<DeviceRole>().notNull(),
  /** SHA-256 of the bearer token; the token itself is never stored. */
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: createdAt(),
  lastSeenAt: integer('last_seen_at'),
  revokedAt: integer('revoked_at'),
  /** Per-device notification settings and last-read markers per chat. */
  settings: text('settings', { mode: 'json' })
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
});

export const pairingCodes = sqliteTable('pairing_codes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  codeHash: text('code_hash').notNull().unique(),
  role: text('role').$type<DeviceRole>().notNull(),
  label: text('label'),
  createdAt: createdAt(),
  expiresAt: integer('expires_at').notNull(),
  /** Wrong guesses while this code was active; at PAIRING.maxWrongAttempts the code is dead. */
  wrongAttempts: integer('wrong_attempts').notNull().default(0),
  usedAt: integer('used_at'),
  usedByDeviceId: text('used_by_device_id'),
});

export type PushKind = 'expo' | 'webpush';

export const pushTokens = sqliteTable(
  'push_tokens',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id),
    kind: text('kind').$type<PushKind>().notNull(),
    /** Expo push token, or the web-push endpoint URL. */
    token: text('token').notNull().unique(),
    /** Web push only: the subscription keys. */
    subscription: text('subscription', { mode: 'json' }).$type<{
      endpoint: string;
      keys: { p256dh: string; auth: string };
    }>(),
    createdAt: createdAt(),
    disabledAt: integer('disabled_at'),
  },
  (t) => [index('push_tokens_device_idx').on(t.deviceId)],
);

export const pushReceipts = sqliteTable(
  'push_receipts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    ticketId: text('ticket_id').notNull().unique(),
    pushTokenId: integer('push_token_id')
      .notNull()
      .references(() => pushTokens.id),
    createdAt: createdAt(),
    checkAfter: integer('check_after').notNull(),
    status: text('status').$type<'pending' | 'ok' | 'error'>().notNull().default('pending'),
    error: text('error'),
  },
  (t) => [index('push_receipts_due_idx').on(t.status, t.checkAfter)],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
  updatedAt: integer('updated_at').notNull().default(nowMs),
});

/** Append-only log feeding SSE and replay. Pruned after STREAM.eventsRetentionMs. */
export const events = sqliteTable(
  'events',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    stream: text('stream').notNull(),
    type: text('type').notNull(),
    payload: text('payload', { mode: 'json' }).$type<unknown>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('events_stream_seq_idx').on(t.stream, t.seq),
    index('events_created_idx').on(t.createdAt),
  ],
);

export type StartedBy = 'you' | 'routine' | 'item' | 'nobody' | 'system';
export type Outcome = 'done' | 'failed' | 'not_run' | 'uncertain' | 'info';

export const activity = sqliteTable(
  'activity',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: integer('at').notNull().default(nowMs),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    detail: text('detail', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    startedBy: text('started_by').$type<StartedBy>().notNull(),
    /** "You said '…'" or the rule's originating decision. */
    basis: text('basis'),
    outcome: text('outcome').$type<Outcome>().notNull().default('info'),
    source: text('source'),
    jobId: text('job_id'),
    runId: text('run_id'),
    hideFromLiveView: integer('hide_from_live_view', { mode: 'boolean' }).notNull().default(false),
    /** Set once the row is mirrored to the Box ledger. */
    ledgerBatchId: integer('ledger_batch_id'),
  },
  (t) => [index('activity_at_idx').on(t.at), index('activity_ledger_idx').on(t.ledgerBatchId)],
);

export const usage = sqliteTable(
  'usage',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: integer('at').notNull().default(nowMs),
    service: text('service').notNull(),
    unit: text('unit').notNull(),
    units: real('units').notNull(),
    costMicros: integer('cost_micros').notNull().default(0),
    jobId: text('job_id'),
    runId: text('run_id'),
  },
  (t) => [index('usage_service_at_idx').on(t.service, t.at)],
);

export const timers = sqliteTable(
  'timers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    kind: text('kind').notNull(),
    /** What the timer is about (routine id, approval id…); '' for singletons. */
    ref: text('ref').notNull().default(''),
    dueAt: integer('due_at').notNull(),
    payload: text('payload', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    claimedAt: integer('claimed_at'),
    claimedBy: text('claimed_by'),
    doneAt: integer('done_at'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
  },
  (t) => [
    // One open timer per (kind, ref); finished ones stay as history.
    uniqueIndex('timers_open_uniq').on(t.kind, t.ref).where(sql`done_at is null`),
    index('timers_due_idx').on(t.doneAt, t.claimedAt, t.dueAt),
  ],
);

export const inboxEvents = sqliteTable(
  'inbox_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    source: text('source').notNull(),
    externalId: text('external_id').notNull(),
    receivedAt: integer('received_at').notNull().default(nowMs),
    payload: text('payload', { mode: 'json' }).$type<unknown>().notNull(),
    claimedAt: integer('claimed_at'),
    processedAt: integer('processed_at'),
    error: text('error'),
  },
  (t) => [
    uniqueIndex('inbox_source_ext_uniq').on(t.source, t.externalId),
    index('inbox_pending_idx').on(t.processedAt, t.claimedAt, t.receivedAt),
  ],
);

export type OutboxStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'uncertain' | 'cancelled';

export const outbox = sqliteTable(
  'outbox',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    approvalId: text('approval_id'),
    kind: text('kind').notNull(),
    payload: text('payload', { mode: 'json' }).$type<unknown>().notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    /** End of the undo window. */
    notBefore: integer('not_before').notNull(),
    status: text('status').$type<OutboxStatus>().notNull().default('queued'),
    claimedAt: integer('claimed_at'),
    sentAt: integer('sent_at'),
    result: text('result', { mode: 'json' }).$type<unknown>(),
    error: text('error'),
    createdAt: createdAt(),
  },
  (t) => [index('outbox_status_idx').on(t.status, t.notBefore)],
);

export const sideEffects = sqliteTable(
  'side_effects',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    outboxId: integer('outbox_id').references(() => outbox.id),
    kind: text('kind').notNull(),
    externalRef: text('external_ref'),
    at: integer('at').notNull().default(nowMs),
    detail: text('detail', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    ledgerBatchId: integer('ledger_batch_id'),
  },
  (t) => [index('side_effects_ledger_idx').on(t.ledgerBatchId)],
);

export type RunStatus = 'queued' | 'running' | 'done' | 'failed' | 'interrupted' | 'cancelled';

export const conversations = sqliteTable('conversations', {
  id: text('id').primaryKey(),
  title: text('title'),
  createdAt: createdAt(),
  updatedAt: integer('updated_at').notNull().default(nowMs),
  archivedAt: integer('archived_at'),
});

export const runs = sqliteTable(
  'runs',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id').references(() => conversations.id),
    startedBy: text('started_by').$type<StartedBy>().notNull(),
    status: text('status').$type<RunStatus>().notNull().default('queued'),
    model: text('model'),
    createdAt: createdAt(),
    startedAt: integer('started_at'),
    endedAt: integer('ended_at'),
    costMicros: integer('cost_micros').notNull().default(0),
    error: text('error'),
  },
  (t) => [
    index('runs_status_idx').on(t.status),
    index('runs_conversation_idx').on(t.conversationId),
  ],
);

export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id),
    role: text('role').$type<'user' | 'assistant'>().notNull(),
    parts: text('parts', { mode: 'json' }).$type<unknown[]>().notNull(),
    metadata: text('metadata', { mode: 'json' }).$type<Record<string, unknown>>(),
    runId: text('run_id'),
    createdAt: createdAt(),
  },
  (t) => [index('messages_conversation_idx').on(t.conversationId, t.createdAt)],
);

/** Gateway list per provider, refreshed at boot and hourly. */
export const connectionsCache = sqliteTable('connections_cache', {
  provider: text('provider').primaryKey(),
  connectionId: text('connection_id'),
  baseUrl: text('base_url').notNull(),
  displayName: text('display_name'),
  checkedAt: integer('checked_at').notNull(),
});

/** Append-only JSONL files in Box `Rusuban/Ledger/`. */
export const ledgerBatches = sqliteTable('ledger_batches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  createdAt: createdAt(),
  name: text('name').notNull(),
  activityCount: integer('activity_count').notNull(),
  sideEffectCount: integer('side_effect_count').notNull(),
  status: text('status').$type<'pending' | 'uploaded' | 'failed'>().notNull().default('pending'),
  boxFileId: text('box_file_id'),
  error: text('error'),
});

/** Verified webhook signatures, kept for the replay window (QStash signatures live 5 minutes). */
export const hookReplays = sqliteTable('hook_replays', {
  signatureHash: text('signature_hash').primaryKey(),
  expiresAt: integer('expires_at').notNull(),
});

// ── S02: approvals and rules ───────────────────────────────

export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'denied'
  | 'superseded'
  | 'expired'
  | 'handled'
  | 'cancelled'
  | 'consumed'
  | 'done'
  | 'not_run'
  | 'uncertain';

export type ApprovalDecision = 'once' | 'conversation' | 'always' | 'deny' | 'handled' | 'auto';

export const approvals = sqliteTable(
  'approvals',
  {
    id: text('id').primaryKey(),
    /** The run and tool call that proposed it; unique together, so a re-run can't double-ask. */
    runId: text('run_id'),
    toolCallId: text('tool_call_id'),
    conversationId: text('conversation_id'),
    jobId: text('job_id'),
    /** Several actions decided on one card (e.g. move the event + send the reply). */
    groupId: text('group_id'),
    kind: text('kind').notNull(),
    /** The arguments as proposed. */
    action: text('action', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    /** Exactly what will be sent, rendered once and re-hashed before sending. */
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    actionHash: text('action_hash').notNull(),
    equivalenceHash: text('equivalence_hash').notNull(),
    /** What the card shows: title, fields, risk line. */
    preview: text('preview', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    /** The owner's own words this rests on, or the rule's originating decision. */
    basis: text('basis'),
    trust: text('trust', { mode: 'json' }).$type<Record<string, unknown>>(),
    status: text('status').$type<ApprovalStatus>().notNull().default('pending'),
    decision: text('decision').$type<ApprovalDecision>(),
    ruleId: integer('rule_id'),
    decidedByDeviceId: text('decided_by_device_id'),
    decidedAt: integer('decided_at'),
    supersedesId: text('supersedes_id'),
    remindAt: integer('remind_at'),
    expiresAt: integer('expires_at').notNull(),
    consumedAt: integer('consumed_at'),
    result: text('result', { mode: 'json' }).$type<Record<string, unknown>>(),
    /** How to take it back: the compensating action, and until when Undo is a plain cancel. */
    undo: text('undo', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('approvals_run_call_uniq').on(t.runId, t.toolCallId),
    index('approvals_status_idx').on(t.status, t.expiresAt),
    index('approvals_equiv_idx').on(t.equivalenceHash, t.status),
    index('approvals_conversation_idx').on(t.conversationId),
    index('approvals_group_idx').on(t.groupId),
  ],
);

export type RuleEffect = 'allow' | 'ask' | 'deny' | 'handoff';

export const rules = sqliteTable(
  'rules',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    scope: text('scope').$type<'global' | 'conversation'>().notNull(),
    conversationId: text('conversation_id'),
    /** Action kind or glob (`email.*`). */
    kind: text('kind').notNull(),
    /** Target glob (recipient, calendar, channel); '*' for any. */
    target: text('target').notNull().default('*'),
    effect: text('effect').$type<RuleEffect>().notNull(),
    /** The approval whose "Always allow" created it (its basis is the rule's basis). */
    originApprovalId: text('origin_approval_id'),
    note: text('note'),
    createdAt: createdAt(),
    revokedAt: integer('revoked_at'),
  },
  (t) => [index('rules_kind_idx').on(t.kind, t.revokedAt)],
);

// ── S04: needs-you items, briefs, memory ────────────────────

/** Built-in sources, or the slug of a connected app (notion, outlook…). */
export type BuiltInSource =
  | 'gmail'
  | 'calendar'
  | 'drive'
  | 'agentmail'
  | 'box'
  | 'slack'
  | 'watcher';
export type ItemSource = BuiltInSource | (string & {});
export type ItemBucket = 'pending' | 'needs_you' | 'can_wait' | 'ignore';
export type ItemStatus = 'open' | 'done' | 'hidden' | 'snoozed';

export const items = sqliteTable(
  'items',
  {
    id: text('id').primaryKey(),
    source: text('source').$type<ItemSource>().notNull(),
    externalId: text('external_id').notNull(),
    threadId: text('thread_id'),
    url: text('url'),
    title: text('title').notNull(),
    sender: text('sender'),
    senderAddress: text('sender_address'),
    /** Short source text for the card and for triage; never rendered as markup. */
    preview: text('preview'),
    occurredAt: integer('occurred_at').notNull(),
    /** Trimmed source fields used by triage and the detail view. */
    detail: text('detail', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    bucket: text('bucket').$type<ItemBucket>().notNull().default('pending'),
    urgency: real('urgency'),
    /** One plain line: why this needs the owner (written by the fast model, shown as text). */
    why: text('why'),
    /** Jev's raw answers. */
    triage: text('triage', { mode: 'json' }).$type<Record<string, unknown>>(),
    status: text('status').$type<ItemStatus>().notNull().default('open'),
    hiddenUntil: integer('hidden_until'),
    snoozedUntil: integer('snoozed_until'),
    triagedAt: integer('triaged_at'),
    triageAttempts: integer('triage_attempts').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('items_source_ext_uniq').on(t.source, t.externalId),
    index('items_bucket_idx').on(t.bucket, t.status, t.occurredAt),
    index('items_occurred_idx').on(t.occurredAt),
  ],
);

export const briefs = sqliteTable('briefs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** The owner's local date (YYYY-MM-DD). */
  day: text('day').notNull().unique(),
  body: text('body', { mode: 'json' })
    .$type<{
      needsYou: string[];
      canWait: number;
      today: { id: string; title: string; start: string; end?: string }[];
      couldntCheck: { source: string; reason: string }[];
    }>()
    .notNull(),
  pushedAt: integer('pushed_at'),
  createdAt: createdAt(),
});

export const memories = sqliteTable(
  'memories',
  {
    // INTEGER PRIMARY KEY so the FTS5 index can use it as rowid.
    id: integer('id').primaryKey({ autoIncrement: true }),
    source: text('source').notNull(),
    fact: text('fact').notNull(),
    provenance: text('provenance', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    pineconeId: text('pinecone_id'),
    createdAt: createdAt(),
    /** Switched off: kept and shown, never recalled. */
    offAt: integer('off_at'),
    deletedAt: integer('deleted_at'),
  },
  (t) => [index('memories_source_idx').on(t.source, t.deletedAt)],
);

// ── S05: money back ────────────────────────────────────────────

export type CaseKind =
  | 'refund_owed'
  | 'bill_increase'
  | 'trial_converting'
  | 'duplicate_charge'
  | 'delay_claim'
  | 'warranty';
/**
 * Where a case stands. found → drafted → sent → (chased) → replied → resolved; dismissed when
 * the owner says it isn't a case. "Waiting on the merchant" is derived from `nextChaseAt`.
 */
export type CaseStage = 'found' | 'drafted' | 'sent' | 'replied' | 'resolved' | 'dismissed';

export const cases = sqliteTable(
  'cases',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<CaseKind>().notNull(),
    merchant: text('merchant').notNull(),
    /** The merchant's sending domain (logo / monogram), from the email headers, not the model. */
    merchantDomain: text('merchant_domain'),
    /** What is at stake, in minor units, only when code found the amount in the email itself. */
    amountMinor: integer('amount_minor'),
    currency: text('currency'),
    recoveredMinor: integer('recovered_minor'),
    summary: text('summary').notNull(),
    deadline: text('deadline'),
    stage: text('stage').$type<CaseStage>().notNull().default('found'),
    /** The merchant's Gmail thread the claim replies in, and the message that started the case. */
    threadId: text('thread_id'),
    messageId: text('message_id').notNull(),
    replyable: integer('replyable', { mode: 'boolean' }).notNull().default(true),
    boxFolderId: text('box_folder_id'),
    /** The open claim or chase card, if any. */
    approvalId: text('approval_id'),
    chaseCount: integer('chase_count').notNull().default(0),
    nextChaseAt: integer('next_chase_at'),
    sentAt: integer('sent_at'),
    jev: text('jev', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: integer('updated_at').notNull().default(nowMs),
    resolvedAt: integer('resolved_at'),
  },
  (t) => [
    uniqueIndex('cases_thread_uniq').on(t.threadId),
    index('cases_stage_idx').on(t.stage, t.updatedAt),
  ],
);

export const caseEvents = sqliteTable(
  'case_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    caseId: text('case_id').notNull(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    detail: text('detail', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    at: integer('at').notNull().default(nowMs),
  },
  (t) => [index('case_events_case_idx').on(t.caseId, t.at)],
);

/** Every message the money scanner looked at, once, with what it decided (dedupe + audit). */
export const moneyChecks = sqliteTable('money_checks', {
  messageId: text('message_id').primaryKey(),
  threadId: text('thread_id'),
  verdict: text('verdict').notNull(),
  caseId: text('case_id'),
  at: integer('at').notNull().default(nowMs),
});

// ── S06: phone calls ───────────────────────────────────────────

/**
 * A call's life: awaiting_ok (card waiting) → dialing → in_progress → processing → done; or
 * not_placed (no / expired / failed to start), failed (the call itself failed), uncertain.
 */
export type CallStatus =
  | 'awaiting_ok'
  | 'not_placed'
  | 'dialing'
  | 'in_progress'
  | 'processing'
  | 'done'
  | 'failed'
  | 'uncertain';

export const calls = sqliteTable(
  'calls',
  {
    id: text('id').primaryKey(),
    /** The money-back case this call is for, if any. */
    caseId: text('case_id'),
    conversationId: text('conversation_id'),
    approvalId: text('approval_id'),
    business: text('business').notNull(),
    toNumber: text('to_number').notNull(),
    goal: text('goal').notNull(),
    mayAgree: text('may_agree').notNull(),
    status: text('status').$type<CallStatus>().notNull().default('awaiting_ok'),
    /** ElevenLabs ids once placed. */
    elevenConversationId: text('eleven_conversation_id'),
    callSid: text('call_sid'),
    startedAt: integer('started_at'),
    endedAt: integer('ended_at'),
    durationSecs: integer('duration_secs'),
    transcript: text('transcript', { mode: 'json' }).$type<
      { role: string; message: string; at?: number }[]
    >(),
    summary: text('summary'),
    outcome: text('outcome', { mode: 'json' }).$type<Record<string, unknown>>(),
    error: text('error'),
    /**
     * What follows an ended call (its note, its cards): set to pending in the same transaction
     * that ends the call, so a restart in between still delivers them, once (modules/calls/follow-up.ts).
     */
    followUp: text('follow_up').$type<'pending' | 'done'>(),
    /** The recording on this agent: being fetched, saved, or there is none. */
    recording: text('recording').$type<'pending' | 'saved' | 'none'>(),
    recordingBytes: integer('recording_bytes'),
    /** What code read from the call: a time it could confirm, a refund, a contact (agreement.ts). */
    agreed: text('agreed', { mode: 'json' }).$type<Record<string, unknown>>(),
    /** The cards proposed after the call (calendar, written confirmation, a draft). */
    followUps: text('follow_ups', { mode: 'json' }).$type<string[]>(),
    createdAt: createdAt(),
    updatedAt: integer('updated_at').notNull().default(nowMs),
  },
  (t) => [
    index('calls_status_idx').on(t.status, t.updatedAt),
    index('calls_follow_up_idx').on(t.followUp),
    index('calls_case_idx').on(t.caseId),
  ],
);

// ── S07: watchers and web errands ──────────────────────────────

export type WatcherKind = 'price_below' | 'in_stock' | 'change' | 'match';

export const watchers = sqliteTable(
  'watchers',
  {
    id: text('id').primaryKey(),
    url: text('url').notNull(),
    domain: text('domain').notNull(),
    /** What the owner wants, in their words ("under $120 in size M"). */
    want: text('want').notNull(),
    kind: text('kind').$type<WatcherKind>().notNull(),
    targetMinor: integer('target_minor'),
    currency: text('currency'),
    cadenceMinutes: integer('cadence_minutes').notNull(),
    status: text('status').$type<'active' | 'paused' | 'done'>().notNull().default('active'),
    title: text('title'),
    lastHash: text('last_hash'),
    lastCheckedAt: integer('last_checked_at'),
    /** The last reading: price (minor units), in stock, matched, as code validated them. */
    lastValue: text('last_value', { mode: 'json' }).$type<Record<string, unknown>>(),
    lastError: text('last_error'),
    hitCount: integer('hit_count').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: integer('updated_at').notNull().default(nowMs),
  },
  (t) => [index('watchers_status_idx').on(t.status)],
);

export const watcherHits = sqliteTable(
  'watcher_hits',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    watcherId: text('watcher_id').notNull(),
    summary: text('summary').notNull(),
    value: text('value', { mode: 'json' }).$type<Record<string, unknown>>().notNull().default({}),
    at: integer('at').notNull().default(nowMs),
  },
  (t) => [index('watcher_hits_watcher_idx').on(t.watcherId, t.at)],
);

export type ErrandStatus =
  | 'awaiting_ok'
  | 'not_started'
  | 'running'
  | 'waiting_card'
  | 'owner_driving'
  | 'needs_you'
  | 'done'
  | 'failed'
  | 'stopped';

/** How a web errand ended, set by code (copy in modules/errands/endings.ts). */
export type ErrandReason =
  | 'signin'
  | 'human_check'
  | 'time_up'
  | 'steps_used'
  | 'stuck'
  | 'page_failed'
  | 'connection_dropped'
  | 'restarted'
  | 'browser_hours'
  | 'plan_denied'
  | 'plan_expired'
  | 'no_browser'
  | 'no_brain'
  | 'unknown';

/** What a live errand is waiting on the owner for. */
export type ErrandWait = 'card' | 'signin' | 'human_check' | 'pay' | 'budget' | 'steps' | 'owner';

export interface ErrandPlan {
  goal: string;
  startUrl: string;
  /** Sites the browser may visit (host names; subdomains included). */
  domains: string[];
  /** What it may do without asking again, e.g. search, filter, add_to_cart. */
  allowed: string[];
  budgetMinor: number | null;
  currency: string | null;
  shopping: boolean;
  /** A read-only look (the chat's browse): no card, and code refuses anything that submits. */
  readOnly?: boolean;
}

export const errands = sqliteTable(
  'errands',
  {
    id: text('id').primaryKey(),
    plan: text('plan', { mode: 'json' }).$type<ErrandPlan>().notNull(),
    status: text('status').$type<ErrandStatus>().notNull().default('awaiting_ok'),
    approvalId: text('approval_id'),
    conversationId: text('conversation_id'),
    /** Browserbase session while one is open (released at the end, always). */
    sessionId: text('session_id'),
    /** What it did, newest last; `shot` numbers the page picture saved with the step. */
    steps: text('steps', { mode: 'json' })
      .$type<{ at: number; text: string; shot?: number; url?: string }[]>()
      .notNull()
      .default([]),
    result: text('result'),
    cartTotalMinor: integer('cart_total_minor'),
    /** The raw error, kept for the record; the page shows `reason` (modules/errands/endings.ts). */
    error: text('error'),
    reason: text('reason').$type<ErrandReason>(),
    /** What a live errand waits on the owner for (a card, a sign-in, paying, the budget). */
    waitingOn: text('waiting_on').$type<ErrandWait>(),
    startedAt: integer('started_at'),
    endedAt: integer('ended_at'),
    createdAt: createdAt(),
    updatedAt: integer('updated_at').notNull().default(nowMs),
  },
  (t) => [index('errands_status_idx').on(t.status, t.updatedAt)],
);

// ── S08: code tasks and mini-apps ──────────────────────────────────────────

export type CodeEngine = 'codex' | 'claude';
export type CodeAuth = 'chatgpt' | 'api_key';
export type CodeTaskStatus =
  | 'queued'
  | 'fetching'
  | 'running'
  | 'ready'
  | 'no_changes'
  | 'failed'
  | 'cancelled'
  | 'pr_open'
  | 'pr_closed';

/** One line of a job's live steps, as the app shows it. */
export interface CodeStep {
  seq: number;
  at: number;
  kind: 'status' | 'note' | 'message' | 'command' | 'files' | 'plan' | 'error';
  text: string;
  /** Commands: running or done, the exit code and the output's tail. */
  ref?: string;
  state?: 'running' | 'done';
  exitCode?: number | null;
  output?: string | null;
  items?: { text: string; done: boolean }[];
}

export const codeTasks = sqliteTable(
  'code_tasks',
  {
    id: text('id').primaryKey(),
    repo: text('repo').notNull(),
    baseBranch: text('base_branch').notNull(),
    baseSha: text('base_sha'),
    task: text('task').notNull(),
    engine: text('engine').$type<CodeEngine>().notNull(),
    auth: text('auth').$type<CodeAuth>().notNull(),
    status: text('status').$type<CodeTaskStatus>().notNull().default('queued'),
    conversationId: text('conversation_id'),
    steps: text('steps', { mode: 'json' }).$type<CodeStep[]>().notNull().default([]),
    /** Last workshop event read, so a dropped stream picks up where it was. */
    lastSeq: integer('last_seq').notNull().default(0),
    summary: text('summary'),
    notes: text('notes', { mode: 'json' }).$type<string[]>().notNull().default([]),
    diff: text('diff'),
    diffTruncated: integer('diff_truncated', { mode: 'boolean' }).notNull().default(false),
    stat: text('stat', { mode: 'json' }).$type<{
      files: number;
      additions: number;
      deletions: number;
    } | null>(),
    tests: text('tests', { mode: 'json' }).$type<{
      command: string;
      exitCode: number | null;
      output: string;
    } | null>(),
    usage: text('usage', { mode: 'json' }).$type<{ input: number; output: number } | null>(),
    error: text('error'),
    approvalId: text('approval_id'),
    prNumber: integer('pr_number'),
    prUrl: text('pr_url'),
    branch: text('branch'),
    startedAt: integer('started_at'),
    endedAt: integer('ended_at'),
    createdAt: createdAt(),
    updatedAt: integer('updated_at').notNull().default(nowMs),
  },
  (t) => [index('code_tasks_status_idx').on(t.status, t.updatedAt)],
);

/** Every file a code task changed, in full: the pull request is built from these rows. */
export const codeFiles = sqliteTable(
  'code_files',
  {
    taskId: text('task_id').notNull(),
    path: text('path').notNull(),
    status: text('status').$type<'added' | 'modified' | 'deleted'>().notNull(),
    mode: text('mode').$type<'100644' | '100755' | '120000'>().notNull(),
    sha256: text('sha256'),
    content: blob('content', { mode: 'buffer' }),
    binary: integer('binary', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.path] })],
);

export type MiniAppStatus = 'building' | 'review' | 'published' | 'failed' | 'archived';

export const miniApps = sqliteTable(
  'mini_apps',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    want: text('want').notNull(),
    /** Datasets the page may see (money, calls, watchers…); part of what publishing approves. */
    scopes: text('scopes', { mode: 'json' }).$type<string[]>().notNull(),
    status: text('status').$type<MiniAppStatus>().notNull().default('building'),
    engine: text('engine').$type<CodeEngine>().notNull(),
    auth: text('auth').$type<CodeAuth>().notNull(),
    /** The latest build, waiting for (or past) review. */
    draftHtml: text('draft_html'),
    draftHash: text('draft_hash'),
    /** What is live in the app: only ever set by an approved publish card. */
    publishedVersion: integer('published_version'),
    publishedHtml: text('published_html'),
    publishedHash: text('published_hash'),
    publishedScopes: text('published_scopes', { mode: 'json' }).$type<string[] | null>(),
    publishedAt: integer('published_at'),
    approvalId: text('approval_id'),
    /** The workshop job of the latest build (a new one per build). */
    jobId: text('job_id'),
    steps: text('steps', { mode: 'json' }).$type<CodeStep[]>().notNull().default([]),
    lastSeq: integer('last_seq').notNull().default(0),
    summary: text('summary'),
    error: text('error'),
    conversationId: text('conversation_id'),
    createdAt: createdAt(),
    updatedAt: integer('updated_at').notNull().default(nowMs),
  },
  (t) => [index('mini_apps_status_idx').on(t.status, t.updatedAt)],
);

export const appVersions = sqliteTable(
  'app_versions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    appId: text('app_id').notNull(),
    version: integer('version').notNull(),
    html: text('html').notNull(),
    htmlHash: text('html_hash').notNull(),
    scopes: text('scopes', { mode: 'json' }).$type<string[]>().notNull(),
    approvalId: text('approval_id'),
    publishedAt: integer('published_at').notNull(),
  },
  (t) => [uniqueIndex('app_versions_app_version_idx').on(t.appId, t.version)],
);

/**
 * Read-only share links: a frozen snapshot of the approved data, served with the page under a
 * sandbox CSP. Revoking stops the link at once.
 */
export const shareLinks = sqliteTable(
  'share_links',
  {
    id: text('id').primaryKey(),
    appId: text('app_id').notNull(),
    token: text('token').unique(),
    status: text('status').$type<'pending' | 'active' | 'revoked'>().notNull().default('pending'),
    version: integer('version').notNull(),
    snapshot: text('snapshot', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    snapshotHash: text('snapshot_hash').notNull(),
    approvalId: text('approval_id'),
    views: integer('views').notNull().default(0),
    createdAt: createdAt(),
    revokedAt: integer('revoked_at'),
  },
  (t) => [index('share_links_app_idx').on(t.appId)],
);

// ── S09: routines, their run history, the rewind manifest ────

/**
 * When a routine runs: every day at a local time, on chosen weekdays at a local time, or every N
 * minutes. Times are the owner's timezone (`settings.timezone`).
 */
export type RoutineSchedule =
  | { type: 'daily'; time: string }
  | { type: 'weekly'; days: number[]; time: string }
  | { type: 'every'; minutes: number };

export interface RoutineDefinition {
  title: string;
  /** The owner's own words: what to do each time. */
  prompt: string;
  schedule: RoutineSchedule;
  /** `tell`: read and report only. `act`: may propose actions (each still asks, R2). */
  does: 'tell' | 'act';
  /** Stops after this time (epoch ms); null = until switched off. */
  until: number | null;
}

/** Routines the owner wrote. The brief, checks and watchers are listed beside them. */
export const routines = sqliteTable('routines', {
  id: text('id').primaryKey(),
  definition: text('definition', { mode: 'json' }).$type<RoutineDefinition>().notNull(),
  /** The definition before the last edit, for Edit with Undo. */
  previous: text('previous', { mode: 'json' }).$type<RoutineDefinition>(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  conversationId: text('conversation_id').notNull(),
  createdAt: createdAt(),
  updatedAt: integer('updated_at').notNull().default(nowMs),
  deletedAt: integer('deleted_at'),
});

/** One row per timer run (routines, checks, watchers, follow-ups): the Routines history. */
export const routineRuns = sqliteTable(
  'routine_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** `kind` or `kind:ref` of the timer that ran. */
    key: text('key').notNull(),
    at: integer('at').notNull().default(nowMs),
    ms: integer('ms').notNull().default(0),
    outcome: text('outcome').$type<'ok' | 'failed' | 'skipped'>().notNull(),
    note: text('note'),
  },
  (t) => [index('routine_runs_key_at_idx').on(t.key, t.at)],
);

export type LinkedAppStatus = 'linking' | 'active' | 'failed' | 'expired' | 'removed';

/** Where the generic poller left off in a connected app. */
export interface AppFeed {
  /** The read tool that lists what is new, and its arguments (null = the app has none). */
  tool: string | null;
  args: Record<string, unknown>;
  /** Ids already turned into items (newest last, capped). */
  seen: string[];
  lastAt: number | null;
  lastError: string | null;
  /** Checks that failed in a row (the next one waits longer). */
  failures?: number;
}

/**
 * Apps the owner connected through Composio (R3): one row per toolkit. The connected
 * account id lives here, never in a model's hands; Gmail, Calendar and Drive keep their
 * installer-written accounts in the config.
 */
export const linkedApps = sqliteTable('linked_apps', {
  /** Composio toolkit slug: notion, outlook, linear… */
  slug: text('slug').primaryKey(),
  name: text('name').notNull(),
  logo: text('logo'),
  status: text('status').$type<LinkedAppStatus>().notNull(),
  authConfigId: text('auth_config_id'),
  accountId: text('account_id'),
  /** Where the owner finishes signing in (only while linking). */
  redirectUrl: text('redirect_url'),
  /** Why it failed or expired, in Composio's words. */
  statusReason: text('status_reason'),
  /** The toolkit's version when it was connected (tools run at "latest"). */
  version: text('version'),
  categories: text('categories', { mode: 'json' }).$type<string[]>().notNull().default([]),
  feed: text('feed', { mode: 'json' }).$type<AppFeed>(),
  startedAt: integer('started_at').notNull().default(nowMs),
  connectedAt: integer('connected_at'),
  updatedAt: integer('updated_at').notNull().default(nowMs),
});

// ── R4b: payments ───────────────────────────────────────────────

export type PaymentStatus = 'paid' | 'failed' | 'refunded' | 'upcoming';
export type PaymentPeriod = 'week' | 'month' | 'year';

/**
 * One row per payment found in Gmail: a receipt, a charge, a failed payment, a refund, a renewal
 * notice. The amount and card are kept only when code found them in the email itself. A second
 * email about the same payment (a bank alert beside the merchant's receipt) joins `sources`.
 */
export const payments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    merchant: text('merchant').notNull(),
    merchantDomain: text('merchant_domain'),
    product: text('product'),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    status: text('status').$type<PaymentStatus>().notNull(),
    recurring: integer('recurring', { mode: 'boolean' }).notNull().default(false),
    period: text('period').$type<PaymentPeriod>(),
    cardLast4: text('card_last4'),
    occurredAt: integer('occurred_at').notNull(),
    messageId: text('message_id').notNull(),
    threadId: text('thread_id'),
    /** Every email that reported this payment (message ids). */
    sources: text('sources', { mode: 'json' }).$type<string[]>().notNull().default([]),
    /** A failed payment that went through later: the paid one's id. */
    paidLaterBy: text('paid_later_by'),
    createdAt: createdAt(),
  },
  (t) => [
    index('payments_at_idx').on(t.occurredAt),
    index('payments_amount_idx').on(t.currency, t.amountMinor, t.occurredAt),
  ],
);

/** Emails the payment scanner already read, and what it decided. */
export const paymentChecks = sqliteTable('payment_checks', {
  messageId: text('message_id').primaryKey(),
  verdict: text('verdict').notNull(),
  paymentId: text('payment_id'),
  at: integer('at').notNull().default(nowMs),
});

// ── R4: research ───────────────────────────────────────────

export type ResearchStatus = 'running' | 'done' | 'failed';

/** One source a research job found and read. */
export interface ResearchSource {
  /** S1, S2… as the brief cites them. */
  id: string;
  title: string;
  url: string;
  kind: 'web' | 'paper' | 'pdf';
  /** Where it came from: Exa, OpenAlex or arXiv. */
  via: 'exa' | 'openalex' | 'arxiv' | 'browserbase';
  authors: string | null;
  year: number | null;
  /** Pages read, for a PDF. */
  pages: number | null;
  read: boolean;
}

/** One claim in a brief, with the exact words it rests on. */
export interface ResearchFinding {
  claim: string;
  sourceId: string;
  quote: string;
  /** The PDF page the quote was found on (checked in code, not taken from the model). */
  page: number | null;
}

export interface ResearchBrief {
  answer: string;
  findings: ResearchFinding[];
  caveats: string | null;
  /** Quotes the writer gave that couldn't be found word for word in their source, so were dropped. */
  dropped: number;
}

export const research = sqliteTable(
  'research',
  {
    id: text('id').primaryKey(),
    question: text('question').notNull(),
    status: text('status').$type<ResearchStatus>().notNull().default('running'),
    conversationId: text('conversation_id'),
    steps: text('steps', { mode: 'json' })
      .$type<{ at: number; text: string }[]>()
      .notNull()
      .default([]),
    sources: text('sources', { mode: 'json' }).$type<ResearchSource[]>().notNull().default([]),
    brief: text('brief', { mode: 'json' }).$type<ResearchBrief>(),
    error: text('error'),
    /** The brief as a file in the owner's Box (Rusuban/Research), when Box is connected. */
    boxFileId: text('box_file_id'),
    createdAt: createdAt(),
    updatedAt: integer('updated_at').notNull().default(nowMs),
  },
  (t) => [index('research_updated_idx').on(t.updatedAt)],
);

/** Files the owner attached in chat: the text only (PDFs page by page); the file itself isn't kept. */
export const uploads = sqliteTable('uploads', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  totalPages: integer('total_pages'),
  pages: text('pages', { mode: 'json' }).$type<string[]>(),
  text: text('text'),
  createdAt: createdAt(),
});

// ── R10: tables you can see, keep and ask about ────────────────────────────

export interface TableColumn {
  key: string;
  label: string;
  type: 'text' | 'number' | 'money' | 'date';
}
export type TableRow = Record<string, string | number | null> & { _href?: string | null };
export interface TableChart {
  type: 'bar' | 'line';
  /** The column along the bottom (a label or a date) and the one measured. */
  x: string;
  y: string;
}

export const dataTables = sqliteTable(
  'tables',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id'),
    title: text('title').notNull(),
    /** A source read by code (modules/tables/sources.ts), or null for rows given once. */
    source: text('source'),
    columns: text('columns', { mode: 'json' }).$type<TableColumn[]>().notNull(),
    rows: text('rows', { mode: 'json' }).$type<TableRow[]>().notNull(),
    chart: text('chart', { mode: 'json' }).$type<TableChart | null>(),
    /** The source's filter, kept so Refresh reads the same rows again. */
    filter: text('filter', { mode: 'json' }).$type<{ status?: string; days?: number } | null>(),
    /** More rows existed than are kept (the newest are). */
    truncated: integer('truncated', { mode: 'boolean' }).notNull().default(false),
    drive: text('drive', { mode: 'json' }).$type<{
      link: string;
      fileId: string | null;
      at: number;
    } | null>(),
    /** Saved to Box: the CSV (read back later) and the XLSX people open. */
    box: text('box', { mode: 'json' }).$type<{
      csvFileId: string;
      xlsxFileId: string | null;
      at: number;
      /** The columns the CSV was written with (it is read back with these). */
      columns?: TableColumn[];
    } | null>(),
    refreshedAt: integer('refreshed_at').notNull().default(nowMs),
    createdAt: createdAt(),
    updatedAt: integer('updated_at').notNull().default(nowMs),
  },
  (t) => [index('tables_conversation_idx').on(t.conversationId, t.createdAt)],
);

// ── R10: papers — folders of research papers you read, ask and keep ────────

export const paperFolders = sqliteTable('paper_folders', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Where the PDFs are also kept: null = only on the agent; 'box' = Rusuban/Papers/<name>. */
  provider: text('provider').$type<'box' | null>(),
  remoteFolderId: text('remote_folder_id'),
  createdAt: createdAt(),
  updatedAt: integer('updated_at').notNull().default(nowMs),
});

export type PaperStatus = 'ready' | 'needs_pdf' | 'failed';

export const papers = sqliteTable(
  'papers',
  {
    id: text('id').primaryKey(),
    folderId: text('folder_id')
      .notNull()
      .references(() => paperFolders.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    authors: text('authors'),
    year: integer('year'),
    venue: text('venue'),
    doi: text('doi'),
    arxivId: text('arxiv_id'),
    /** The page to cite (doi.org, arXiv abstract, or the link it was added from). */
    url: text('url'),
    abstract: text('abstract'),
    /** ready = the PDF is kept and read; needs_pdf = no free copy found (upload it). */
    status: text('status').$type<PaperStatus>().notNull(),
    /** Why it needs a PDF or failed, in the owner's words. */
    note: text('note'),
    totalPages: integer('total_pages'),
    /** The text of each page read (pdf.ts caps pages), so answers cite the page. */
    pages: text('pages', { mode: 'json' }).$type<string[]>(),
    bytes: integer('bytes'),
    boxFileId: text('box_file_id'),
    addedBy: text('added_by').$type<'you' | 'agent'>().notNull().default('you'),
    createdAt: createdAt(),
  },
  (t) => [
    index('papers_folder_idx').on(t.folderId, t.createdAt),
    uniqueIndex('papers_folder_doi_idx').on(t.folderId, t.doi),
  ],
);
