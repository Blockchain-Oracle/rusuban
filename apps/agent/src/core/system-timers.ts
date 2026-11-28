import { MS } from '@rusuban/shared';
import type { Db } from '../db/client.ts';
import { clock } from './clock.ts';
import { ensureTimer } from './timers.ts';

/**
 * Housekeeping and polling timers every agent runs. Ensured at boot and on every drain, so one
 * that gave up after repeated failures (a long outage) comes back on the next wake. Pollers start
 * a minute after boot so a fresh agent fills Home quickly.
 */
const SYSTEM_TIMERS = [
  { kind: 'events.prune', firstMs: MS.day },
  { kind: 'gateway.refresh', firstMs: MS.hour },
  { kind: 'ledger.flush', firstMs: 15 * MS.minute },
  { kind: 'push.receipts', firstMs: 15 * MS.minute },
  { kind: 'poll.gmail', firstMs: MS.minute },
  { kind: 'poll.calendar', firstMs: MS.minute },
  { kind: 'poll.drive', firstMs: 2 * MS.minute },
  { kind: 'poll.agentmail', firstMs: MS.minute },
  { kind: 'poll.slack', firstMs: 2 * MS.minute },
  { kind: 'poll.box', firstMs: 3 * MS.minute },
  // Mail the owner sent that nobody answered (Inbox → Waiting).
  { kind: 'poll.waiting', firstMs: 5 * MS.minute },
] as const;

export function ensureSystemTimers(db: Db): void {
  const now = clock.now();
  for (const t of SYSTEM_TIMERS) ensureTimer(db, { kind: t.kind, dueAt: now + t.firstMs });
}
