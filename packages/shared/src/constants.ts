/**
 * Every window, interval and limit in one place (PLAN §5: no magic numbers).
 * Values trace to PLAN.md sections noted beside them.
 */

export const MS = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
} as const;

/** Sprite names and labels; connector access policies match on these labels (PLAN §2.1). */
export const SPRITE = {
  agentName: 'rusuban-agent',
  workshopName: 'rusuban-workshop',
  agentLabel: 'rusuban-agent',
  workshopLabel: 'rusuban-workshop',
  httpPort: 8080,
  serviceName: 'agent',
} as const;

export const SPRITES_API = {
  base: 'https://api.sprites.dev',
  gatewayList: 'https://api.sprites.dev/v1/gateway/list',
  managementSocket: '/.sprite/api.sock',
  managementHost: 'sprite',
} as const;

/** Tasks-API leases keep the Sprite awake while work runs (PLAN §2.1, §2.8.4). */
export const LEASE = {
  expire: '5m',
  heartbeatMs: MS.minute,
  /** The platform caps one hold at 1 h; renew before that. */
  renewAfterMs: 50 * MS.minute,
} as const;

/** Gateway calls (PLAN §2.6, §2.8.3). Executors never retry. */
export const GATEWAY = {
  timeoutMs: 60 * MS.second,
  readRetries: 1,
  executorRetries: 0,
  retryBackoffMs: 2 * MS.second,
} as const;

/** Approvals (PLAN §2.4). */
export const APPROVAL = {
  remindAfterMs: 48 * MS.hour,
  expireAfterMs: 72 * MS.hour,
  undoWindowMs: { email: 20 * MS.second, default: 0 },
  /** An outbox row stuck in `sending` longer than this becomes `uncertain` (PLAN §2.8.4). */
  sendingStaleMs: 2 * MS.minute,
} as const;

/** Pairing and device tokens (PLAN §2.7, §2.8.14). */
export const PAIRING = {
  codeDigits: 6,
  codeTtlMs: 10 * MS.minute,
  maxWrongAttempts: 5,
  rateWindowMs: 10 * MS.minute,
  rateLimitPerIp: 5,
  rateLimitGlobal: 30,
  deviceTokenBytes: 32,
} as const;

/** One QStash schedule; everything else rides it (PLAN §2.5). */
export const TICK = {
  cron: '*/5 * * * *',
  retries: 0,
} as const;

/** Poller cadences in minutes (PLAN S04). */
export const POLL_MINUTES = {
  gmail: 15,
  calendar: 30,
  drive: 60,
  slack: 15,
  box: 60,
  agentmail: 5,
} as const;

export const WATCHER_MIN_CADENCE_MINUTES = 15;
export const ITEM_HIDE_DAYS = 30;

/** Money back (PLAN S05). */
export const MONEY = {
  /** First scan reaches this far back; later scans start where the last one stopped. */
  firstScanDays: 90,
  scanEveryHours: 6,
  /** Chase the merchant after 3 days without a reply, then 4 more (day 7), then suggest a call. */
  chaseAfterDays: [3, 4],
  /** Jev noul thresholds for "money at stake" and for the kind fitting at all. */
  atStakeMin: 0.7,
  fitsMin: 0.3,
  candidatesPerScan: 60,
} as const;

/** AI SDK 7 timers (PLAN §2.3). */
/**
 * Models per brain provider (PLAN D23: the brain runs on the one AI service the owner connected).
 * `brain` reasons and calls tools; `fast` drafts, summarises and classifies. Overridable in
 * Settings → Models. OpenAI ids are from the owner's live model list (2026-11-25).
 */
export const MODEL = {
  byProvider: {
    openai: { brain: 'gpt-5.5', fast: 'gpt-5.4-mini' },
    anthropic: { brain: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5' },
    ollama: { brain: 'glm-5.3', fast: 'glm-5.3' },
    gemini: { brain: 'gemini-2.5-pro', fast: 'gemini-2.5-flash' },
  },
  /** Gateway path appended to each provider's gateway base URL to get the SDK base URL. */
  apiPath: { openai: '/v1', anthropic: '/v1', ollama: '/v1', gemini: '/v1beta' },
  timeout: {
    firstChunkMs: 45 * MS.second,
    chunkMs: 30 * MS.second,
    stepMs: 100 * MS.second,
    toolMs: 60 * MS.second,
  },
  maxRetries: 1,
  maxSteps: 20,
  /** Deadline for one small background call (a why line, a prep note): a stall never holds the worker. */
  smallCallMs: 30 * MS.second,
} as const;

/** Realtime (PLAN §2.5, §2.8.10). */
export const STREAM = {
  keepAliveMs: 15 * MS.second,
  eventsRetentionMs: 7 * MS.day,
  publicPollMs: 20 * MS.second,
} as const;

export const HTTP = {
  bodyLimitBytes: 1024 * 1024,
} as const;

/** TypeSafe Jev (PLAN S04). */
export const JEV = {
  model: 'jev-latest',
  noulYes: 0.7,
  noulNo: 0.3,
  concurrency: 4,
} as const;

/** Pinecone 2026-07 API (PLAN S04). */
export const PINECONE = {
  apiVersion: '2026-07',
  upsertBatch: 96,
  /** The integrated (Records API) index the installer creates; D25 picked it after the probe. */
  memoryIndex: 'rusuban-memory-legacy',
  /** Its embedded text field (field_map text → chunk_text). */
  textField: 'chunk_text',
} as const;

/** ElevenLabs calls (PLAN S06). */
export const CALL = {
  maxDurationSeconds: 300,
  ringingTimeoutSeconds: 45,
  statusPollMs: 3 * MS.second,
} as const;

/** Browserbase sessions (PLAN S07). Free plan: 15 min per session, no keepAlive. */
export const BROWSER = {
  sessionTimeoutSeconds: 900,
} as const;

/** Push (PLAN §2.5). */
export const PUSH = {
  receiptCheckAfterMs: 15 * MS.minute,
} as const;
