import type { Db } from '../db/client.ts';

/**
 * "This app works again": told when an app is connected or reconnected, so whatever stopped
 * because it wasn't there (a save to Drive, a calendar card) can finish. Kept here, with no
 * imports, so the apps modules and the brain can both use it without importing each other.
 */
type Listener = (db: Db, slug: string) => void;
const listeners: Listener[] = [];

export function onAppBack(fn: Listener): void {
  listeners.push(fn);
}

export function appBack(db: Db, slug: string): void {
  for (const fn of listeners) fn(db, slug);
}
