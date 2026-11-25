import { homedir } from 'node:os';
import { join } from 'node:path';
import { SPRITE } from '@rusuban/shared';
import { z } from 'zod';

/** Workshop configuration from the environment (workshop.env, written by the installer). */
const schema = z.object({
  PORT: z.coerce.number().int().positive().default(SPRITE.httpPort),
  /**
   * The request-signing secret shared with the agent: the one secret on this Sprite (PLAN §2.1).
   * Without it every route except /health answers 503.
   */
  WORKSHOP_SECRET: z
    .string()
    .optional()
    .transform((v) => (v && v.length >= 32 ? v : undefined)),
  DATA_DIR: z.string().default(join(homedir(), 'rusuban', 'workshop')),
  RUSUBAN_VERSION: z.string().default('dev'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}

/** Where everything lives on the workshop disk. */
export function pathsFor(config: Config) {
  return {
    /** Codex's own home: our config.toml and the ChatGPT sign-in, never the image's. */
    codexHome: join(config.DATA_DIR, 'codex'),
    /** Claude Code's config dir: empty, so the image's bypassPermissions setting never applies. */
    claudeHome: join(config.DATA_DIR, 'claude'),
    jobs: join(config.DATA_DIR, 'jobs'),
    work: join(config.DATA_DIR, 'work'),
    uploads: join(config.DATA_DIR, 'uploads'),
  };
}

export type Paths = ReturnType<typeof pathsFor>;
