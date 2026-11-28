import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { GatewayClient } from '@rusuban/sprites';
import { inArray, ne, sql } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { gateway } from '../../core/gateway.ts';
import { getSetting, setSetting } from '../../core/settings.ts';
import { onDrain } from '../../core/worker.ts';
import type { Db } from '../../db/client.ts';
import {
  activity,
  approvals,
  appVersions,
  briefs,
  calls,
  caseEvents,
  cases,
  codeFiles,
  codeTasks,
  conversations,
  errands,
  events,
  inboxEvents,
  items,
  memories,
  messages,
  miniApps,
  moneyChecks,
  outbox,
  pairingCodes,
  paymentChecks,
  payments,
  research,
  routineRuns,
  routines,
  rules,
  runs,
  shareLinks,
  uploads,
  watcherHits,
  watchers,
} from '../../db/schema.ts';
import { clearNamespace, knownSources } from '../memory/memory.ts';
import { ensureAgentThread } from '../notes/notes.ts';

/**
 * Erase everything on the owner's own agent (You → Settings → Erase all data): every thread and
 * message, everything it read and sorted, what it remembered (on Pinecone too), money it found,
 * every job and its files (recordings, page pictures), cards, rules, routines and the activity
 * log. All in one go, or nothing.
 *
 * What stays, and the owner is told so: the Sprite itself, its connectors and the accounts it is
 * connected to, the devices paired with it (this one stays signed in), settings like the time
 * zone, this month's usage (so a limit can't be reset by erasing), the record of what was
 * already sent (so Rewind never sends anything twice), and copies kept outside the agent: the
 * Box ledger, Rewind checkpoints, and files saved to Drive or Box. Deleting the agent itself is
 * the installer's `--uninstall`.
 */

/** Settings that are the owner's personal data, not how the agent is set up. */
const PERSONAL_SETTINGS = ['owner.name', 'triage.senders', 'apps.resume', 'public.showName'];

export interface Erased {
  threads: number;
  items: number;
  memories: number;
  jobs: number;
  cards: number;
  /** Pinecone namespaces not cleared yet (retried on every drain). */
  remotePending: string[];
}

export async function eraseEverything(
  db: Db,
  config: Config,
  gw: GatewayClient | null,
): Promise<Erased> {
  const sources = knownSources(db);
  const n = (table: typeof items | typeof conversations | typeof memories | typeof approvals) =>
    db.select({ n: sql<number>`count(*)` }).from(table).get()?.n ?? 0;
  const before = {
    threads: n(conversations),
    items: n(items),
    memories: n(memories),
    cards: n(approvals),
    jobs:
      (db.select({ n: sql<number>`count(*)` }).from(calls).get()?.n ?? 0) +
      (db.select({ n: sql<number>`count(*)` }).from(errands).get()?.n ?? 0) +
      (db.select({ n: sql<number>`count(*)` }).from(research).get()?.n ?? 0) +
      (db.select({ n: sql<number>`count(*)` }).from(watchers).get()?.n ?? 0) +
      (db.select({ n: sql<number>`count(*)` }).from(codeTasks).get()?.n ?? 0) +
      (db.select({ n: sql<number>`count(*)` }).from(miniApps).get()?.n ?? 0),
  };
  db.transaction((tx) => {
    // Children before parents (foreign keys), then everything else.
    tx.delete(messages).run();
    tx.delete(runs).run();
    tx.delete(conversations).run();
    tx.delete(caseEvents).run();
    tx.delete(cases).run();
    tx.delete(watcherHits).run();
    tx.delete(watchers).run();
    tx.delete(codeFiles).run();
    tx.delete(codeTasks).run();
    tx.delete(shareLinks).run();
    tx.delete(appVersions).run();
    tx.delete(miniApps).run();
    tx.delete(routineRuns).run();
    tx.delete(routines).run();
    for (const t of [
      items,
      briefs,
      memories,
      moneyChecks,
      payments,
      paymentChecks,
      calls,
      errands,
      research,
      uploads,
      rules,
      inboxEvents,
      activity,
      events,
      pairingCodes,
    ])
      tx.delete(t).run();
    // Cards: all of them, except one being carried out right now (it finishes, and is
    // recorded); approved sends still queued are cancelled with their cards.
    tx.delete(approvals).where(ne(approvals.status, 'consumed')).run();
    tx.delete(outbox)
      .where(inArray(outbox.status, ['queued']))
      .run();
    for (const k of PERSONAL_SETTINGS) setSetting(tx as unknown as Db, k, null);
    // Owed in the same write as the local delete: what it remembered on Pinecone is cleared
    // below and retried until Pinecone confirms, so a failure is never lost or reported done.
    owe(tx as unknown as Db, sources);
  });
  for (const dir of ['calls', 'errands', 'measure'])
    rmSync(join(config.DATA_DIR, dir), { recursive: true, force: true });
  const remotePending = await retryRemoteErase(db, gw);
  ensureAgentThread(db);
  recordActivity(db, {
    kind: 'account_erased',
    title: 'Erased all data on this agent',
    startedBy: 'you',
    // Not 'done' while Pinecone still holds what it remembered.
    outcome: remotePending.length ? 'uncertain' : 'done',
    detail: { at: clock.now(), ...before, remotePending },
  });
  appendEvent(db, GLOBAL_STREAM, 'erased', { at: clock.now() });
  return { ...before, remotePending };
}

// ── Memory on Pinecone: owed until Pinecone confirms ───────────────────────

const PENDING = 'erase.remotePending';

/** Pinecone namespaces an erase still has to clear. */
export function remotePending(db: Db): string[] {
  return getSetting<string[]>(db, PENDING) ?? [];
}

function owe(db: Db, namespaces: string[]): void {
  setSetting(db, PENDING, [...new Set([...remotePending(db), ...namespaces])]);
}

/**
 * Tries each namespace still owed; keeps any that failed (or that can't be checked without the
 * gateway) for the next try. Returns what is still owed.
 */
export async function retryRemoteErase(db: Db, gw: GatewayClient | null): Promise<string[]> {
  const left: string[] = [];
  for (const ns of remotePending(db)) {
    const r = await clearNamespace(gw, ns).catch(() => 'failed' as const);
    if (r === 'failed' || r === 'unknown') left.push(ns);
  }
  setSetting(db, PENDING, left);
  return left;
}

// Every drain retries what's owed until it's gone.
onDrain('erase.remote', async ({ db, log }) => {
  if (!remotePending(db).length) return 0;
  const gw = await gateway(db, log).catch(() => null);
  const left = await retryRemoteErase(db, gw);
  if (!left.length)
    recordActivity(db, {
      kind: 'account_erased_remote',
      title: 'Finished erasing memory on Pinecone',
      startedBy: 'system',
      outcome: 'done',
    });
  return 1;
});
