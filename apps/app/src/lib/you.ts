import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { queryClient } from './query';
import { useAgent } from './session';

/**
 * The You area: settings, memory, rules, routines, activity, usage,
 * connections, devices, the agent and Rewind, and search. Every list refreshes from the live feed
 * (`routine`, `rule`, `connections`, `activity`, `rewind` events → `['you', …]`).
 */

const refresh = (...key: string[]) => queryClient.invalidateQueries({ queryKey: ['you', ...key] });

// ── Settings ────────────────────────────────────────────────────────────────

export interface Quiet {
  enabled: boolean;
  start: string;
  end: string;
}

export interface Settings {
  name: string | null;
  /** The first name shows on the public live view and in replies to visitors. */
  nameOnLiveView: boolean;
  timezone: string;
  briefTime: string;
  /** The agent prepares the next step on its own for things that need you. */
  prepares: boolean;
  quiet: Quiet;
  provider: string | null;
  providers: string[];
  overrides: Record<string, { brain?: string; fast?: string }>;
  version: string;
}

export function useSettings() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'settings'],
    queryFn: () => api<Settings>(agent, '/api/settings'),
  });
}

export function useSaveSettings() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(agent, '/api/settings', { method: 'PUT', body }),
    onSettled: () => {
      void refresh('settings');
      void refresh('routines');
    },
  });
}

export function useSaveQuiet() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (q: Quiet) => api(agent, '/api/quiet', { method: 'PUT', body: q }),
    onSettled: () => {
      void refresh('settings');
      void refresh('routines');
    },
  });
}

// ── Memory ──────────────────────────────────────────────────────────────────

export interface Memory {
  id: number;
  source: string;
  fact: string;
  createdAt: number;
  offAt: number | null;
  pineconeId: string | null;
  provenance: Record<string, unknown>;
}

export function useMemory(source: string | null, q: string) {
  const agent = useAgent();
  const params = new URLSearchParams();
  if (source) params.set('source', source);
  if (q.trim()) params.set('q', q.trim());
  return useQuery({
    queryKey: ['you', 'memory', source, q.trim()],
    queryFn: () =>
      api<{
        sources: { source: string; count: number; off: number }[];
        pinecone: boolean;
        items: Memory[];
      }>(agent, `/api/memory?${params}`),
    placeholderData: (prev) => prev,
  });
}

export function useMemoryAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (
      a:
        | { action: 'add'; fact: string }
        | { action: 'edit'; id: number; fact: string }
        | { action: 'off'; id: number; off: boolean }
        | { action: 'forget'; id: number }
        | { action: 'forget-source'; source: string },
    ) => {
      switch (a.action) {
        case 'add':
          return api(agent, '/api/memory', { body: { fact: a.fact } });
        case 'edit':
          return api(agent, `/api/memory/${a.id}`, { method: 'PATCH', body: { fact: a.fact } });
        case 'off':
          return api(agent, `/api/memory/${a.id}`, { method: 'PATCH', body: { off: a.off } });
        case 'forget':
          return api(agent, `/api/memory/${a.id}`, { method: 'DELETE' });
        case 'forget-source':
          return api(agent, '/api/memory/forget-source', {
            body: { source: a.source, confirm: a.source },
          });
      }
    },
    onSettled: () => void refresh('memory'),
  });
}

// ── Rules ───────────────────────────────────────────────────────────────────

export interface RuleView {
  id: number;
  kind: string;
  kindTitle: string;
  target: string;
  effect: 'allow' | 'ask' | 'deny' | 'handoff';
  effectText: string;
  createdAt: number;
  basis: string | null;
  conversationId: string | null;
  conversationTitle: string | null;
}

export interface RulesData {
  floor: readonly { id: string; title: string; detail: string }[];
  rules: RuleView[];
  allowances: RuleView[];
  pending: { approvalId: string; kind: string; kindTitle: string; target: string }[];
  kinds: { kind: string; title: string; locked: boolean }[];
}

export function useRules() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'rules'],
    queryFn: () => api<RulesData>(agent, '/api/rules'),
  });
}

export function useRuleAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (
      a:
        | { action: 'add'; kind: string; target: string; effect: 'allow' | 'ask' | 'deny' }
        | { action: 'revoke'; id: number },
    ) =>
      a.action === 'revoke'
        ? api<{ ok?: boolean; card?: { id: string } }>(agent, `/api/rules/${a.id}`, {
            method: 'DELETE',
          })
        : api<{ ok?: boolean; card?: { id: string } }>(agent, '/api/rules', {
            body: { kind: a.kind, target: a.target, effect: a.effect },
          }),
    onSettled: () => void refresh('rules'),
  });
}

export interface WhatIf {
  verdict: 'ask' | 'deny' | 'run';
  reasons: string[];
  locked: boolean;
  rule: { id: number; effectText: string; target: string } | null;
}

export function useWhatIf() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (b: { kind: string; target: string; text?: string; untrusted: boolean }) =>
      api<WhatIf>(agent, '/api/rules/what-if', { body: b }),
  });
}

// ── Routines ────────────────────────────────────────────────────────────────

export type Schedule =
  | { type: 'daily'; time: string }
  | { type: 'weekly'; days: number[]; time: string }
  | { type: 'every'; minutes: number };

export interface RoutineDefinition {
  title: string;
  prompt: string;
  schedule: Schedule;
  does: 'tell' | 'act';
  until: number | null;
}

export interface Routine {
  key: string;
  group: 'brief' | 'checks' | 'yours' | 'watchers' | 'followups';
  title: string;
  what: string;
  starts: string;
  does: 'tell' | 'act' | 'check';
  until: number | null;
  enabled: boolean;
  edit: 'time' | 'interval' | 'switch' | 'full' | 'link';
  everyMinutes?: number;
  time?: string;
  canUndo: boolean;
  source?: string;
  href?: string;
  nextRunAt: number | null;
  lastRun: { at: number; outcome: 'ok' | 'failed' | 'skipped'; note: string | null } | null;
  definition?: RoutineDefinition;
}

export function useRoutines() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'routines'],
    queryFn: () =>
      api<{ items: Routine[]; quiet: Quiet; timezone: string }>(agent, '/api/routines'),
  });
}

export function useRoutineHistory(key: string | null) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'routines', 'history', key],
    enabled: Boolean(key),
    queryFn: () =>
      api<{
        items: { id: number; at: number; ms: number; outcome: string; note: string | null }[];
      }>(agent, `/api/routines/history?key=${encodeURIComponent(key ?? '')}`),
  });
}

const routineId = (key: string) => key.replace(/^routine:/, '');

export function useRoutineAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (
      a:
        | { action: 'create'; definition: RoutineDefinition }
        | { action: 'update'; key: string; definition: RoutineDefinition }
        | { action: 'enabled'; r: Routine; enabled: boolean }
        | { action: 'system'; key: string; change: { everyMinutes?: number; time?: string } }
        | { action: 'undo'; r: Routine }
        | { action: 'run'; key: string }
        | { action: 'delete'; key: string },
    ) => {
      switch (a.action) {
        case 'create':
          return api(agent, '/api/routines', { body: { definition: a.definition } });
        case 'update':
          return api(agent, `/api/routines/${routineId(a.key)}`, {
            method: 'PUT',
            body: { definition: a.definition },
          });
        case 'enabled':
          return a.r.group === 'yours'
            ? api(agent, `/api/routines/${routineId(a.r.key)}/enabled`, {
                body: { enabled: a.enabled },
              })
            : a.r.group === 'watchers'
              ? api(
                  agent,
                  `/api/watchers/${a.r.key.replace(/^watcher:/, '')}/${a.enabled ? 'resume' : 'pause'}`,
                  {
                    method: 'POST',
                  },
                )
              : api(agent, `/api/routines/system/${a.r.key}`, {
                  method: 'PUT',
                  body: { enabled: a.enabled },
                });
        case 'system':
          return api(agent, `/api/routines/system/${a.key}`, { method: 'PUT', body: a.change });
        case 'undo':
          return a.r.group === 'yours'
            ? api(agent, `/api/routines/${routineId(a.r.key)}/undo`, { method: 'POST' })
            : api(agent, `/api/routines/system/${a.r.key}/undo`, { method: 'POST' });
        case 'run':
          return api(agent, '/api/routines/run', { body: { key: a.key } });
        case 'delete':
          return api(agent, `/api/routines/${routineId(a.key)}`, { method: 'DELETE' });
      }
    },
    onSettled: () => {
      void refresh('routines');
      void queryClient.invalidateQueries({ queryKey: ['watchers'] });
    },
  });
}

// ── Activity and usage ──────────────────────────────────────────────────────

export interface ActivityRow {
  id: number;
  at: number;
  kind: string;
  /** The code task, mini-app or errand a row belongs to. */
  jobId?: string | null;
  title: string;
  startedBy: 'you' | 'routine' | 'item' | 'nobody' | 'system';
  basis: string | null;
  outcome: 'done' | 'failed' | 'not_run' | 'uncertain' | 'info';
  source: string | null;
  detail: Record<string, unknown>;
}

export interface ActivityFilter {
  outcome?: string;
  startedBy?: string;
  range?: string;
  source?: string;
  kind?: string;
  q?: string;
}

export function filterQuery(f: ActivityFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  return p.toString();
}

/** Pages of 100, older ones on "Load more" (the `before` cursor). */
export function useActivity(f: ActivityFilter) {
  const agent = useAgent();
  return useInfiniteQuery({
    queryKey: ['you', 'activity', f],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api<{ items: ActivityRow[]; nextBefore: number | null }>(
        agent,
        `/api/activity?limit=100&${filterQuery(f)}${pageParam ? `&before=${pageParam}` : ''}`,
      ),
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    placeholderData: (prev) => prev,
  });
}

export function useActivityFacets() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'activity', 'facets'],
    queryFn: () =>
      api<{ kinds: { kind: string; n: number }[]; sources: { source: string; n: number }[] }>(
        agent,
        '/api/activity/facets',
      ),
  });
}

export function useHeatmap(days: 7 | 30) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'activity', 'heatmap', days],
    queryFn: () =>
      api<{
        days: number;
        timezone: string;
        cells: { day: string; hour: number; wakes: number; actions: number }[];
      }>(agent, `/api/activity/heatmap?days=${days}`),
  });
}

export interface UsageData {
  since: number;
  services: { service: string; unit: string; units: number; costMicros: number; lastAt: number }[];
  spentMicros: number;
  limitUsd: number | null;
  jobs: { jobId: string; costMicros: number; units: number; label: string; href: string | null }[];
}

export function useUsage() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'usage'],
    queryFn: () => api<UsageData>(agent, '/api/usage'),
  });
}

export function useSetLimit() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (usd: number | null) =>
      api(agent, '/api/usage/limit', { method: 'PUT', body: { usd } }),
    onSettled: () => void refresh('usage'),
  });
}

export const usd = (micros: number) =>
  micros < 10_000 && micros > 0
    ? '< $0.01'
    : `$${(micros / 1_000_000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ── Connections ─────────────────────────────────────────────────────────────

export interface Connection {
  id: string;
  name: string;
  logo: string;
  group: 'accounts' | 'brain' | 'tools';
  what: string;
  source: boolean;
  provider: string;
  /** How it's reached: your own Sprites connector, Composio, an app you connected, or Rusuban Cloud's. */
  via: 'sprites' | 'composio' | 'app' | 'cloud';
  state: 'connected' | 'error' | 'off' | 'missing';
  /** Connected under You → Apps: disconnecting goes through that app. */
  linkedApp: string | null;
  /** Not set up, but one tap away: the app (its Composio slug) to connect. */
  connectApp: string | null;
  connectionId: string | null;
  checkedAt: number | null;
  checkNote: string | null;
  lastUsedAt: number | null;
  callsThisMonth: number;
  items: number;
  removeCommand: string | null;
  scopes: string[];
}

export function useConnections() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'connections'],
    queryFn: () => api<{ items: Connection[] }>(agent, '/api/connections'),
  });
}

export function useConnectionAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (
      a:
        | { action: 'check'; id?: string }
        | { action: 'disconnect'; id: string }
        | { action: 'reconnect'; id: string },
    ) =>
      a.action === 'check'
        ? api(agent, `/api/connections/check${a.id ? `?id=${a.id}` : ''}`, { method: 'POST' })
        : a.action === 'disconnect'
          ? api<{ memories: number; items: number }>(agent, `/api/connections/${a.id}/disconnect`, {
              body: { confirm: a.id },
            })
          : api(agent, `/api/connections/${a.id}/reconnect`, { method: 'POST' }),
    onSettled: () => {
      void refresh('connections');
      void refresh('memory');
      void refresh('routines');
      void queryClient.invalidateQueries({ queryKey: ['home'] });
    },
  });
}

// ── Devices and the agent ───────────────────────────────────────────────────

export function useAddDevice() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (b: { label: string; role: 'owner' | 'viewer' }) =>
      api<{
        code?: string;
        expiresAt?: number;
        card?: { id: string };
        needsMac?: boolean;
        command?: string;
        /** Rusuban Cloud: sign in on the other device with the email (keep the trial first). */
        signIn?: boolean;
        kept?: boolean;
      }>(agent, '/api/devices/add', { body: b }),
  });
}

export function useDeviceCode(approvalId: string | null) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'device-code', approvalId],
    enabled: Boolean(approvalId),
    refetchInterval: (q) =>
      q.state.data?.code || q.state.data?.status === 'denied' ? false : 3_000,
    queryFn: () =>
      api<{ status: string; code: string | null; expiresAt: number | null }>(
        agent,
        `/api/devices/add/${approvalId}`,
      ),
  });
}

export interface AgentInfo {
  /** A Cloud workspace: a folder and a process on the shared Cloud Sprite (no checkpoints). */
  cloud?: boolean;
  name: string;
  url: string | null;
  version: string;
  insideSprite: boolean;
  startedAt: number | null;
  checkpoints: { id: string; createdAt: string; comment: string | null; rewindable: boolean }[];
  checkpointError: string | null;
  lastRewind: { at: number; title: string; kind: string } | null;
}

export function useAgentInfo() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['you', 'agent'],
    queryFn: () => api<AgentInfo>(agent, '/api/agent'),
  });
}

export function useAgentAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: { action: 'checkpoint' } | { action: 'rewind'; checkpointId: string }) =>
      a.action === 'checkpoint'
        ? api(agent, '/api/agent/checkpoint', { method: 'POST' })
        : api<{ ok: boolean; manifestId: string }>(agent, '/api/agent/rewind', {
            body: { checkpointId: a.checkpointId, confirm: a.checkpointId },
          }),
    onSettled: () => void refresh('agent'),
  });
}

// ── Search ──────────────────────────────────────────────────────────────────

export interface SearchHit {
  kind: string;
  id: string;
  title: string;
  sub: string | null;
  at: number;
  href: string;
  logo?: string | null;
}

export function useSearch(q: string) {
  const agent = useAgent();
  const term = q.trim();
  return useQuery({
    queryKey: ['you', 'search', term],
    enabled: term.length >= 2,
    queryFn: () => api<{ items: SearchHit[] }>(agent, `/api/search?q=${encodeURIComponent(term)}`),
    placeholderData: (prev) => prev,
  });
}

/** Logos for the memory and activity sources. */
export const SOURCE_LOGO: Record<string, string> = {
  gmail: 'gmail',
  calendar: 'google-calendar',
  drive: 'google-drive',
  slack: 'slack',
  box: 'box',
  github: 'github',
};

export const SOURCE_NAME: Record<string, string> = {
  gmail: 'Gmail',
  calendar: 'Calendar',
  drive: 'Drive',
  slack: 'Slack',
  box: 'Box',
  agentmail: 'AgentMail',
  chat: 'Chat',
  you: 'Added by you',
  watcher: 'Watchers',
  research: 'Research',
  github: 'GitHub',
  googlecalendar: 'Google Calendar',
  googledrive: 'Google Drive',
  googlesheets: 'Google Sheets',
  googledocs: 'Google Docs',
  hackernews: 'Hacker News',
  notion: 'Notion',
  linear: 'Linear',
  outlook: 'Outlook',
  whatsapp: 'WhatsApp',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
};

/** A source or app slug in words: "googlecalendar" → "Google Calendar", "hackernews" → "Hacker News". */
export function sourceName(slug: string): string {
  return SOURCE_NAME[slug] ?? slug.charAt(0).toUpperCase() + slug.slice(1).replace(/[_-]+/g, ' ');
}

/** Settings → Notifications off on this device. */
export function useNotificationsOff() {
  const agent = useAgent();
  return useMutation({
    mutationFn: () => api<{ disabled: number }>(agent, '/api/push/mine', { method: 'DELETE' }),
  });
}

/**
 * Where an activity row leads: the case, call, task, card or setting it is about, so every
 * mention in Activity and on Home opens its thing. Null when there is nothing to open.
 */
export function activityHref(r: ActivityRow): string | null {
  const d = r.detail ?? {};
  const id = (k: string) => (typeof d[k] === 'string' && d[k] ? (d[k] as string) : null);
  if (id('caseId')) return `/case/${id('caseId')}`;
  if (id('callId')) return `/call/${id('callId')}`;
  if (id('watcherId')) return `/watcher/${id('watcherId')}`;
  if (r.jobId) {
    if (r.kind.startsWith('case')) return `/case/${r.jobId}`;
    if (r.kind.startsWith('call')) return `/call/${r.jobId}`;
    if (r.kind.startsWith('watcher')) return `/watcher/${r.jobId}`;
    if (r.kind.startsWith('code')) return `/code/${r.jobId}`;
    if (r.kind.startsWith('app')) return `/mini-app/${r.jobId}`;
    if (r.kind.startsWith('errand')) return `/errand/${r.jobId}`;
  }
  if (r.kind.startsWith('app_')) return '/you/apps';
  if (id('approvalId')) return `/approval/${id('approvalId')}`;
  if (id('itemId')) return `/item/${id('itemId')}`;
  if (id('routineId') || r.kind.startsWith('routine')) return '/you/routines';
  if (id('memoryId') || r.kind.startsWith('memory')) return '/you/memory';
  if (id('ruleId') || r.kind.startsWith('rule')) return '/you/rules';
  if (id('deviceId') || r.kind === 'pair' || r.kind.startsWith('device')) return '/you/devices';
  if (r.kind.startsWith('rewind') || r.kind === 'checkpoint') return '/you/agent';
  if (r.kind.startsWith('source')) return '/you/apps';
  if (r.kind === 'usage_limit' || /monthly limit/i.test(r.title)) return '/you/usage';
  if (/quiet hours/i.test(r.title)) return '/you/routines';
  if (r.kind === 'settings_changed') return '/you/settings';
  return null;
}

/** The catalogue app each built-in account is, so one connected both ways is listed once. */
export const ACCOUNT_APP: Record<string, string> = {
  gmail: 'gmail',
  calendar: 'googlecalendar',
  drive: 'googledrive',
  slack: 'slack',
  box: 'box',
  github: 'github',
};

/** Catalogue app slugs already shown as one of the owner's accounts. */
export function accountApps(accounts: Connection[]): Set<string> {
  return new Set(
    accounts
      .flatMap((a) => [a.linkedApp, ACCOUNT_APP[a.id]])
      .filter((x): x is string => Boolean(x)),
  );
}
