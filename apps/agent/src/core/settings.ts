import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { settings } from '../db/schema.ts';
import { clock } from './clock.ts';

export function getSetting<T>(db: Db, key: string): T | undefined {
  const row = db.select().from(settings).where(eq(settings.key, key)).get();
  return row?.value as T | undefined;
}

/** Removes a setting. (A null value is not a setting: the column is NOT NULL.) */
export function deleteSetting(db: Db, key: string): void {
  db.delete(settings).where(eq(settings.key, key)).run();
}

export function setSetting(db: Db, key: string, value: unknown): void {
  if (value === null || value === undefined) {
    deleteSetting(db, key);
    return;
  }
  db.insert(settings)
    .values({ key, value, updatedAt: clock.now() })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: clock.now() } })
    .run();
}
