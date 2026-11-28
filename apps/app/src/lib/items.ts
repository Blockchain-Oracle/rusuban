import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { APP_NAMES } from './app-logos';
import { queryClient } from './query';
import { useAgent } from './session';

/** A needs-you item as the agent stores it. Text fields are shown as plain text only. */
export interface Item {
  id: string;
  /** A built-in source, or the slug of a connected app (notion, outlook…). */
  source: BuiltInSource | (string & {});
  externalId: string;
  threadId: string | null;
  url: string | null;
  title: string;
  sender: string | null;
  senderAddress: string | null;
  preview: string | null;
  occurredAt: number;
  detail: Record<string, unknown>;
  bucket: 'pending' | 'needs_you' | 'can_wait' | 'ignore';
  status?: 'open' | 'done' | 'hidden' | 'snoozed';
  urgency: number | null;
  why: string | null;
  triage: Record<string, unknown> | null;
}

export interface Brief {
  live: {
    needsYou: string[];
    canWait: number;
    today: { id: string; title: string; start: string; end?: string }[];
    couldntCheck: { source: string; reason: string }[];
    money?: { openCount: number; open: Record<string, number> };
  };
  time: string;
  timezone: string;
  /** Items still waiting for triage. */
  pending: number;
}

export type BuiltInSource =
  | 'gmail'
  | 'calendar'
  | 'drive'
  | 'agentmail'
  | 'box'
  | 'slack'
  | 'watcher';

const BUILT_IN_LOGO: Record<BuiltInSource, { slug: string; name: string }> = {
  gmail: { slug: 'gmail', name: 'Gmail' },
  calendar: { slug: 'google-calendar', name: 'Calendar' },
  drive: { slug: 'google-drive', name: 'Drive' },
  agentmail: { slug: 'agentmail', name: 'Rusuban inbox' },
  box: { slug: 'box', name: 'Box' },
  slack: { slug: 'slack', name: 'Slack' },
  watcher: { slug: 'watcher', name: 'Watcher' },
};

/**
 * The logo and name of any source: a built-in one, or a connected app (its slug is the
 * Composio logo name; its name comes from the Apps list).
 */
export const SOURCE_LOGO: Record<string, { slug: string; name: string }> = new Proxy(
  BUILT_IN_LOGO,
  {
    get(target, key) {
      if (typeof key !== 'string') return undefined;
      if (key in target) return target[key as BuiltInSource];
      return { slug: key, name: APP_NAMES.get(key) ?? key.charAt(0).toUpperCase() + key.slice(1) };
    },
  },
) as Record<string, { slug: string; name: string }>;

export function useNeedsYou() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['home', 'items'],
    queryFn: () => api<{ items: Item[] }>(agent, '/api/items'),
  });
}

/** One item, seeded from the Home list so a chat opened from it fills in at once. */
export function useItem(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['item', id],
    enabled: Boolean(id),
    queryFn: () => api<Item>(agent, `/api/items/${encodeURIComponent(id as string)}`),
    initialData: () =>
      queryClient
        .getQueryData<{ items: Item[] }>(['home', 'items'])
        ?.items.find((i) => i.id === id),
  });
}

export function useBrief() {
  const agent = useAgent();
  return useQuery({ queryKey: ['home', 'brief'], queryFn: () => api<Brief>(agent, '/api/brief') });
}

export function useNextEvents() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['home', 'calendar'],
    queryFn: () => api<{ items: Item[] }>(agent, '/api/calendar/next'),
  });
}

export function useInboxAddress() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['inbox'],
    queryFn: () => api<{ inbox: { email: string } | null }>(agent, '/api/inbox'),
  });
}

type ItemAction =
  | { ids: string[]; action: 'hide' | 'done' }
  | { ids: string[]; action: 'snooze'; hours: number };

/**
 * Hide (30 days), snooze or mark done — for one item or a whole group in one mutation. The rows
 * leave the list at once; on failure exactly those rows come back, whatever else changed in the
 * meantime.
 */
export function useItemAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: ItemAction) =>
      Promise.all(
        a.ids.map((id) =>
          api(agent, `/api/items/${encodeURIComponent(id)}/${a.action}`, {
            method: 'POST',
            body: a.action === 'snooze' ? { hours: a.hours } : {},
          }),
        ),
      ),
    onMutate: async (a) => {
      await queryClient.cancelQueries({ queryKey: ['home', 'items'] });
      const removed = (
        queryClient.getQueryData<{ items: Item[] }>(['home', 'items'])?.items ?? []
      ).filter((i) => a.ids.includes(i.id));
      queryClient.setQueryData<{ items: Item[] }>(['home', 'items'], (old) => ({
        items: (old?.items ?? []).filter((i) => !a.ids.includes(i.id)),
      }));
      return { removed };
    },
    onError: (_e, _a, ctx) => {
      if (!ctx?.removed.length) return;
      queryClient.setQueryData<{ items: Item[] }>(['home', 'items'], (old) => {
        const items = old?.items ?? [];
        const back = ctx.removed.filter((r) => !items.some((i) => i.id === r.id));
        return { items: [...items, ...back] };
      });
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['home'] }),
  });
}

const URGENCY = ['No deadline', 'This week', 'Within 24 hours', 'Right now'];

/** The kind of mail Jev named, in the words the item page shows. */
const KIND_WORDS: Record<string, string> = {
  person_asks: 'someone is asking you',
  person_update: 'news from a person',
  meeting: 'a meeting',
  money_problem: 'a money problem',
  receipt: 'a receipt',
  account_notice: 'an account notice',
  service_update: 'an automatic update',
  newsletter: 'a newsletter',
  marketing: 'marketing',
  cold_pitch: 'a cold pitch',
};

/** What triage decided, for the detail panel: Jev's kind, confidence and urgency, or the code rule. */
export function jevVerdict(i: Item): {
  confidence: number | null;
  urgency: string | null;
  rule: string | null;
  kind: string | null;
} {
  type Choice = { choice?: string; confidence?: number; probabilities?: Record<string, number> };
  const t = (i.triage ?? {}) as { rule?: string; kind?: Choice; bucket?: Choice };
  // Items sorted before kinds existed carry Jev's old bucket answer.
  const answer = t.kind?.choice ? t.kind : t.bucket;
  const chosen = answer?.choice;
  const p = chosen ? answer?.probabilities?.[chosen] : undefined;
  return {
    rule: t.rule ?? null,
    kind: t.kind?.choice ? (KIND_WORDS[t.kind.choice] ?? null) : null,
    confidence: p ?? answer?.confidence ?? null,
    urgency:
      i.urgency === null
        ? null
        : (URGENCY[Math.max(0, Math.min(3, Math.round(i.urgency)))] ?? null),
  };
}

/** Mail from a machine (alerts, receipts, notices): nobody reads a reply, so the action is "Ask". */
const AUTOMATED =
  /^(no-?reply|do-?not-?reply|notifications?|notify|alerts?|security|accounts?|mailer-daemon|billing|updates?|info|news(letter)?)([+.@_-]|$)/i;
/** Gmail's own tabs: Updates, Promotions, Social and Forums are machine-sent; Primary is people. */
const MACHINE_TABS = [
  'CATEGORY_UPDATES',
  'CATEGORY_PROMOTIONS',
  'CATEGORY_SOCIAL',
  'CATEGORY_FORUMS',
];
export function canReply(i: Item): boolean {
  if (i.source !== 'gmail' && i.source !== 'agentmail') return false;
  if (!i.senderAddress || AUTOMATED.test(i.senderAddress) || /no-?reply/i.test(i.senderAddress))
    return false;
  const labels = (i.detail.labels as string[] | undefined) ?? [];
  return !labels.some((l) => MACHINE_TABS.includes(l));
}

/** Repeats of the same notice (three "Security alert"s from Google) show as one row. */
export function groupItems(list: Item[]): Item[][] {
  const groups = new Map<string, Item[]>();
  for (const i of list) {
    const key = `${i.source}|${i.senderAddress ?? i.sender ?? ''}|${i.title.trim().toLowerCase()}`;
    const g = groups.get(key);
    if (g) g.push(i);
    else groups.set(key, [i]);
  }
  return [...groups.values()];
}

/**
 * How many things need you: the Inbox's groups (one sender's few emails on one subject are one
 * thing), the same number wherever it's shown.
 */
export function useNeedsCount(): number {
  const items = useNeedsYou().data?.items;
  return items ? groupItems(items).length : 0;
}

/** Corrects triage: the item leaves the Home list at once and Activity records the move. */
export function useMoveItem() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: { id: string; bucket: 'needs_you' | 'can_wait' | 'ignore' }) =>
      api<Item>(agent, `/api/items/${encodeURIComponent(a.id)}/move`, {
        method: 'POST',
        body: { bucket: a.bucket },
      }),
    onMutate: (a) => {
      const prev = queryClient.getQueryData<{ items: Item[] }>(['home', 'items']);
      if (a.bucket !== 'needs_you')
        queryClient.setQueryData<{ items: Item[] }>(['home', 'items'], (old) => ({
          items: (old?.items ?? []).filter((i) => i.id !== a.id),
        }));
      return { prev };
    },
    onError: (_e, _a, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['home', 'items'], ctx.prev);
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['home'] }),
  });
}

/**
 * What "Reply / Ask" writes in the composer: the owner's intent only. The item itself travels
 * by id and reaches the model as someone else's data, so a crafted subject can never pass as
 * the owner's own words.
 */
/** What an item says, in one sentence (from triage, or the agent's note about it). */
export const summaryOf = (i: Item): string | null =>
  typeof i.triage?.summary === 'string' && i.triage.summary.trim() ? i.triage.summary : null;

/**
 * The one next step an item offers, instead of a row of buttons. A chat step opens a thread with
 * the item attached and, for most, the request already sent (by key: the URL never carries free
 * text); call and watch leave the words in the composer to finish. The rest act on the item.
 */
export type ChatKey = 'reply' | 'follow_up' | 'schedule' | 'research' | 'brief' | 'call' | 'watch';
export type Suggestion =
  | { label: string; kind: 'chat'; key: ChatKey }
  | { label: string; kind: 'snooze' }
  | { label: string; kind: 'done' };

/** What each chat step says about the attached item, and whether it is sent at once. */
export const CHAT_STEP: Record<ChatKey, { text: (i: Item) => string; send: boolean }> = {
  reply: { text: () => 'Write a reply to this for me.', send: true },
  follow_up: {
    text: (i) =>
      `${i.sender ?? 'They'} hasn't answered this. Write a short, friendly follow-up in the same thread for me.`,
    send: true,
  },
  schedule: { text: () => 'Put this on my calendar.', send: true },
  research: { text: () => 'Look into this and tell me what matters.', send: true },
  brief: { text: (i) => startPrompt(i), send: true },
  call: { text: (i) => `Call ${i.sender ?? 'them'} about this: `, send: false },
  watch: { text: () => 'Watch this and tell me when it changes: ', send: false },
};

/** Kinds of mail that never ask the owner for anything (Jev names the kind; see the agent). */
const QUIET_KINDS = new Set([
  'account_notice',
  'service_update',
  'receipt',
  'newsletter',
  'marketing',
  'cold_pitch',
]);

export function suggestionFor(i: Item): Suggestion {
  const next = typeof i.triage?.next === 'string' ? i.triage.next : null;
  // Mail the owner sent that nobody answered: the one step is a follow-up.
  if (i.detail.waiting) return { label: 'Write a follow-up', kind: 'chat', key: 'follow_up' };
  // A code, the owner's own sign-in, a setup reminder or a receipt asks nothing of them.
  const kind = (i.triage?.kind as { choice?: string } | undefined)?.choice;
  if (i.bucket !== 'needs_you' && (i.triage?.rule || (kind && QUIET_KINDS.has(kind))))
    return { label: 'Nothing to do: clear it', kind: 'done' };
  if (canReply(i) && (!next || next === 'reply' || next === 'ask'))
    return { label: 'Write a reply', kind: 'chat', key: 'reply' };
  if (next === 'schedule') return { label: 'Add it to my calendar', kind: 'chat', key: 'schedule' };
  if (next === 'research') return { label: 'Look into it', kind: 'chat', key: 'research' };
  if (next === 'call') return { label: `Call ${i.sender ?? 'them'}`, kind: 'chat', key: 'call' };
  if (next === 'watch') return { label: 'Watch it for me', kind: 'chat', key: 'watch' };
  if (next === 'remind') return { label: 'Remind me tomorrow', kind: 'snooze' };
  if (next === 'done') return { label: 'Nothing to do: clear it', kind: 'done' };
  if (i.source === 'calendar')
    return {
      label: i.detail.needsAnswer ? 'Help me answer' : 'Prep me for it',
      kind: 'chat',
      key: 'brief',
    };
  return { label: 'Tell me what to do', kind: 'chat', key: 'brief' };
}

export function startPrompt(i: Item): string {
  if (i.source === 'calendar' && i.detail.needsAnswer) return 'Help me answer this invite.';
  if (i.source === 'calendar')
    return "Prep me for this meeting: what it's about, the related Drive docs, and my last emails with the people in it.";
  if (canReply(i)) return 'Help me reply to this.';
  return 'Read this and tell me what I need to do.';
}

/**
 * Inbox "Clear all" and its Undo: many items done (or open again) in one request. The rows leave
 * every list at once; on failure they come back.
 */
/** Items the agent is preparing a next step for (shown on their notes). */
export function usePreparing() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['preparing'],
    queryFn: () => api<{ items: string[] }>(agent, '/api/preparing'),
    refetchInterval: (q) => (q.state.data?.items.length ? 10_000 : 60_000),
    select: (d) => new Set(d.items),
  });
}

export function useBulkItems() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: { ids: string[]; action: 'done' | 'undo' }) =>
      api<{ changed: number }>(agent, '/api/items/bulk', { method: 'POST', body: a }),
    onMutate: async (a) => {
      if (a.action !== 'done') return;
      await queryClient.cancelQueries({ queryKey: ['home'] });
      for (const [key, data] of queryClient.getQueriesData<{ items: Item[] }>({
        queryKey: ['home'],
      })) {
        if (data?.items)
          queryClient.setQueryData(key, {
            ...data,
            items: data.items.filter((i) => !a.ids.includes(i.id)),
          });
      }
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['home'] }),
  });
}
