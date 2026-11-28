import { useEffect } from 'react';
import { AppState } from 'react-native';
import { markAlive, openStream, reportSignInGone } from './api';
import { desktopEvent } from './desktop';
import { queryClient } from './query';
import { useSession } from './session';
import { play } from './sounds';
import { pushToast } from './toasts';

/**
 * The global live feed: one SSE connection while the app is in the foreground,
 * replaying from the last seq it saw, patching the query cache per event type. It closes when the
 * app is backgrounded, so the Sprite can sleep.
 */

interface SseEvent {
  id?: string;
  event?: string;
  data?: string;
}

export function parseBlock(block: string): SseEvent | null {
  if (!block.trim() || block.startsWith(':')) return null;
  const ev: SseEvent = {};
  for (const line of block.split('\n')) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const key = line.slice(0, i);
    const value = line.slice(i + 1).replace(/^ /, '');
    if (key === 'id' || key === 'event') ev[key] = value;
    else if (key === 'data') ev.data = ev.data ? `${ev.data}\n${value}` : value;
  }
  return ev;
}

type Row = { id: string; [k: string]: unknown };

const WORK_EVENTS = new Set([
  'code',
  'code_task',
  'errand',
  'mini_app',
  'watcher',
  'call',
  'case',
  'research',
]);

/**
 * One chime per new card that needs you, only for one that just arrived (the feed also replays
 * older events after a reconnect, and those stay silent).
 */
const chimed = new Set<string>();
function chimeIfNew(id: string, createdAt: unknown) {
  if (chimed.has(id)) return;
  chimed.add(id);
  if (typeof createdAt === 'number' && Date.now() - createdAt < 30_000) play('notify');
}

/**
 * Invalidations from the live feed, gathered for a moment and sent once per query: a burst of
 * events (catching up after sleep, a run's many steps) then costs one reload per screen, not
 * one per event.
 */
const pendingKeys = new Map<string, readonly unknown[]>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;
const FLUSH_MS = 150;
function invalidate(queryKey: readonly unknown[]) {
  pendingKeys.set(JSON.stringify(queryKey), queryKey);
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    const keys = [...pendingKeys.values()];
    pendingKeys.clear();
    for (const key of keys) void queryClient.invalidateQueries({ queryKey: key as unknown[] });
  }, FLUSH_MS);
}

function apply(event: string, payload: unknown) {
  // Inside the Mac app: notes and cards become native notifications (lib/desktop.ts).
  desktopEvent(event, payload);
  // Anything that moves a piece of work moves the Tasks panel too.
  if (WORK_EVENTS.has(event)) invalidate(['tasks']);
  switch (event) {
    case 'approval': {
      const a = payload as Row & { status: string };
      queryClient.setQueryData(['approval', a.id], a);
      if (a.status === 'pending') chimeIfNew(a.id, a.createdAt);
      invalidate(['case']);
      invalidate(['errand']);
      invalidate(['call']);
      invalidate(['code-task']);
      invalidate(['mini-app']);
      // Rule and device cards change the Rules and Devices screens.
      invalidate(['you']);
      queryClient.setQueryData<{ items: Row[] }>(['approvals', 'pending'], (old) => {
        const items = (old?.items ?? []).filter((x) => x.id !== a.id);
        return { items: a.status === 'pending' ? [a, ...items] : items };
      });
      invalidate(['home']);
      break;
    }
    case 'item': {
      // An open detail panel follows changes made on another device.
      const it = payload as { id?: string };
      if (it.id) queryClient.setQueryData(['item', it.id], payload);
      invalidate(['home']);
      break;
    }
    case 'brief':
      invalidate(['home']);
      break;
    case 'created': {
      // Something the agent just started on its own: a pop-up the owner can open. Only fresh
      // ones: a feed catching up after a long sleep doesn't replay old news as pop-ups.
      const c = payload as { kind?: string; title?: string; href?: string; at?: number };
      if (c.kind === 'thread') invalidate(['conversations']);
      if (c.href && c.title && Date.now() - (c.at ?? 0) < 60_000)
        pushToast({
          id: `${c.href}-${c.at}`,
          kind: c.kind ?? 'thread',
          title: c.title,
          href: c.href,
          at: c.at ?? Date.now(),
        });
      break;
    }
    case 'research':
      // The prefix covers the list and every open brief.
      invalidate(['research']);
      break;
    case 'papers':
      // Folders and the open folder (a paper added, uploaded, kept in Box).
      invalidate(['papers']);
      break;
    case 'table':
      invalidate(['tables']);
      invalidate(['table', (payload as { id?: string }).id]);
      break;
    case 'errand': {
      const e = payload as { id?: string };
      if (e.id) invalidate(['errand', e.id]);
      invalidate(['errands']);
      break;
    }
    case 'code_task': {
      // Steps arrive often: patch the cached task in place; refetch the detail (diff, files,
      // card) only when its status moves.
      const t = payload as Row & { status: string };
      let moved = false;
      queryClient.setQueryData<{ task: Row & { status: string } }>(['code-task', t.id], (old) => {
        if (!old) return old;
        moved = old.task.status !== t.status;
        return { ...old, task: { ...old.task, ...t } };
      });
      if (moved) invalidate(['code-task', t.id]);
      queryClient.setQueryData<{ items: Row[] }>(['code-tasks'], (old) =>
        old
          ? {
              items: old.items.some((x) => x.id === t.id)
                ? old.items.map((x) => (x.id === t.id ? { ...x, ...t } : x))
                : [t, ...old.items],
            }
          : old,
      );
      break;
    }
    case 'mini_app': {
      const a = payload as Row & { status: string; draftHash?: string | null };
      let moved = false;
      queryClient.setQueriesData<{ app: Row & { status: string; draftHash?: string | null } }>(
        { queryKey: ['mini-app', a.id] },
        (old) => {
          if (!old) return old;
          if (old.app.status !== a.status || old.app.draftHash !== a.draftHash) moved = true;
          return { ...old, app: { ...old.app, ...a } };
        },
      );
      if (moved) invalidate(['mini-app', a.id]);
      queryClient.setQueryData<{ items: Row[] }>(['mini-apps'], (old) =>
        old
          ? {
              items: old.items.some((x) => x.id === a.id)
                ? old.items.map((x) => (x.id === a.id ? { ...x, ...a } : x))
                : [a, ...old.items],
            }
          : old,
      );
      break;
    }
    case 'watcher': {
      const w = payload as { id?: string };
      if (w.id) invalidate(['watcher', w.id]);
      invalidate(['watchers']);
      break;
    }
    case 'call': {
      const k = payload as { id?: string; caseId?: string | null };
      if (k.id) invalidate(['call', k.id]);
      if (k.caseId) invalidate(['case', k.caseId]);
      invalidate(['calls']);
      break;
    }
    case 'case': {
      const c = payload as { id?: string };
      if (c.id) invalidate(['case', c.id]);
      invalidate(['cases']);
      invalidate(['money']);
      break;
    }
    case 'activity':
      invalidate(['activity']);
      invalidate(['home']);
      invalidate(['you']);
      break;
    case 'routine':
      invalidate(['you', 'routines']);
      break;
    case 'memory':
      invalidate(['you', 'memory']);
      invalidate(['you', 'summary']);
      break;
    case 'rule':
      invalidate(['you', 'rules']);
      break;
    case 'payments':
      invalidate(['payments']);
      break;
    case 'apps':
      invalidate(['apps']);
      invalidate(['you', 'summary']);
      // Box, Slack or GitHub connected as an app also show as connected under Connections.
      invalidate(['you', 'connections']);
      break;
    case 'connections':
      invalidate(['you', 'connections']);
      invalidate(['you', 'memory']);
      break;
    case 'rewind':
      void queryClient.invalidateQueries();
      break;
    case 'conversation':
      // A thread deleted on another device leaves every list.
      invalidate(['conversations']);
      break;
    case 'run':
    case 'message': {
      const p = payload as { conversationId?: string };
      invalidate(['conversations']);
      // A run starting or ending in the agent thread changes which notes say "Preparing…".
      if (event === 'run') invalidate(['preparing']);
      if (p.conversationId) invalidate(['messages', p.conversationId]);
      break;
    }
    case 'ready':
      if ((payload as { reset?: boolean }).reset) void queryClient.invalidateQueries();
      // Cards are what the owner acts on: after any gap, read the waiting ones fresh.
      else invalidate(['approvals']);
      break;
  }
}

const RETRY_MS = [1_000, 3_000, 10_000, 30_000];

export function useLiveFeed() {
  const { agent, status, role } = useSession();
  useEffect(() => {
    // Only owner devices read the live feed: a watch-only token gets 403 and would retry forever.
    if (status !== 'paired' || !agent?.token || role !== 'owner') return;
    let lastSeq = 0;
    let attempt = 0;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = AppState.currentState === 'active';

    const connect = async () => {
      if (!active) return;
      controller = new AbortController();
      try {
        // A fresh page has just read everything, so it follows from the end of the log; after a
        // drop it picks up from the last event it saw.
        const res = await openStream(
          agent,
          `/api/stream?after=${lastSeq || 'latest'}`,
          controller.signal,
        );
        if (res.status === 401) reportSignInGone(agent.url, 'revoked');
        if (res.status === 410) reportSignInGone(agent.url, 'deleted');
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
        attempt = 0;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          markAlive(); // every chunk, pings included, proves the agent is awake
          buffer += decoder.decode(value, { stream: true });
          let cut = buffer.indexOf('\n\n');
          while (cut >= 0) {
            const ev = parseBlock(buffer.slice(0, cut));
            buffer = buffer.slice(cut + 2);
            if (ev?.event) {
              if (ev.id) lastSeq = Math.max(lastSeq, Number(ev.id));
              try {
                apply(ev.event, ev.data ? JSON.parse(ev.data) : {});
              } catch {
                // a malformed event never stops the feed
              }
            }
            cut = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // dropped, asleep or offline: retry below
      }
      if (active && !controller?.signal.aborted) {
        timer = setTimeout(connect, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
      }
    };

    void connect();
    const sub = AppState.addEventListener('change', (state) => {
      const nowActive = state === 'active';
      if (nowActive === active) return;
      active = nowActive;
      if (active) {
        void queryClient.invalidateQueries();
        void connect();
      } else {
        clearTimeout(timer);
        controller?.abort();
      }
    });
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
      sub.remove();
    };
  }, [agent, status, role]);
}
