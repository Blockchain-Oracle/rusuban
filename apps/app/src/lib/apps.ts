import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { openBrowserAsync } from 'expo-web-browser';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { api } from '@/lib/api';
import { rememberApp } from '@/lib/app-logos';
import { queryClient } from '@/lib/query';
import { useAgent } from '@/lib/session';
import { SITE_URL } from '@/lib/site';

/**
 * Apps from Composio's catalogue: what's connected, browsing and searching the catalogue, and
 * connecting one (its own sign-in page opens; this device then watches the agent until the
 * account is live). Server events ("apps") refresh all of it on every device.
 */

export type AppState =
  | 'connected'
  | 'linking'
  | 'failed'
  | 'built_in'
  | 'via_sprites'
  | 'available'
  | 'needs_key'
  | 'needs_own_app';

export interface CatalogApp {
  slug: string;
  name: string;
  logo: string | null;
  description: string;
  categories: string[];
  auth: 'oauth' | 'none' | 'api_key' | 'own_app';
  tools: number;
  state: AppState;
}

export interface LinkedApp {
  slug: string;
  name: string;
  logo: string | null;
  status: 'linking' | 'active' | 'failed' | 'expired' | 'removed';
  statusReason: string | null;
  categories: string[];
  startedAt: number;
  connectedAt: number | null;
  redirectUrl: string | null;
  feed: {
    watches: string | null;
    lastAt: number | null;
    error: string | null;
    none: boolean;
  } | null;
  items: number;
}

export interface AppCategory {
  id: string;
  name: string;
}

/** What a refused link means, in words the owner can act on. */
export const REFUSED: Record<string, string> = {
  unknown_app: 'That app isn’t in the catalogue any more.',
  not_permitted: 'Rusuban keeps this kind of app to itself (money, memory or general tools).',
  built_in: 'Already connected: it’s under Connections.',
  via_sprites: 'Already connected through its Sprites connector.',
  needs_key: 'This app signs in with its own key, which isn’t one tap yet.',
  needs_own_app: 'This app needs its own sign-in set up first, which isn’t one tap yet.',
  limit: 'You’ve connected as many apps as this agent allows. Disconnect one first.',
  composio_not_connected: 'Your agent has no Composio connector, so apps can’t be added.',
};

const refresh = () => queryClient.invalidateQueries({ queryKey: ['apps'] });

export function useApps() {
  const agent = useAgent();
  const q = useQuery({
    queryKey: ['apps', 'mine'],
    queryFn: () =>
      api<{ items: LinkedApp[]; limit: number; categories: AppCategory[] }>(agent, '/api/apps'),
  });
  useEffect(() => {
    for (const a of q.data?.items ?? []) rememberApp(a);
  }, [q.data]);
  return q;
}

export function useCatalog(search: string, category: string | null) {
  const agent = useAgent();
  const q = useInfiniteQuery({
    queryKey: ['apps', 'catalog', search, category],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (category) params.set('category', category);
      if (pageParam) params.set('cursor', pageParam);
      return api<{ items: CatalogApp[]; nextCursor: string | null; total: number }>(
        agent,
        `/api/apps/catalog?${params}`,
        { signal },
      );
    },
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    for (const p of q.data?.pages ?? []) for (const a of p.items) rememberApp(a);
  }, [q.data]);
  return q;
}

/** While an app is linking, ask the agent every few seconds (it asks Composio). */
export function useAppStatus(slug: string | null) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['apps', 'status', slug],
    queryFn: async () => {
      const r = await api<{ app: LinkedApp }>(agent, `/api/apps/${slug}`);
      if (r.app.status !== 'linking') void refresh();
      return r.app;
    },
    enabled: Boolean(slug),
    refetchInterval: (q) => (q.state.data && q.state.data.status !== 'linking' ? false : 2500),
  });
}

/** Where the browser lands after signing in: the site's page that says "go back to Rusuban". */
function callbackFor(slug: string): string | undefined {
  if (!SITE_URL) return undefined;
  return `${SITE_URL}/connected?app=${encodeURIComponent(slug)}`;
}

/**
 * Opens an app's sign-in page. On the web the tab is opened during the tap itself (browsers block
 * tabs opened later) and pointed at the page once the agent has made the link.
 */
export function signInOpener(): { go: (url: string) => void; close: () => void } {
  if (Platform.OS !== 'web') return { go: (url) => void openBrowserAsync(url), close: () => {} };
  const win = window.open('', '_blank');
  return {
    go: (url) => {
      if (win && !win.closed) {
        win.opener = null;
        win.location.href = url;
      } else window.open(url, '_blank', 'noopener');
    },
    close: () => win?.close(),
  };
}

export function useConnectApp() {
  const agent = useAgent();
  return useMutation({
    /** A slug connects it; `{ slug, reconnect: true }` signs in again even if it says connected. */
    mutationFn: (a: string | { slug: string; reconnect?: boolean }) => {
      const { slug, reconnect } = typeof a === 'string' ? { slug: a, reconnect: false } : a;
      return api<{ app: LinkedApp }>(agent, `/api/apps/${slug}/link`, {
        method: 'POST',
        body: { callback: callbackFor(slug), ...(reconnect ? { reconnect: true } : {}) },
      });
    },
    onSettled: () => void refresh(),
  });
}

export function useAppAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: { slug: string; action: 'check' | 'cancel' | 'disconnect' }) =>
      api<{
        made?: number;
        items?: number;
        memories?: number;
        notes?: number;
        composio?: 'deleted' | 'retrying';
      }>(agent, `/api/apps/${a.slug}/${a.action}`, {
        method: 'POST',
        body: a.action === 'disconnect' ? { confirm: a.slug } : {},
      }),
    onSettled: () => void refresh(),
  });
}
