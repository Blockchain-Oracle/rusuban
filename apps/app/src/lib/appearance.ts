import { useSyncExternalStore } from 'react';
import { secure } from './storage';

/**
 * Appearance per device (surfaces §6 Settings): follow the system, or always light or dark. Kept
 * on the device itself, like the Home card layout; the root layout applies it.
 */

export type Appearance = 'system' | 'light' | 'dark';

const KEY = 'rusuban.appearance';
let current: Appearance = 'system';
const listeners = new Set<() => void>();

void secure.get(KEY).then((v) => {
  if (v === 'light' || v === 'dark') {
    current = v;
    for (const fn of listeners) fn();
  }
});

export function setAppearance(next: Appearance): void {
  current = next;
  void (next === 'system' ? secure.remove(KEY) : secure.set(KEY, next));
  for (const fn of listeners) fn();
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
    () => current,
  );
}
