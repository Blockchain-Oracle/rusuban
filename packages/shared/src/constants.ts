/**
 * Every window, interval and limit in one place: no magic numbers.
 */

export const MS = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
} as const;

/** Sprite names and labels; connector access policies match on these labels. */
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

/** Tasks-API leases keep the Sprite awake while work runs. */
export const LEASE = {
  expire: '5m',
  heartbeatMs: MS.minute,
  /** The platform caps one hold at 1 h; renew before that. */
  renewAfterMs: 50 * MS.minute,
} as const;

/** Gateway calls. Executors never retry. */
export const GATEWAY = {
  timeoutMs: 60 * MS.second,
  readRetries: 1,
  executorRetries: 0,
  retryBackoffMs: 2 * MS.second,
} as const;

/** Approvals. */
export const APPROVAL = {
  remindAfterMs: 48 * MS.hour,
  expireAfterMs: 72 * MS.hour,
  undoWindowMs: { email: 20 * MS.second, default: 0 },
  /** An outbox row stuck in `sending` longer than this becomes `uncertain`. */
  sendingStaleMs: 2 * MS.minute,
} as const;

/** Pairing and device tokens. */
export const PAIRING = {
  codeDigits: 6,
  codeTtlMs: 10 * MS.minute,
  maxWrongAttempts: 5,
  rateWindowMs: 10 * MS.minute,
  rateLimitPerIp: 5,
  rateLimitGlobal: 30,
  deviceTokenBytes: 32,
} as const;

/** One QStash schedule; everything else rides it. */
export const TICK = {
  cron: '*/5 * * * *',
  retries: 0,
} as const;

/** Poller cadences in minutes. */
export const POLL_MINUTES = {
  gmail: 15,
  calendar: 30,
  drive: 60,
  slack: 15,
  box: 60,
  agentmail: 5,
} as const;

/**
 * Apps connected through Composio (R3): the catalogue, linking an account, the generic poller
 * that turns what is new in an app into items, and how much one agent may connect.
 */
export const APPS = {
  /** Toolkits per catalogue page. */
  pageSize: 30,
  /** Catalogue pages and tool lists are cached this long (Composio's rate limit is per minute). */
  cacheMs: 60 * MS.minute,
  /** A link the owner never finished is dropped after this. */
  linkTtlMs: 15 * MS.minute,
  /** How often a connected app is checked for what is new. */
  pollMinutes: 30,
  /** The first check keeps only this many of the newest things (the rest count as already seen). */
  firstPollKeep: 5,
  /** Ids remembered per app so a thing is never an item twice. */
  seenMax: 400,
  /** Tools shown per find_app_tool call, and arguments described per tool. */
  findLimit: 6,
  argsShown: 12,
  /** Apps one agent may have connected: a Cloud trial, a kept Cloud agent, your own. */
  maxConnected: { trial: 3, kept: 15, own: 50 },
} as const;

/**
 * Payments (R4b): every charge, failed payment, refund and renewal found in Gmail, as one row
 * each even when two senders report it (a merchant receipt and a bank alert).
 */
export const PAYMENTS = {
  firstScanDays: 90,
  /** Emails read per scan page (each is one model call). */
  page: 40,
  concurrency: 3,
  scanEveryHours: 6,
  /** Two reports of the same amount, currency and card this close together are one payment. */
  twinWindowMs: 2 * MS.day,
  /** A failed payment followed by a paid one of the same amount this soon was paid after all. */
  paidLaterWindowMs: 10 * MS.day,
  /** Characters of an email the model reads. */
  textChars: 4_000,
  listMax: 200,
} as const;

/**
 * The one command someone who set up their own agent runs again: the public installer, with
 * just the step they need (pair a device, add or change a key). Never a path in this repository.
 */
export const INSTALLER = {
  url: 'https://rusuban.xyz/install.sh',
  step: (step: string, extra = '') =>
    `curl -fsSL https://rusuban.xyz/install.sh | sh -s -- --step=${step}${extra ? ` ${extra}` : ''}`,
} as const;

export const WATCHER_MIN_CADENCE_MINUTES = 15;
export const ITEM_HIDE_DAYS = 30;

/** Money back. */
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

/** AI SDK 7 timers. */
/**
 * Models per brain provider (the brain runs on the one AI service the owner connected).
 * `brain` reasons and calls tools; `fast` drafts, summarises and classifies. Overridable in
 * Settings → Models. OpenAI ids are from the owner's live model list (2026-11-25).
 */
export const MODEL = {
  /** The drafter per provider (drafts the owner reviews): gpt-oss:120b measured best on Ollama. */
  drafter: { ollama: 'gpt-oss:120b' },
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

/** Realtime. */
export const STREAM = {
  keepAliveMs: 15 * MS.second,
  eventsRetentionMs: 7 * MS.day,
  publicPollMs: 20 * MS.second,
} as const;

export const HTTP = {
  bodyLimitBytes: 1024 * 1024,
} as const;

/** TypeSafe Jev. */
export const JEV = {
  model: 'jev-latest',
  noulYes: 0.7,
  noulNo: 0.3,
  concurrency: 4,
} as const;

/** Pinecone 2026-07 API. */
export const PINECONE = {
  apiVersion: '2026-07',
  upsertBatch: 96,
  /** The integrated (Records API) index the installer creates; D25 picked it after the probe. */
  memoryIndex: 'rusuban-memory-legacy',
  /** Its embedded text field (field_map text → chunk_text). */
  textField: 'chunk_text',
} as const;

/** ElevenLabs calls. */
export const CALL = {
  maxDurationSeconds: 300,
  ringingTimeoutSeconds: 45,
  statusPollMs: 3 * MS.second,
} as const;

/** Browserbase sessions. Free plan: 15 min per session, no keepAlive. */
export const BROWSER = {
  sessionTimeoutSeconds: 900,
} as const;

/** Push. */
export const PUSH = {
  receiptCheckAfterMs: 15 * MS.minute,
} as const;

/** The workshop Sprite: code tasks and mini-app builds. */
export const WORKSHOP = {
  /** A whole job, from the repo arriving to the diff leaving. */
  jobTimeoutMs: 25 * MS.minute,
  /** Dependency install before the coding agent starts (scripts off). */
  installTimeoutMs: 4 * MS.minute,
  /** Ctrl+C first, then a hard stop this long after. */
  cancelGraceMs: 10 * MS.second,
  /** Device-code sign-in: the code OpenAI shows is valid this long. */
  loginTtlMs: 15 * MS.minute,
  maxRepoBytes: 60 * 1024 * 1024,
  maxDiffBytes: 1024 * 1024,
  maxFileBytes: 2 * 1024 * 1024,
  maxChangedBytes: 25 * 1024 * 1024,
  maxChangedFiles: 300,
  /** A mini-app is one self-contained HTML file. */
  maxAppBytes: 400 * 1024,
  /** Lines of command output kept per step. */
  outputTailChars: 4_000,
  /** Finished jobs kept on the workshop disk. */
  keepJobs: 20,
} as const;

/** Code tasks and mini-apps on the agent side. */
export const CODE = {
  /** Repos the owner can pick from (most recently pushed first). */
  repoListLimit: 100,
  /** Repos the agent may work on at once. */
  maxPickedRepos: 30,
  /** The branch prefix for pull requests Rusuban opens. */
  branchPrefix: 'rusuban/',
  /** Blob uploads in parallel when publishing a pull request. */
  blobConcurrency: 4,
  /** Rows a mini-app's data snapshot may carry per dataset. */
  appRowLimit: 500,
} as const;

/**
 * Usage. Model spend is an estimate from the provider's published standard prices
 * (USD per million tokens, checked 2026-11-26 on openai.com/api/pricing); models without a price
 * here are counted in tokens only. Every other service is counted in its own units.
 */
export const USAGE = {
  pricesPerMTok: {
    'gpt-5.5': { input: 5, cachedInput: 0.5, output: 30 },
    'gpt-5.4-mini': { input: 0.75, cachedInput: 0.075, output: 4.5 },
  } as Record<string, { input: number; cachedInput: number; output: number }>,
  /** Background work skipped at the limit tries again after this long. */
  pausedRetryMs: MS.hour,
} as const;

/** Routines. */
export const ROUTINES = {
  /** Owner-set check intervals stay inside these bounds. */
  minEveryMinutes: 5,
  maxEveryMinutes: 24 * 60,
  /** History rows kept per routine. */
  historyKept: 30,
  /** A switched-off check looks again this often (switching it on runs it at once). */
  offRetryMs: 6 * MS.hour,
  maxTitle: 80,
  maxPrompt: 1_000,
  /** Held pushes released at the end of quiet hours (more than this become one summary). */
  heldPushesShown: 3,
  heldPushesKept: 30,
} as const;

/** Rewind. */
export const REWIND = {
  /** Box folder holding rewind manifests. */
  folder: 'Rewind',
  /** Checkpoints shown on the Agent page. */
  shown: 5,
  /** The answer goes back to the app before the restore restarts the Sprite. */
  restoreDelayMs: 1_500,
  /** At boot, how long sends wait for the manifest check before overdue ones are held. */
  bootCheckTimeoutMs: 30_000,
} as const;

/** The visitor lane: mail from strangers to Rusuban's own address. */
export const VISITORS = {
  /** Mails a day one visitor may send before their mail is only filed (no triage, no draft). */
  perSenderPerDay: 3,
  /** Visitor mails a day in all. */
  perDay: 30,
  batch: 5,
  maxReplyChars: 1_200,
  maxReplyTokens: 400,
} as const;

/** The agent's own thread: where it tells the owner what it noticed, started and finished. */
export const AGENT_THREAD = {
  id: 'agent',
  title: 'Rusuban',
  /** Background preparation runs for needs-you items, at most this many a day. */
  prepPerDay: 12,
  /** A note is one or two short sentences. */
  maxNoteChars: 280,
} as const;

/** What a note offers to do next (fixed words; the app maps each to a screen or a starter). */
export const NOTE_ACTIONS = [
  'open',
  'reply',
  'ask',
  'remind',
  'research',
  'watch',
  'call',
  'schedule',
  'done',
] as const;
export type NoteAction = (typeof NOTE_ACTIONS)[number];

/** What a note is about. */
export const NOTE_KINDS = [
  'item',
  'brief',
  'money',
  'watcher',
  'errand',
  'call',
  'code',
  'app',
  'routine',
  'research',
  'welcome',
] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
