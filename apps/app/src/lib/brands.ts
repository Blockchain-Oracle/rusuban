import { useQuery } from '@tanstack/react-query';
import { type Item, SOURCE_LOGO } from '@/lib/items';
import { LOGOS } from '@/lib/logos';
import { useAgent } from '@/lib/session';

/**
 * The service an item is about, not the channel it came through: an email from GitHub is about
 * GitHub, a Box login alert is about Box, a watched page is about its website. Inbox filters and
 * every row and note use this, so "Gmail" never stands in for the services in your mail.
 */
export interface Brand {
  /** Stable key for grouping (root domain, or the source for direct app items). */
  key: string;
  name: string;
  /** Logo slug: a file in packages/brand/logos, or a Composio logo name. */
  slug: string;
}

/** Second-level labels that sit under a country code (example.co.uk, example.com.ng). */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu']);
/** Domains whose logo has another name. */
const SLUG_FOR: Record<string, string> = {
  x: 'twitter',
  twitter: 'twitter',
  googlemail: 'gmail',
  youtube: 'youtube',
  linkedin: 'linkedin',
};

export function rootOf(host: string): string {
  const parts = host
    .toLowerCase()
    .replace(/^www\./, '')
    .split('.')
    .filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const second = parts[parts.length - 2] ?? '';
  const keep = SECOND_LEVEL.has(second) && (parts[parts.length - 1]?.length ?? 0) === 2 ? 3 : 2;
  return parts.slice(-keep).join('.');
}

const label = (root: string) => root.split('.')[0] ?? root;
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export function brandOf(item: Item): Brand {
  // Items that come straight from an app (a calendar invite, a Slack mention) are that app.
  if (item.source !== 'gmail' && item.source !== 'agentmail' && item.source !== 'watcher') {
    const logo = SOURCE_LOGO[item.source];
    return { key: item.source, name: logo.name, slug: logo.slug };
  }
  const host =
    item.source === 'watcher' ? hostOf(item.url) : (item.senderAddress?.split('@')[1] ?? null);
  if (!host) {
    const logo = SOURCE_LOGO[item.source];
    return { key: item.source, name: item.sender ?? logo.name, slug: logo.slug };
  }
  const root = rootOf(host);
  const base = label(root);
  const name =
    item.source === 'watcher'
      ? root
      : // A sender name like "Google" or "Coinbase"; long personal names fall back to the domain.
        item.sender && item.sender.length <= 24
        ? item.sender.replace(/\s+(team|support|notifications?|no-?reply)$/i, '')
        : titleCase(base);
  return { key: root, name, slug: SLUG_FOR[base] ?? base };
}

/** A note's brand from the domain it carries (older notes without one use their source logo). */
export function brandFromDomain(domain: string, name?: string): Brand {
  const root = rootOf(domain);
  const base = label(root);
  return { key: root, name: name || titleCase(base), slug: SLUG_FOR[base] ?? base };
}

/** Groups items by brand, most items first, for filter chips. */
export function brandsIn(items: Item[]): (Brand & { count: number })[] {
  const by = new Map<string, Brand & { count: number }>();
  for (const i of items) {
    const b = brandOf(i);
    const had = by.get(b.key);
    if (had) had.count += 1;
    else by.set(b.key, { ...b, count: 1 });
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * A logo the agent fetched and cached (Composio's CDN), as a data URL the web app's policy allows.
 * Null while loading or when there is none (the caller draws a monogram).
 */
export function useBrandLogo(slug: string) {
  const agent = useAgent();
  const local = LOGOS[slug];
  return useQuery({
    queryKey: ['brand-logo', agent.url, slug],
    enabled: !local && /^[a-z0-9-]{2,40}$/.test(slug),
    // A logo never changes; "none" (or a failed fetch) is asked again after an hour.
    staleTime: (q) => (q.state.data ? Number.POSITIVE_INFINITY : 60 * 60_000),
    gcTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: async () => {
      const res = await fetch(`${agent.url}/api/brand-logo/${slug}`, {
        headers: { authorization: `Bearer ${agent.token}` },
      });
      if (!res.ok) return null;
      const svg = await res.text();
      return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    },
  });
}
