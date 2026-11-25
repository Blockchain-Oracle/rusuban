import { randomBytes } from 'node:crypto';
import { MS } from '@rusuban/shared';
import { type GatewayClient, GatewayError } from '@rusuban/sprites';
import { and, asc, eq, isNull, notInArray } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { activity, ledgerBatches, sideEffects } from '../db/schema.ts';
import { clock } from './clock.ts';
import { gateway } from './gateway.ts';
import { getSetting, setSetting } from './settings.ts';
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
const FOLDERS_SETTING = 'box.folders';

interface BoxFolders {
  root: string;
  ledger: string;
}

async function findChild(gw: GatewayClient, parent: string, name: string): Promise<string> {
  const page = await gw.json<{ entries?: { id: string; name: string; type: string }[] }>(
    'box',
    `/2.0/folders/${parent}/items?fields=id,name,type&limit=1000`,
  );
  const hit = page.entries?.find((e) => e.type === 'folder' && e.name === name);
  if (!hit) throw new Error(`Box folder "${name}" exists but was not found under ${parent}`);
  return hit.id;
}

async function ensureFolder(gw: GatewayClient, parent: string, name: string): Promise<string> {
  try {
    const created = await gw.json<{ id: string }>('box', '/2.0/folders', {
      method: 'POST',
      body: JSON.stringify({ name, parent: { id: parent } }),
      retries: 0,
    });
    return created.id;
  } catch (err) {
    if (err instanceof GatewayError && err.status === 409) return findChild(gw, parent, name);
    throw err;
  }
}

async function folders(db: Db, gw: GatewayClient): Promise<BoxFolders> {
  const known = getSetting<BoxFolders>(db, FOLDERS_SETTING);
  if (known) return known;
  const root = await ensureFolder(gw, '0', 'Rusuban');
  const ledger = await ensureFolder(gw, root, 'Ledger');
  const value = { root, ledger };
  setSetting(db, FOLDERS_SETTING, value);
  return value;
}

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

  const { ledger } = await folders(db, gw);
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

  const form = new FormData();
  form.append('attributes', JSON.stringify({ name, parent: { id: ledger } }));
  form.append('file', new Blob([`${lines.join('\n')}\n`], { type: 'application/x-ndjson' }), name);
  try {
    // Plain fetch, not json(): FormData must set its own multipart content type and boundary.
    const res = await gw.fetch('box', '/upload/files/content', {
      method: 'POST',
      body: form,
      retries: 0,
    });
    const uploaded = (await res.json()) as { entries?: { id: string }[] };
    const fileId = uploaded.entries?.[0]?.id ?? null;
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
