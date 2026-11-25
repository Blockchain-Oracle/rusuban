import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { queryClient } from './query';
import { useAgent } from './session';

/** A needs-you item (PLAN C2) as the agent stores it. Text fields are shown as plain text only. */
export interface Item {
  id: string;
  source: 'gmail' | 'calendar' | 'drive' | 'agentmail' | 'box' | 'slack';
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
  urgency: number | null;
  why: string | null;
}

export interface Brief {
  live: {
    needsYou: string[];
    canWait: number;
    today: { id: string; title: string; start: string; end?: string }[];
    couldntCheck: { source: string; reason: string }[];
  };
  time: string;
  timezone: string;
}

export const SOURCE_LOGO: Record<Item['source'], { slug: string; name: string }> = {
  gmail: { slug: 'gmail', name: 'Gmail' },
  calendar: { slug: 'google-calendar', name: 'Calendar' },
  drive: { slug: 'google-drive', name: 'Drive' },
  agentmail: { slug: 'agentmail', name: 'Rusuban inbox' },
  box: { slug: 'box', name: 'Box' },
  slack: { slug: 'slack', name: 'Slack' },
};

export function useNeedsYou() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['home', 'items'],
    queryFn: () => api<{ items: Item[] }>(agent, '/api/items'),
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
  | { id: string; action: 'hide' | 'done' }
  | { id: string; action: 'snooze'; hours: number };

/** Hide (30 days), snooze or mark done; the card leaves the list at once and comes back on error. */
export function useItemAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: ItemAction) =>
      api(agent, `/api/items/${encodeURIComponent(a.id)}/${a.action}`, {
        method: 'POST',
        body: a.action === 'snooze' ? { hours: a.hours } : {},
      }),
    onMutate: (a) => {
      const prev = queryClient.getQueryData<{ items: Item[] }>(['home', 'items']);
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

/** What "Reply / Start" says to the agent: plain words plus the ids it needs to read the thread. */
export function startPrompt(i: Item): string {
  const who = i.sender ? `${i.sender}${i.senderAddress ? ` <${i.senderAddress}>` : ''}` : 'this';
  if (i.source === 'gmail' && i.threadId)
    return `Help me reply to the email from ${who}: "${i.title}" (Gmail thread ${i.threadId}).`;
  if (i.source === 'calendar')
    return `Help me with the calendar invite "${i.title}" (event ${i.externalId}).`;
  return `Help me with "${i.title}" from ${who}.`;
}
