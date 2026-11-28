import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { api, openStream } from './api';
import type { Approval } from './approvals';
import { parseBlock } from './live';
import { queryClient } from './query';
import { useAgent } from './session';

/** Watchers and web errands. Page text and step notes are shown as plain text. */

export type WatcherKind = 'price_below' | 'in_stock' | 'change' | 'match';
export interface Watcher {
  id: string;
  url: string;
  domain: string;
  want: string;
  kind: WatcherKind;
  targetMinor: number | null;
  currency: string | null;
  cadenceMinutes: number;
  status: 'active' | 'paused' | 'done';
  title: string | null;
  lastCheckedAt: number | null;
  lastValue: {
    price?: { minor: number; currency: string } | null;
    inStock?: boolean | null;
    summary?: string;
  } | null;
  lastError: string | null;
  hitCount: number;
  createdAt: number;
}

export const WATCH_KIND: Record<WatcherKind, string> = {
  price_below: 'Price drops under',
  in_stock: 'Back in stock',
  change: 'Any change',
  match: 'Matches what I want',
};

export type ErrandStatus =
  | 'awaiting_ok'
  | 'not_started'
  | 'running'
  | 'waiting_card'
  | 'owner_driving'
  | 'needs_you'
  | 'done'
  | 'failed'
  | 'stopped';

export interface Errand {
  id: string;
  plan: {
    goal: string;
    startUrl: string;
    domains: string[];
    allowed: string[];
    budgetMinor: number | null;
    currency: string | null;
    shopping: boolean;
    /** A look, not a task: it never signs in, fills forms or submits (the agent's browse tool). */
    readOnly?: boolean;
  };
  status: ErrandStatus;
  approvalId: string | null;
  /** What it did, newest last; `shot` numbers the page picture kept with the step. */
  steps: { at: number; text: string; shot?: number; url?: string }[];
  result: string | null;
  cartTotalMinor: number | null;
  error: string | null;
  /** Why it stopped, in the words its note used (in lists). */
  reasonText?: string | null;
  /** What a live errand waits on you for. */
  waitingOn: 'card' | 'signin' | 'human_check' | 'pay' | 'budget' | 'steps' | 'owner' | null;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
}

/** Why an errand stopped, in the same words as its thread note (the agent's endings table). */
export interface ErrandReason {
  id: string;
  text: string;
  fix: 'retry' | 'connect' | null;
  fixLabel: string | null;
}

export const ERRAND_STATUS: Record<ErrandStatus, string> = {
  awaiting_ok: 'Waiting for your OK',
  not_started: 'Not started',
  running: 'Working',
  waiting_card: 'Waiting for your OK on a button',
  owner_driving: "You're driving",
  needs_you: 'Needs you',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
};

export const errandIsLive = (e: Errand) =>
  ['running', 'waiting_card', 'owner_driving', 'needs_you'].includes(e.status);

export function useWatchers() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['watchers'],
    queryFn: () => api<{ items: Watcher[] }>(agent, '/api/watchers'),
  });
}

export function useWatcher(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['watcher', id],
    enabled: Boolean(id),
    queryFn: () =>
      api<{ watcher: Watcher; hits: { id: number; summary: string; at: number }[] }>(
        agent,
        `/api/watchers/${encodeURIComponent(id as string)}`,
      ),
  });
}

export function useNewWatcher() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (b: {
      url: string;
      want: string;
      kind: WatcherKind;
      target?: string;
      cadenceMinutes?: number;
    }) => api<Watcher>(agent, '/api/watchers', { method: 'POST', body: b }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['watchers'] }),
  });
}

export function useWatcherAction() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: { id: string; action: 'pause' | 'resume' | 'stop' | 'check' }) =>
      api(agent, `/api/watchers/${encodeURIComponent(a.id)}/${a.action}`, { method: 'POST' }),
    onSettled: (_d, _e, a) => {
      void queryClient.invalidateQueries({ queryKey: ['watcher', a.id] });
      void queryClient.invalidateQueries({ queryKey: ['watchers'] });
    },
  });
}

export function useErrands() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['errands'],
    queryFn: () => api<{ items: Errand[] }>(agent, '/api/errands'),
  });
}

export function useErrand(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['errand', id],
    enabled: Boolean(id),
    queryFn: () =>
      api<{
        errand: Errand;
        approval: Approval | null;
        reason: ErrandReason | null;
        /** When the live browser closes (the countdown while it waits on you). */
        endsAt: number | null;
      }>(agent, `/api/errands/${encodeURIComponent(id as string)}`),
  });
}

/** One page picture of an errand's receipt (JSON, so the device token travels with it). */
export function useErrandShot(id: string, n: number | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['errand-shot', id, n],
    enabled: n !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: () =>
      api<{ data: string; url: string | null; at: number }>(
        agent,
        `/api/errands/${encodeURIComponent(id)}/shots/${n}`,
      ),
  });
}

/**
 * Try again: a look runs again at once (opens the new run); an errand with a plan drafts a new
 * plan card to approve (opens it, in the same chat).
 */
export function useErrandRetry() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ errandId?: string; status?: string }>(
        agent,
        `/api/errands/${encodeURIComponent(id)}/retry`,
        { method: 'POST' },
      ),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['errands'] }),
  });
}

export function useErrandControl() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (a: { id: string; action: 'takeover' | 'handback' | 'paid' | 'stop' }) =>
      api<Errand>(agent, `/api/errands/${encodeURIComponent(a.id)}/${a.action}`, {
        method: 'POST',
      }),
    onSettled: (_d, _e, a) => {
      void queryClient.invalidateQueries({ queryKey: ['errand', a.id] });
      void queryClient.invalidateQueries({ queryKey: ['errands'] });
    },
  });
}

/** Deletes an errand that has ended (the agent refuses one still running). */
export function useErrandDelete() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ ok: true }>(agent, `/api/errands/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: (_d, id) => {
      queryClient.removeQueries({ queryKey: ['errand', id] });
      void queryClient.invalidateQueries({ queryKey: ['errands'] });
    },
  });
}

export type OwnerInput =
  | { type: 'click'; x: number; y: number; frameWidth: number; frameHeight: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: 'Enter' | 'Backspace' | 'Tab' | 'Escape' }
  | { type: 'scroll'; dy: number }
  | { type: 'back' };

export function useErrandInput(id: string) {
  const agent = useAgent();
  return useMutation({
    mutationFn: (input: OwnerInput) =>
      api(agent, `/api/errands/${encodeURIComponent(id)}/input`, { method: 'POST', body: input }),
  });
}

export interface Frame {
  data: string;
  width: number;
  height: number;
  url: string;
  at: number;
}

/**
 * The live view stream: screencast frames from the errand's browser, while the screen is
 * open and the app is in the foreground. Frames are never stored.
 */
export function useLiveFrames(
  id: string,
  enabled: boolean,
): { frame: Frame | null; ended: boolean; fresh: boolean } {
  const agent = useAgent();
  const [frame, setFrame] = useState<Frame | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [ended, setEnded] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      sub.remove();
      clearInterval(t);
    };
  }, []);
  useEffect(() => {
    if (!enabled || !active || ended) return;
    const controller = new AbortController();
    void (async () => {
      // Reconnects after a drop, backing off; stops when the browser ends.
      for (let attempt = 0; !controller.signal.aborted; attempt++) {
        try {
          const res = await openStream(
            agent,
            `/api/errands/${encodeURIComponent(id)}/live`,
            controller.signal,
          );
          if (res.status === 204) {
            setEnded(true);
            return;
          }
          if (!res.ok || !res.body) throw new Error(`live ${res.status}`);
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let cut = buffer.indexOf('\n\n');
            while (cut >= 0) {
              const ev = parseBlock(buffer.slice(0, cut));
              buffer = buffer.slice(cut + 2);
              if (ev?.event === 'frame' && ev.data) {
                setFrame(JSON.parse(ev.data) as Frame);
                setReceivedAt(Date.now());
                attempt = 0;
              }
              if (ev?.event === 'end') {
                setEnded(true);
                return;
              }
              cut = buffer.indexOf('\n\n');
            }
          }
        } catch {
          if (controller.signal.aborted) return;
        }
        await new Promise((r) => setTimeout(r, Math.min(10_000, 1_000 * 2 ** attempt)));
      }
    })();
    return () => controller.abort();
  }, [agent, id, enabled, active, ended]);
  // Driving needs a picture that is current: a stale frame disables input.
  return { frame, ended, fresh: frame !== null && now - receivedAt < 8_000 };
}
