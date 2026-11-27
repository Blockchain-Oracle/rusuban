import { useSyncExternalStore } from 'react';
import { secure } from '@/lib/storage';

/**
 * Small things this device remembers about its first days with Rusuban: whether the tour was
 * seen, whether the suggested tasks were hidden, and whether sounds are on. Kept on the device
 * (not the agent), read once at start and shared by every screen that needs it.
 */
interface Prefs {
  tourDone: boolean;
  suggestionsHidden: boolean;
  sounds: boolean;
}

const KEY = 'rusuban.prefs';
const DEFAULTS: Prefs = { tourDone: false, suggestionsHidden: false, sounds: true };

let prefs: Prefs = { ...DEFAULTS };
let loaded = false;
let tourOpen = false;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

void secure
  .get(KEY)
  .then((raw) => {
    if (raw) prefs = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Prefs>) };
  })
  .catch(() => {})
  .finally(() => {
    loaded = true;
    emit();
  });

function save(patch: Partial<Prefs>) {
  prefs = { ...prefs, ...patch };
  emit();
  void secure.set(KEY, JSON.stringify(prefs)).catch(() => {});
}

interface Snapshot {
  loaded: boolean;
  prefs: Prefs;
  tourOpen: boolean;
}
let snapshot: Snapshot = { loaded, prefs, tourOpen };
const read = () => {
  if (snapshot.loaded !== loaded || snapshot.prefs !== prefs || snapshot.tourOpen !== tourOpen)
    snapshot = { loaded, prefs, tourOpen };
  return snapshot;
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useFirstRun() {
  return useSyncExternalStore(subscribe, read, read);
}

export const soundsOn = () => prefs.sounds;
export const setSounds = (on: boolean) => save({ sounds: on });
export const hideSuggestions = () => save({ suggestionsHidden: true });

export function openTour() {
  tourOpen = true;
  emit();
}
export function closeTour() {
  tourOpen = false;
  save({ tourDone: true });
}

/**
 * Notes that type themselves in: ones that arrived in the last few minutes and that this screen
 * hasn't shown yet. Everything older (yesterday's thread, a reload) appears at once.
 */
const typed = new Set<string>();
const FRESH_MS = 3 * 60_000;
export function claimTyping(id: string, at: number): boolean {
  if (typed.has(id)) return false;
  typed.add(id);
  return Date.now() - at < FRESH_MS;
}
