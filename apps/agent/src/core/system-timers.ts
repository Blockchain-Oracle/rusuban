import { MS } from '@rusuban/shared';
import type { Db } from '../db/client.ts';
import { clock } from './clock.ts';
import { ensureTimer } from './timers.ts';

/**
 * Housekeeping timers every agent runs. Ensured at boot and on every drain, so one that gave up
 * after repeated failures (a long Box or Expo outage) comes back on the next wake.
 */
const SYSTEM_TIMERS = [
  { kind: 'events.prune', everyMs: MS.day },
  { kind: 'gateway.refresh', everyMs: MS.hour },
  { kind: 'ledger.flush', everyMs: 15 * MS.minute },
  { kind: 'push.receipts', everyMs: 15 * MS.minute },
] as const;

export function ensureSystemTimers(db: Db): void {
  const now = clock.now();
  for (const t of SYSTEM_TIMERS) ensureTimer(db, { kind: t.kind, dueAt: now + t.everyMs });
}
