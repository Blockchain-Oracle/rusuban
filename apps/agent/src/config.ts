import { SPRITE } from '@rusuban/shared';
import { z } from 'zod';

/** Process configuration from the environment, validated once at boot. */
const schema = z.object({
  PORT: z.coerce.number().int().positive().default(SPRITE.httpPort),
  /** The agent's own public URL (signature checks compare against this, never the proxied URL). */
  PUBLIC_URL: z.string().url().optional(),
  /** Where SQLite and agent files live on the Sprite disk. */
  DATA_DIR: z.string().default('./.data'),
  /** Comma-separated web origins allowed by CORS (the web app and landing site). */
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:8081')
    .transform((s) =>
      s
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),
  RUSUBAN_VERSION: z.string().default('dev'),
  /** Which AI service runs the brain, chosen at setup. Empty until one is connected. */
  BRAIN_PROVIDER: z
    .enum(['ollama', 'gemini', 'anthropic', 'openai', ''])
    .default('')
    .transform((v) => v || undefined),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  /** Composio user and connected-account ids (not secrets), written by the installer. */
  COMPOSIO_USER_ID: z.string().default('rusuban-owner'),
  COMPOSIO_ACCOUNTS: z
    .string()
    .default('')
    .transform(
      (s) =>
        Object.fromEntries(
          s
            .split(',')
            .map((pair) => pair.split('=').map((x) => x.trim()))
            .filter((p): p is [string, string] => p.length === 2 && Boolean(p[0]) && Boolean(p[1])),
        ) as Partial<Record<'gmail' | 'googlecalendar' | 'googledrive', string>>,
    ),
  /** The owner's timezone (IANA name); the installer writes the Mac's own zone. */
  OWNER_TIMEZONE: z.string().default('UTC'),
  /**
   * QStash signing keys: verify-only secrets, the one kind of secret kept on the Sprite
   *. Written to secrets.env by the installer's qstash step.
   */
  QSTASH_CURRENT_SIGNING_KEY: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  QSTASH_NEXT_SIGNING_KEY: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  /** `cloud`: a workspace the Rusuban Cloud hub runs (see core/mode.ts); otherwise the owner's own. */
  MODE: z.enum(['own', 'cloud']).default('own'),
  /** Cloud workspaces: id, trial or kept, and when a trial ends (epoch ms). */
  WORKSPACE_ID: z.string().optional(),
  WORKSPACE_KIND: z.enum(['trial', 'kept']).optional(),
  TRIAL_ENDS_AT: z.coerce.number().optional(),
  /** The try inbox and this workspace's subject code (mail with it in the subject lands here). */
  TRY_INBOX: z.string().optional(),
  TRY_CODE: z.string().optional(),
  /** Monthly AI spend cap in USD a Cloud workspace starts with. */
  CAP_MONTHLY_USD: z.coerce.number().optional(),
  /**
   * The secret the hub signs its calls with (sign-in tokens, mail, ticks), and the hub's URL
   * (the owner's agent passes its 5-minute tick on, so Cloud wakes with it).
   */
  HUB_SECRET: z
    .string()
    .optional()
    .transform((v) => (v && v.length >= 32 ? v : undefined)),
  HUB_URL: z
    .string()
    .url()
    .optional()
    .transform((v) => (v ? v.replace(/\/+$/, '') : undefined)),
  /** The workshop's public URL and the request-signing secret it shares with the agent. */
  WORKSHOP_URL: z
    .string()
    .url()
    .optional()
    .transform((v) => (v ? v.replace(/\/+$/, '') : undefined)),
  WORKSHOP_SECRET: z
    .string()
    .optional()
    .transform((v) => (v && v.length >= 32 ? v : undefined)),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}
