import { useSyncExternalStore } from 'react';

/**
 * "I just made this" pop-ups: each thing the agent starts on its own (a thread, research, a live
 * page, a watcher, a routine, a code task, a look at a site) shows for a few seconds, newest on
 * top, and opens with a tap. A pop-up the pointer rests on stays until it leaves.
 */

export interface Toast {
  id: string;
  kind: string;
  title: string;
  href: string;
  at: number;
}

/** How long one stays, and how many show at once. */
export const TOAST_MS = 7_000;
const MAX = 3;

let toasts: Toast[] = [];
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const emit = () => {
  for (const l of listeners) l();
};

export function dismissToast(id: string): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const next = toasts.filter((t) => t.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  emit();
}

/** Keeps one on screen (pointer over it); `resume` starts its clock again. */
export function holdToast(id: string): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
}
export function resumeToast(id: string, ms = 3_000): void {
  holdToast(id);
  timers.set(
    id,
    setTimeout(() => dismissToast(id), ms),
  );
}

export function pushToast(t: Toast): void {
  if (toasts.some((x) => x.id === t.id)) return;
  toasts = [t, ...toasts].slice(0, MAX);
  emit();
  resumeToast(t.id, TOAST_MS);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => toasts;

export function useToasts(): Toast[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** What each kind says, in the agent's voice. */
export const TOAST_VERB: Record<string, string> = {
  thread: 'Opened a thread',
  research: 'Started research',
  page: 'Building a live page',
  watcher: 'Set up a watcher',
  routine: 'Added a routine',
  code: 'Started a code task',
  browse: 'Looking at a site',
  file: 'Saved to your Drive',
};
