import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Where this install came from: the site that served install.sh (its /connected page is where
 * Composio's Google sign-in returns) and the hosted web app (its origin is allowed by the agent's
 * CORS). A release carries them in site.json; from the repo, RUSUBAN_SITE and RUSUBAN_APP set them.
 */
export interface SiteInfo {
  site: string | null;
  app: string | null;
}

const HTTPS = /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i;
const clean = (v: unknown) =>
  typeof v === 'string' && HTTPS.test(v) ? v.replace(/\/+$/, '') : null;

export function siteInfo(root: string): SiteInfo {
  const file = join(root, 'site.json');
  if (existsSync(file)) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8')) as { site?: unknown; app?: unknown };
      return { site: clean(j.site), app: clean(j.app) };
    } catch {
      // A broken site.json is ignored: the install still works, without these extras.
    }
  }
  return { site: clean(process.env.RUSUBAN_SITE), app: clean(process.env.RUSUBAN_APP) };
}

/** The origin (scheme + host) of an https address, for CORS. */
export function originOf(url: string): string {
  return new URL(url).origin;
}
