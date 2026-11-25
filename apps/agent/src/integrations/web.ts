import type { GatewayClient } from '@rusuban/sprites';

/**
 * Web search and page reading through Sprites connectors (PLAN S07, §2.8.16): Exa searches and
 * Firecrawl reads; when either connector isn't on, Browserbase's own Search and Fetch stand in.
 * Paths are the ones each connector forwards (probe 2026-11-25: Exa `/search`, Firecrawl
 * `/v2/scrape`). Everything returned is someone else's text: callers wrap it as untrusted.
 */

export interface SearchHit {
  title: string;
  url: string;
  published?: string | null;
  snippet?: string | null;
}

export interface Page {
  url: string;
  title: string | null;
  markdown: string;
  status?: number | null;
}

const READ_TIMEOUT_MS = 60_000;

export async function webSearch(gw: GatewayClient, query: string, n = 6): Promise<SearchHit[]> {
  if (gw.has('exa')) {
    const r = await gw.json<{
      results?: { title?: string; url: string; publishedDate?: string; text?: string }[];
    }>('exa', '/search', {
      method: 'POST',
      retries: 1,
      body: JSON.stringify({ query, numResults: n, type: 'auto' }),
    });
    return (r.results ?? []).map((x) => ({
      title: x.title ?? x.url,
      url: x.url,
      published: x.publishedDate ?? null,
      snippet: x.text?.slice(0, 300) ?? null,
    }));
  }
  if (gw.has('browserbase')) {
    const r = await gw.json<{ results?: { title?: string; url: string }[] }>(
      'browserbase',
      '/v1/search',
      { method: 'POST', retries: 1, body: JSON.stringify({ query, numResults: n }) },
    );
    return (r.results ?? []).map((x) => ({ title: x.title ?? x.url, url: x.url }));
  }
  throw new Error('No search connector (Exa or Browserbase) is on for this Sprite');
}

/** Reads a page as markdown. `fresh` skips Firecrawl's cache (watchers need today's price). */
export async function readPage(gw: GatewayClient, url: string, fresh = false): Promise<Page> {
  if (gw.has('firecrawl')) {
    const r = await gw.json<{
      success?: boolean;
      data?: {
        markdown?: string;
        metadata?: { title?: string; sourceURL?: string; statusCode?: number };
      };
      error?: string;
    }>('firecrawl', '/v2/scrape', {
      method: 'POST',
      retries: 1,
      timeoutMs: READ_TIMEOUT_MS,
      body: JSON.stringify({
        url,
        formats: ['markdown'],
        onlyMainContent: true,
        ...(fresh ? { maxAge: 0 } : {}),
      }),
    });
    if (r.success === false) throw new Error(r.error ?? 'the page could not be read');
    return {
      url: r.data?.metadata?.sourceURL ?? url,
      title: r.data?.metadata?.title ?? null,
      markdown: r.data?.markdown ?? '',
      status: r.data?.metadata?.statusCode ?? null,
    };
  }
  if (gw.has('browserbase')) {
    const r = await gw.json<{ content?: string; title?: string; statusCode?: number }>(
      'browserbase',
      '/v1/fetch',
      {
        method: 'POST',
        retries: 1,
        timeoutMs: READ_TIMEOUT_MS,
        body: JSON.stringify({ url, format: 'markdown', allowRedirects: true }),
      },
    );
    return { url, title: r.title ?? null, markdown: r.content ?? '', status: r.statusCode ?? null };
  }
  throw new Error('No page reader (Firecrawl or Browserbase) is on for this Sprite');
}

/** Only http(s) pages on public host names; never the agent's own or private addresses. */
export function safeUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    const h = u.hostname.toLowerCase().replace(/\.$/, '');
    if (
      !h.includes('.') ||
      h === 'localhost' ||
      h.endsWith('.localhost') ||
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      h.endsWith('.arpa') ||
      /^(\d+\.){3}\d+$/.test(h) ||
      h.includes(':') ||
      h.startsWith('[')
    )
      return null;
    u.hostname = h;
    return u;
  } catch {
    return null;
  }
}

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^198\.1[89]\./,
];

/**
 * The name must also resolve only to public addresses (a public name pointing at 10.0.0.1 is
 * refused). The fetch itself happens at Firecrawl or Browserbase; this keeps the agent from ever
 * asking for an internal page (Codex S07 #6).
 */
export async function publicPage(raw: string): Promise<URL | null> {
  const u = safeUrl(raw);
  if (!u) return null;
  try {
    const { lookup } = await import('node:dns/promises');
    const addrs = await lookup(u.hostname, { all: true });
    const bad = addrs.some(
      (a) =>
        (a.family === 4 && PRIVATE_V4.some((r) => r.test(a.address))) ||
        (a.family === 6 &&
          /^(::1?$|fc|fd|fe80|::ffff:(10|127|169\.254|192\.168)\.)/i.test(a.address)),
    );
    return addrs.length && !bad ? u : null;
  } catch {
    return null;
  }
}
