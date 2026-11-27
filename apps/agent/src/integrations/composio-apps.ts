import { APPS } from '@rusuban/shared';
import type { GatewayClient } from '@rusuban/sprites';
import { z } from 'zod';
import { clock } from '../core/clock.ts';

/**
 * Composio's app catalogue and account linking, over REST through the gateway's "composio"
 * connector (its policy allows /toolkits*, /tools*, /auth_configs* and /connected_accounts*).
 * No SDK and no key here: the connector holds the key. Shapes were read live on 27 Nov 2026:
 * categories are {id, name}, `deprecated` is an object carrying an id (not a flag), tools carry
 * Composio's hints (readOnlyHint, createHint, updateHint, destructiveHint) in `tags`.
 */

const BASE = '/api/v3.1';

/** How an app signs in: one tap (Composio's own OAuth app, or no sign-in at all), or not here. */
export type AppAuth = 'oauth' | 'none' | 'api_key' | 'own_app';

export interface CatalogEntry {
  slug: string;
  name: string;
  logo: string | null;
  description: string;
  categories: string[];
  auth: AppAuth;
  tools: number;
  version: string | null;
}

export interface CatalogPage {
  items: CatalogEntry[];
  nextCursor: string | null;
  total: number;
}

const category = z.union([
  z.string(),
  z.looseObject({ id: z.string().optional(), name: z.string().optional() }),
]);
const toolkitSchema = z.looseObject({
  slug: z.string().min(1),
  name: z.string().min(1),
  auth_schemes: z.array(z.string()).nullish(),
  /** The single-toolkit route lists sign-in modes here instead of in auth_schemes. */
  auth_config_details: z.array(z.looseObject({ mode: z.string() })).nullish(),
  composio_managed_auth_schemes: z.array(z.string()).nullish(),
  no_auth: z.boolean().nullish(),
  is_local_toolkit: z.boolean().nullish(),
  meta: z
    .looseObject({
      description: z.string().nullish(),
      logo: z.string().nullish(),
      categories: z.array(category).nullish(),
      tools_count: z.number().nullish(),
      version: z.string().nullish(),
    })
    .nullish(),
});
const pageSchema = z.looseObject({
  items: z.array(z.unknown()),
  next_cursor: z.string().nullish(),
  total_items: z.number().nullish(),
});

export function authOf(t: z.infer<typeof toolkitSchema>): AppAuth {
  const schemes = [...(t.auth_schemes ?? []), ...(t.auth_config_details ?? []).map((d) => d.mode)];
  if (t.no_auth || schemes.includes('NO_AUTH')) return 'none';
  if ((t.composio_managed_auth_schemes ?? []).some((s) => /^OAUTH/i.test(s))) return 'oauth';
  if (schemes.some((s) => /API_KEY|BEARER|BASIC/i.test(s))) return 'api_key';
  return 'own_app';
}

export function entryOf(raw: unknown): CatalogEntry | null {
  const parsed = toolkitSchema.safeParse(raw);
  if (!parsed.success || parsed.data.is_local_toolkit) return null;
  const t = parsed.data;
  const logo = t.meta?.logo ?? null;
  return {
    slug: t.slug,
    name: t.name,
    logo: logo && /^https:\/\//.test(logo) ? logo : null,
    description: (t.meta?.description ?? '').trim(),
    categories: (t.meta?.categories ?? [])
      .map((c) => (typeof c === 'string' ? c : (c.name ?? c.id ?? '')))
      .filter(Boolean),
    auth: authOf(t),
    tools: t.meta?.tools_count ?? 0,
    version: t.meta?.version ?? null,
  };
}

// ── Cache (catalogue pages and tool lists are the same for everyone, for an hour) ─────────────

const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && clock.now() - hit.at < APPS.cacheMs) return hit.value as T;
  const value = await load();
  cache.set(key, { at: clock.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value as string);
  return value;
}

export async function catalogPage(
  gw: GatewayClient,
  q: { search?: string; cursor?: string | null; category?: string },
): Promise<CatalogPage> {
  const params = new URLSearchParams({
    limit: String(APPS.pageSize),
    sort_by: 'usage',
    include_deprecated: 'false',
  });
  const search = q.search?.trim();
  if (search) params.set('search', search);
  if (q.category) params.set('category', q.category);
  if (q.cursor) params.set('cursor', q.cursor);
  return cached(`page:${params}`, async () => {
    const res = pageSchema.parse(
      await gw.json(`composio`, `${BASE}/toolkits?${params}`, { retries: 1 }),
    );
    const items = res.items.map(entryOf).filter((e): e is CatalogEntry => e !== null);
    return { items, nextCursor: res.next_cursor ?? null, total: res.total_items ?? items.length };
  });
}

export async function toolkitEntry(gw: GatewayClient, slug: string): Promise<CatalogEntry | null> {
  return cached(`toolkit:${slug}`, async () => {
    try {
      return entryOf(
        await gw.json('composio', `${BASE}/toolkits/${encodeURIComponent(slug)}`, { retries: 1 }),
      );
    } catch {
      return null;
    }
  });
}

// ── Linking an account ──────────────────────────────────────────────────────────────────────

const listOf = <T>(schema: z.ZodType<T>) => z.looseObject({ items: z.array(schema).default([]) });

/** The project's Composio-managed sign-in for a toolkit, made once and reused by everyone. */
export async function ensureAuthConfig(gw: GatewayClient, slug: string): Promise<string> {
  const found = listOf(
    z.looseObject({
      id: z.string(),
      is_composio_managed: z.boolean().nullish(),
      status: z.string().nullish(),
    }),
  ).parse(
    await gw.json(
      'composio',
      `${BASE}/auth_configs?toolkit_slug=${encodeURIComponent(slug)}&limit=50`,
      {
        retries: 1,
      },
    ),
  );
  const usable = found.items.find(
    (a) => a.is_composio_managed !== false && a.status !== 'DISABLED',
  );
  if (usable) return usable.id;
  const created = z
    .looseObject({
      auth_config: z.looseObject({ id: z.string() }).optional(),
      id: z.string().optional(),
    })
    .parse(
      await gw.json('composio', `${BASE}/auth_configs`, {
        method: 'POST',
        body: JSON.stringify({
          toolkit: { slug },
          auth_config: { type: 'use_composio_managed_auth' },
        }),
        retries: 0,
      }),
    );
  const id = created.auth_config?.id ?? created.id;
  if (!id) throw new Error(`Composio made no sign-in for ${slug}`);
  return id;
}

export interface Link {
  accountId: string;
  redirectUrl: string;
}

export async function linkAccount(
  gw: GatewayClient,
  a: { authConfigId: string; userId: string; callbackUrl?: string },
): Promise<Link> {
  const res = z.looseObject({ redirect_url: z.string(), connected_account_id: z.string() }).parse(
    await gw.json('composio', `${BASE}/connected_accounts/link`, {
      method: 'POST',
      body: JSON.stringify({
        auth_config_id: a.authConfigId,
        user_id: a.userId,
        ...(a.callbackUrl ? { callback_url: a.callbackUrl } : {}),
      }),
      retries: 0,
    }),
  );
  return { accountId: res.connected_account_id, redirectUrl: res.redirect_url };
}

/** Composio's account states; ACTIVE is usable, the rest of STOPPED are final. */
export type AccountStatus =
  | 'INITIALIZING'
  | 'INITIATED'
  | 'ACTIVE'
  | 'FAILED'
  | 'EXPIRED'
  | 'INACTIVE'
  | 'REVOKED';
export const STOPPED = new Set<string>(['FAILED', 'EXPIRED', 'REVOKED']);

export async function accountStatus(
  gw: GatewayClient,
  accountId: string,
): Promise<{
  status: string;
  reason: string | null;
  userId: string | null;
  toolkit: string | null;
}> {
  const res = z
    .looseObject({
      status: z.string(),
      status_reason: z.string().nullish(),
      user_id: z.string().nullish(),
      toolkit: z.looseObject({ slug: z.string() }).nullish(),
    })
    .parse(
      await gw.json('composio', `${BASE}/connected_accounts/${encodeURIComponent(accountId)}`, {
        retries: 1,
      }),
    );
  return {
    status: res.status,
    reason: res.status_reason ?? null,
    userId: res.user_id ?? null,
    toolkit: res.toolkit?.slug ?? null,
  };
}

/** Deletes the account at Composio (its tokens go with it). A missing one counts as deleted. */
export async function deleteAccount(gw: GatewayClient, accountId: string): Promise<void> {
  const res = await gw.fetch(
    'composio',
    `${BASE}/connected_accounts/${encodeURIComponent(accountId)}`,
    {
      method: 'DELETE',
      retries: 0,
    },
  );
  if (!res.ok && res.status !== 404)
    throw new Error(`Composio kept the account (HTTP ${res.status})`);
}

/** A user's accounts, e.g. every account a Cloud workspace linked (to delete them with it). */
export async function accountsOf(gw: GatewayClient, userId: string): Promise<string[]> {
  const res = listOf(z.looseObject({ id: z.string() })).parse(
    await gw.json(
      'composio',
      `${BASE}/connected_accounts?user_ids=${encodeURIComponent(userId)}&limit=100`,
      {
        retries: 1,
      },
    ),
  );
  return res.items.map((a) => a.id);
}

// ── Tools ───────────────────────────────────────────────────────────────────────────────────

export interface AppTool {
  slug: string;
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  input: Record<string, unknown>;
  tags: string[];
  scopes: string[];
}

const toolSchema = z.looseObject({
  slug: z.string(),
  name: z.string().nullish(),
  description: z.string().nullish(),
  input_parameters: z.record(z.string(), z.unknown()).nullish(),
  tags: z.array(z.string()).nullish(),
  scopes: z.array(z.string()).nullish(),
  is_deprecated: z.boolean().nullish(),
});

function toolOf(raw: unknown): AppTool | null {
  const t = toolSchema.safeParse(raw);
  if (!t.success || t.data.is_deprecated) return null;
  return {
    slug: t.data.slug,
    name: t.data.name ?? t.data.slug,
    description: (t.data.description ?? '').replace(/\s+/g, ' ').trim(),
    input: t.data.input_parameters ?? {},
    tags: t.data.tags ?? [],
    scopes: t.data.scopes ?? [],
  };
}

/** The toolkit's tools that fit a request, best first (Composio ranks them). */
export async function findTools(
  gw: GatewayClient,
  q: { toolkit: string; query?: string; limit?: number },
): Promise<AppTool[]> {
  const params = new URLSearchParams({
    toolkit_slug: q.toolkit,
    limit: String(q.limit ?? APPS.findLimit),
  });
  if (q.query?.trim()) params.set('query', q.query.trim());
  return cached(`tools:${params}`, async () => {
    const res = pageSchema.parse(
      await gw.json('composio', `${BASE}/tools?${params}`, { retries: 1 }),
    );
    return res.items.map(toolOf).filter((t): t is AppTool => t !== null);
  });
}

/** One tool by its exact slug, or null when Composio has no such tool. */
export async function getTool(gw: GatewayClient, slug: string): Promise<AppTool | null> {
  return cached(`tool:${slug}`, async () => {
    try {
      return toolOf(
        await gw.json('composio', `${BASE}/tools/${encodeURIComponent(slug)}`, { retries: 1 }),
      );
    } catch {
      return null;
    }
  });
}
