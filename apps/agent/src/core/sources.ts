import type { Db } from '../db/client.ts';
import { getSetting, setSetting } from './settings.ts';

/**
 * Sources the owner disconnected in Rusuban (C15): their checks stop and the agent's tools for
 * them refuse, while the Sprites connector itself is removed by the owner (it needs their Sprites
 * token, which never lives on the Sprite).
 */

const SETTING = 'sources.off';

/** A copy in memory for integrations that have no database handle (Composio, Slack). */
let cache = new Set<string>();

export function loadSourcesOff(db: Db): void {
  cache = new Set(sourcesOff(db));
}

/** Is this source switched off right now? (Integrations refuse to call it.) */
export function offNow(source: string): boolean {
  return cache.has(source);
}

export function sourcesOff(db: Db): string[] {
  return getSetting<string[]>(db, SETTING) ?? [];
}

export function sourceOff(db: Db, source: string): boolean {
  return sourcesOff(db).includes(source);
}

export function setSourceOff(db: Db, source: string, off: boolean): void {
  const now = new Set(sourcesOff(db));
  if (off) now.add(source);
  else now.delete(source);
  setSetting(db, SETTING, [...now].sort());
  cache = now;
}
