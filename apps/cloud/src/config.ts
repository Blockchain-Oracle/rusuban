import { z } from 'zod';

/** The hub's settings, from hub.env on the Cloud Sprite. */
const schema = z.object({
  PORT: z.coerce.number().int().positive().default(8080),
  /** The Cloud Sprite's public URL; a workspace lives at `${PUBLIC_URL}/w/<id>`. */
  PUBLIC_URL: z
    .string()
    .url()
    .transform((v) => v.replace(/\/+$/, '')),
  /** Where the hub keeps its state and every workspace's folder. */
  DATA_ROOT: z.string().default('/home/sprite/cloud/data'),
  /** The agent bundle each workspace runs (server.mjs with its node_modules). */
  AGENT_DIR: z.string().default('/home/sprite/cloud/agent'),
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:8081')
    .transform((s) =>
      s
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),
  /** The owner's own agent: its address, and the secret its /internal routes accept from here. */
  OWNER_AGENT_URL: z
    .string()
    .url()
    .optional()
    .transform((v) => v?.replace(/\/+$/, '')),
  OWNER_SECRET: z.string().min(32),
  RUSUBAN_VERSION: z.string().default('dev'),
});

export type HubConfig = z.infer<typeof schema>;
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): HubConfig => schema.parse(env);

/** Limits, all in one place. */
export const CLOUD = {
  trialMs: 24 * 60 * 60_000,
  /** Trials one address may start in a day, and trials alive at once across everyone. */
  /** New trials per internet address a day: room for a team or a venue on one network. */
  trialsPerIpPerDay: 10,
  liveTrialsMax: 40,
  /** AI spend each workspace may use in a month (USD). */
  /** AI spend a trial may use (about 50 chat turns on the fast model). */
  trialCapUsd: 2,
  keptCapUsd: 5,
  /** A workspace process stops after this long without a request (it starts again on the next). */
  idleStopMs: 20 * 60_000,
  /** Workspaces that get the tick while their owner is away (and how many may be started for it). */
  tickWithinMs: 24 * 60 * 60_000,
  tickStartsMax: 8,
  /** A ticked workspace stays up this long to do its work before idle stop may end it. */
  tickGraceMs: 5 * 60_000,
  firstPort: 9100,
  readyTimeoutMs: 30_000,
  /** Sign-in and keep codes. */
  codeTtlMs: 10 * 60_000,
  codeTries: 3,
  codesPerEmailPer10Min: 3,
  loginsPerIpPer10Min: 10,
  tryInboxUsername: 'try-rusuban',
  inboxPollMs: 2 * 60_000,
} as const;
