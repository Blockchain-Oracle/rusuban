import { useEffect } from 'react';
import { AppState } from 'react-native';
import { markAlive, openStream } from './api';
import { desktopEvent } from './desktop';
import { queryClient } from './query';
import { useSession } from './session';
import { play } from './sounds';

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

function apply(event: string, payload: unknown) {
  // Inside the Mac app: notes and cards become native notifications (lib/desktop.ts).
  desktopEvent(event, payload);
  // Anything that moves a piece of work moves the Tasks panel too.
  if (WORK_EVENTS.has(event)) void queryClient.invalidateQueries({ queryKey: ['tasks'] });
  switch (event) {
    case 'approval': {
      const a = payload as Row & { status: string };
      queryClient.setQueryData(['approval', a.id], a);
      if (a.status === 'pending') chimeIfNew(a.id, a.createdAt);
      void queryClient.invalidateQueries({ queryKey: ['case'] });
      void queryClient.invalidateQueries({ queryKey: ['errand'] });
      void queryClient.invalidateQueries({ queryKey: ['call'] });
      void queryClient.invalidateQueries({ queryKey: ['code-task'] });
      void queryClient.invalidateQueries({ queryKey: ['mini-app'] });
      // Rule and device cards change the Rules and Devices screens.
      void queryClient.invalidateQueries({ queryKey: ['you'] });
      queryClient.setQueryData<{ items: Row[] }>(['approvals', 'pending'], (old) => {
        const items = (old?.items ?? []).filter((x) => x.id !== a.id);
        return { items: a.status === 'pending' ? [a, ...items] : items };
      });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
      break;
    }
    case 'item': {
      // An open detail panel follows changes made on another device.
      const it = payload as { id?: string };
      if (it.id) queryClient.setQueryData(['item', it.id], payload);
      void queryClient.invalidateQueries({ queryKey: ['home'] });
      break;
    }
    case 'brief':
      void queryClient.invalidateQueries({ queryKey: ['home'] });
      break;
    case 'research': {
      const r = payload as { id?: string };
      if (r.id) void queryClient.invalidateQueries({ queryKey: ['research', r.id] });
      else void queryClient.invalidateQueries({ queryKey: ['research'] });
      break;
    }
    case 'errand': {
      const e = payload as { id?: string };
      if (e.id) void queryClient.invalidateQueries({ queryKey: ['errand', e.id] });
      void queryClient.invalidateQueries({ queryKey: ['errands'] });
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
      if (moved) void queryClient.invalidateQueries({ queryKey: ['code-task', t.id] });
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
      if (moved) void queryClient.invalidateQueries({ queryKey: ['mini-app', a.id] });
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
      if (w.id) void queryClient.invalidateQueries({ queryKey: ['watcher', w.id] });
      void queryClient.invalidateQueries({ queryKey: ['watchers'] });
      break;
    }
    case 'call': {
      const k = payload as { id?: string; caseId?: string | null };
      if (k.id) void queryClient.invalidateQueries({ queryKey: ['call', k.id] });
      if (k.caseId) void queryClient.invalidateQueries({ queryKey: ['case', k.caseId] });
      void queryClient.invalidateQueries({ queryKey: ['calls'] });
      break;
    }
    case 'case': {
      const c = payload as { id?: string };
      if (c.id) void queryClient.invalidateQueries({ queryKey: ['case', c.id] });
      void queryClient.invalidateQueries({ queryKey: ['cases'] });
      void queryClient.invalidateQueries({ queryKey: ['money'] });
      break;
    }
    case 'activity':
      void queryClient.invalidateQueries({ queryKey: ['activity'] });
      void queryClient.invalidateQueries({ queryKey: ['home'] });
      void queryClient.invalidateQueries({ queryKey: ['you'] });
      break;
    case 'routine':
      void queryClient.invalidateQueries({ queryKey: ['you', 'routines'] });
      break;
    case 'memory':
      void queryClient.invalidateQueries({ queryKey: ['you', 'memory'] });
      void queryClient.invalidateQueries({ queryKey: ['you', 'summary'] });
      break;
    case 'rule':
      void queryClient.invalidateQueries({ queryKey: ['you', 'rules'] });
      break;
    case 'payments':
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      break;
    case 'apps':
      void queryClient.invalidateQueries({ queryKey: ['apps'] });
      void queryClient.invalidateQueries({ queryKey: ['you', 'summary'] });
      // Box, Slack or GitHub connected as an app also show as connected under Connections.
      void queryClient.invalidateQueries({ queryKey: ['you', 'connections'] });
      break;
    case 'connections':
      void queryClient.invalidateQueries({ queryKey: ['you', 'connections'] });
      void queryClient.invalidateQueries({ queryKey: ['you', 'memory'] });
      break;
    case 'rewind':
      void queryClient.invalidateQueries();
      break;
    case 'conversation':
      // A thread deleted on another device leaves every list.
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      break;
    case 'run':
    case 'message': {
      const p = payload as { conversationId?: string };
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      // A run starting or ending in the agent thread changes which notes say "Preparing…".
      if (event === 'run') void queryClient.invalidateQueries({ queryKey: ['preparing'] });
      if (p.conversationId)
        void queryClient.invalidateQueries({ queryKey: ['messages', p.conversationId] });
      break;
    }
    case 'ready':
      if ((payload as { reset?: boolean }).reset) void queryClient.invalidateQueries();
      // Cards are what the owner acts on: after any gap, read the waiting ones fresh.
      else void queryClient.invalidateQueries({ queryKey: ['approvals'] });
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
        const res = await openStream(agent, `/api/stream?after=${lastSeq}`, controller.signal);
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
