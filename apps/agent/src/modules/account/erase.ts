import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { GatewayClient } from '@rusuban/sprites';
import { eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import { gateway } from '../../core/gateway.ts';
import { setSetting } from '../../core/settings.ts';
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
  dataTables,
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
  paperFolders,
  papers,
  paymentChecks,
  payments,
  research,
  routineRuns,
  routines,
  rules,
  runs,
  shareLinks,
  timers,
  uploads,
  watcherHits,
  watchers,
} from '../../db/schema.ts';
import { cancelTask } from '../code/code.ts';
import {
  drainOwedRemote,
  knownSources,
  markPineconeUsed,
  namespaceOf,
  nextMemoryEpoch,
  owedRemote,
  oweRemote,
  payOwedRemote,
} from '../memory/memory.ts';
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

/** Work that can't be stopped halfway: erase waits for it (a few minutes at most). */
export class EraseBusy extends Error {
  readonly what: string;
  constructor(what: string) {
    super(`${what} is still running. Erase when it ends; it takes a few minutes at most.`);
    this.what = what;
  }
}

/** Timers about things the erase removes (the agent's own pollers and brief stay). */
const PERSONAL_TIMERS = [
  'watcher.check',
  'approval.remind',
  'approval.expire',
  'case.chase',
  'routine.run',
  'prep',
];

export async function eraseEverything(
  db: Db,
  config: Config,
  gw: GatewayClient | null,
): Promise<Erased> {
  // A call on the line or research halfway can't be stopped: erase says so instead of leaving
  // them to write into what was just erased.
  const ringing = db
    .select({ n: sql<number>`count(*)` })
    .from(calls)
    .where(inArray(calls.status, ['dialing', 'in_progress', 'processing']))
    .get()?.n;
  if (ringing) throw new EraseBusy(ringing === 1 ? 'A call' : `${ringing} calls`);
  const reading = db
    .select({ n: sql<number>`count(*)` })
    .from(research)
    .where(eq(research.status, 'running'))
    .get()?.n;
  if (reading) throw new EraseBusy('Research');
  // Errands stop (their browser closes) and code tasks are cancelled before their rows go.
  db.update(errands)
    .set({ status: 'stopped', endedAt: clock.now() })
    .where(
      inArray(errands.status, [
        'awaiting_ok',
        'running',
        'waiting_card',
        'owner_driving',
        'needs_you',
      ]),
    )
    .run();
  for (const t of db
    .select({ id: codeTasks.id })
    .from(codeTasks)
    .where(inArray(codeTasks.status, ['queued', 'fetching', 'running']))
    .all())
    await cancelTask(db, config, t.id).catch(() => undefined);
  const sources = knownSources(db);
  // Rows that were on Pinecone: after this, "no Pinecone now" can't mean "nothing there".
  if (db.select({ id: memories.id }).from(memories).where(isNotNull(memories.pineconeId)).get())
    markPineconeUsed(db);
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
    tx.delete(papers).run();
    tx.delete(paperFolders).run();
    tx.delete(dataTables).run();
    tx.delete(timers)
      .where(or(isNotNull(timers.doneAt), inArray(timers.kind, PERSONAL_TIMERS)))
      .run();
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
    // What was sent stays recorded (so Rewind never sends it twice), without its words.
    tx.update(outbox).set({ payload: {}, result: null }).where(ne(outbox.status, 'sending')).run();
    for (const k of PERSONAL_SETTINGS) setSetting(tx as unknown as Db, k, null);
    // Owed in the same write as the local delete: what it remembered on Pinecone is cleared
    // below and retried until Pinecone confirms, so a failure is never lost or reported done.
    // From now on memory is written to new namespaces, which a late clear never touches.
    oweRemote(
      tx as unknown as Db,
      sources.map((src) => ({ ns: namespaceOf(tx as unknown as Db, src) })),
    );
    nextMemoryEpoch(tx as unknown as Db);
  });
  for (const dir of ['calls', 'errands', 'measure', 'papers', 'uploads'])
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

/** Pinecone namespaces (and records) still to clear, for the erase answer and the app. */
export function remotePending(db: Db): string[] {
  return [...new Set(owedRemote(db).map((o) => o.ns))];
}

/** Tries everything owed; returns what is still owed (kept for the next drain). */
export async function retryRemoteErase(db: Db, gw: GatewayClient | null): Promise<string[]> {
  await payOwedRemote(db, gw);
  return remotePending(db);
}

// Every drain retries what's owed until it's gone.
onDrain('erase.remote', async ({ db, log }) => {
  if (!owedRemote(db).length) return 0;
  const gw = await gateway(db, log).catch(() => null);
  const paid = await drainOwedRemote(db, gw);
  if (paid && !owedRemote(db).length)
    recordActivity(db, {
      kind: 'account_erased_remote',
      title: 'Finished clearing memory on Pinecone',
      startedBy: 'system',
      outcome: 'done',
    });
  return paid ? 1 : 0;
});
