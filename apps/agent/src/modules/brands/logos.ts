import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MS } from '@rusuban/shared';
import { clock } from '../../core/clock.ts';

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
/** A logo is a small SVG; anything bigger is not one. */
const MAX_BYTES = 256 * 1024;
/** Logos kept on disk; past this, new ones are served but not cached. */
const MAX_CACHED = 600;
/** "No logo" is remembered for a day; a timeout or a server error is not remembered at all. */
const MISSING_FOR_MS = MS.day;

let placeholder: Promise<string | null> | null = null;
const missing = new Map<string, number>();
const inflight = new Map<string, Promise<Buffer | null>>();
let cachedCount: number | null = null;

const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** 'none' when the CDN says there is no such logo; throws on a timeout or server error. */
async function fetchSvg(slug: string): Promise<Buffer | 'none'> {
  const res = await fetch(CDN + slug, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status >= 500) throw new Error(`logo cdn ${res.status}`);
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('svg')) return 'none';
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) return 'none';
  const body = Buffer.from(await res.arrayBuffer());
  return body.length > MAX_BYTES ? 'none' : body;
}

/** The hash of Composio's placeholder, or null while it can't be learned (then nothing is cached). */
async function placeholderHash(): Promise<string | null> {
  placeholder ??= fetchSvg(PLACEHOLDER_PROBE)
    .then((b) => (b === 'none' ? null : hash(b)))
    .catch(() => null);
  const h = await placeholder;
  if (!h) placeholder = null; // try again next time
  return h;
}

async function load(dataDir: string, slug: string): Promise<Buffer | null> {
  const dir = join(dataDir, 'logos');
  const file = join(dir, `${slug}.svg`);
  try {
    return await readFile(file);
  } catch {
    // not cached yet
  }
  const ph = await placeholderHash();
  let svg: Buffer | 'none';
  try {
    svg = await fetchSvg(slug);
  } catch {
    return null; // a slow or failing CDN: no logo now, ask again later
  }
  if (svg === 'none' || (ph && hash(svg) === ph)) {
    missing.set(slug, clock.now() + MISSING_FOR_MS);
    return null;
  }
  // Without the placeholder's hash we can't tell a real logo from it: serve, don't keep.
  if (!ph) return svg;
  await mkdir(dir, { recursive: true });
  cachedCount ??= (await readdir(dir)).length;
  if (cachedCount < MAX_CACHED) {
    await writeFile(file, svg);
    cachedCount++;
  }
  return svg;
}

/** The logo as SVG bytes, or null when Composio has none for this name (or can't say now). */
export async function brandLogo(dataDir: string, slug: string): Promise<Buffer | null> {
  if (!SLUG.test(slug)) return null;
  const until = missing.get(slug);
  if (until && until > clock.now()) return null;
  if (until) missing.delete(slug);
  // One fetch per name at a time, however many rows ask for it.
  const running = inflight.get(slug);
  if (running) return running;
  const p = load(dataDir, slug).finally(() => inflight.delete(slug));
  inflight.set(slug, p);
  return p;
}
