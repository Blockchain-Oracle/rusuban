import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Brand logos for the services notes and Inbox rows are about (GitHub, Coinbase, Notion…), from
 * Composio's public logo CDN, cached on the agent's disk. The app asks the agent (an
 * authenticated request) so no third party learns which services the owner hears from.
 * Composio answers unknown names with a placeholder; that placeholder counts as "no logo".
 */

const CDN = 'https://logos.composio.dev/api/';
const SLUG = /^[a-z0-9-]{2,40}$/;
const PLACEHOLDER_PROBE = 'zz-no-such-brand-rusuban';
const TIMEOUT_MS = 8_000;

let placeholder: Promise<string | null> | null = null;
const missing = new Set<string>();

const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function fetchSvg(slug: string): Promise<Buffer | null> {
  const res = await fetch(CDN + slug, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('svg')) return null;
  return Buffer.from(await res.arrayBuffer());
}

/** The logo as SVG bytes, or null when Composio has none for this name. */
export async function brandLogo(dataDir: string, slug: string): Promise<Buffer | null> {
  if (!SLUG.test(slug) || missing.has(slug)) return null;
  const dir = join(dataDir, 'logos');
  const file = join(dir, `${slug}.svg`);
  try {
    return await readFile(file);
  } catch {
    // not cached yet
  }
  placeholder ??= fetchSvg(PLACEHOLDER_PROBE)
    .then((b) => (b ? hash(b) : null))
    .catch(() => null);
  const svg = await fetchSvg(slug).catch(() => null);
  if (!svg || hash(svg) === (await placeholder)) {
    missing.add(slug);
    return null;
  }
  await mkdir(dir, { recursive: true });
  await writeFile(file, svg);
  return svg;
}
