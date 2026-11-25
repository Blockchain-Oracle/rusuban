import { randomBytes } from 'node:crypto';
import { MS } from '@rusuban/shared';
import { and, asc, eq, isNull, notInArray } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { activity, ledgerBatches, sideEffects } from '../db/schema.ts';
import { rusubanFolders, uploadFile } from '../integrations/box.ts';
import { clock } from './clock.ts';
import { gateway } from './gateway.ts';
import { onTimer } from './worker.ts';

/**
 * The off-Sprite ledger in Box (PLAN S01, §2.8.1): what the agent did, mirrored as append-only
 * JSONL files in `Rusuban/Ledger/`, one file per batch, so a Rewind of the Sprite can never make
 * the agent forget what it already sent. Only new files, because the free Box plan keeps one
 * version and the connector forwards no deletes. Paths follow the connector's usage snippet:
 * API under /2.0, uploads under /upload (probe 2026-11-25).
 */

const FLUSH_EVERY_MS = 15 * MS.minute;
const BATCH_LIMIT = 500;
/** Routine check-ins are not actions; they stay out of the ledger. */
const NOT_LEDGERED = ['tick'];
export async function flushLedger(db: Db, log: (m: string) => void): Promise<number> {
  const gw = await gateway(db, log);
  if (!gw?.has('box')) return 0;

  const rows = db
    .select()
    .from(activity)
    .where(and(isNull(activity.ledgerBatchId), notInArray(activity.kind, NOT_LEDGERED)))
    .orderBy(asc(activity.id))
    .limit(BATCH_LIMIT)
    .all();
  const effects = db
    .select()
    .from(sideEffects)
    .where(isNull(sideEffects.ledgerBatchId))
    .orderBy(asc(sideEffects.id))
    .limit(BATCH_LIMIT)
    .all();
  if (rows.length + effects.length === 0) return 0;

  const { ledger } = await rusubanFolders(db, gw);
  // Time + batch + random: a restored database reuses batch numbers, but never this name.
  const stamp = new Date(clock.now()).toISOString().replace(/[-:]/g, '').slice(0, 15);
  const batch = db
    .insert(ledgerBatches)
    .values({
      name: 'pending',
      activityCount: rows.length,
      sideEffectCount: effects.length,
    })
    .returning()
    .get();
  const name = `ledger-${stamp}-${batch.id}-${randomBytes(3).toString('hex')}.jsonl`;
  const lines = [
    ...rows.map((r) => JSON.stringify({ type: 'activity', ...r })),
    ...effects.map((e) => JSON.stringify({ type: 'side_effect', ...e })),
  ];

  try {
    const fileId = await uploadFile(
      gw,
      ledger,
      name,
      `${lines.join('\n')}\n`,
      'application/x-ndjson',
    );
    db.transaction(
      (tx) => {
        tx.update(ledgerBatches)
          .set({ name, status: 'uploaded', boxFileId: fileId })
          .where(eq(ledgerBatches.id, batch.id))
          .run();
        for (const r of rows)
          tx.update(activity).set({ ledgerBatchId: batch.id }).where(eq(activity.id, r.id)).run();
        for (const e of effects)
          tx.update(sideEffects)
            .set({ ledgerBatchId: batch.id })
            .where(eq(sideEffects.id, e.id))
            .run();
      },
      { behavior: 'immediate' },
    );
    return rows.length + effects.length;
  } catch (err) {
    db.update(ledgerBatches)
      .set({ name, status: 'failed', error: String(err).slice(0, 500) })
      .where(eq(ledgerBatches.id, batch.id))
      .run();
    throw err;
  }
}

onTimer('ledger.flush', async (_timer, { db, log }) => {
  await flushLedger(db, log);
  return clock.now() + FLUSH_EVERY_MS;
});
