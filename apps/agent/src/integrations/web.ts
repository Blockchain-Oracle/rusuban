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

/** Only http(s) pages on public hosts; the agent never fetches its own or private addresses. */
export function safeUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const h = u.hostname;
    if (
      h === 'localhost' ||
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      /^(\d+\.){3}\d+$/.test(h) ||
      h.includes(':')
    )
      return null;
    return u;
  } catch {
    return null;
  }
}
