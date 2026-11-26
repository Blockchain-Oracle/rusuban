import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { REWIND } from '@rusuban/shared';
import { createCheckpoint, insideSprite, listCheckpoints } from '@rusuban/sprites';
import { and, eq, inArray, isNotNull, isNull, lt, notInArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { activity, approvals, devices, memories, outbox, rules, shareLinks } from '../db/schema.ts';
import { ensureFolder, rusubanFolders, uploadFile } from '../integrations/box.ts';
import { recordActivity } from './activity.ts';
import { clock } from './clock.ts';
import { appendEvent, GLOBAL_STREAM } from './events.ts';
import { gateway } from './gateway.ts';
import { holdSends } from './hold.ts';
import { getSetting, setSetting } from './settings.ts';
import { setSourceOff, sourcesOff } from './sources.ts';

/**
 * Rewind (PLAN C19, §2.8.1). A checkpoint restore puts the whole disk back, database included, so
 * before restoring the agent writes a manifest to Box (off the Sprite): what must survive. On the
 * next boot, before any send can leave, it reads the newest manifest back and applies it:
 *  - revoked devices stay revoked; disconnected sources stay disconnected;
 *  - rules that only made Rusuban stricter come back, revoked rules stay revoked (an "allow"
 *    added since is gone and must be confirmed again);
 *  - every send that already went out is marked sent, so nothing is sent twice;
 *  - every card that was waiting or approved expires, so each is asked again, never run;
 *  - facts forgotten since stay forgotten; share links revoked since stay revoked.
 */

export interface RewindManifest {
  id: string;
  checkpointId: string;
  writtenAt: number;
  revokedDevices: string[];
  revokedRules: number[];
  strictRules: {
    kind: string;
    target: string;
    effect: string;
    scope: string;
    conversationId: string | null;
  }[];
  /** Idempotency keys of sends that left (or may have). */
  sent: string[];
  /** Approvals that ran (or may have). */
  ran: string[];
  liveMemoryIds: number[];
  revokedShares: string[];
  sourcesOff: string[];
}

const APPLIED = 'rewind.applied';
const ID_FORMAT = /^v\d+$/;

export interface Checkpoint {
  id: string;
  createdAt: string;
  comment: string | null;
}

export async function checkpoints(): Promise<Checkpoint[]> {
  const raw = (await listCheckpoints()) as {
    id: string;
    create_time: string;
    comment?: string;
    is_auto?: boolean;
  }[];
  return (Array.isArray(raw) ? raw : [])
    .filter((c) => ID_FORMAT.test(c.id))
    .map((c) => ({ id: c.id, createdAt: c.create_time, comment: c.comment ?? null }));
}

export async function checkpointNow(comment: string): Promise<boolean> {
  const r = await createCheckpoint(comment.slice(0, 120));
  return r.ok;
}

function buildManifest(db: Db, checkpointId: string): RewindManifest {
  return {
    id: `rw-${clock.now()}-${randomBytes(3).toString('hex')}`,
    checkpointId,
    writtenAt: clock.now(),
    revokedDevices: db
      .select({ id: devices.id })
      .from(devices)
      .where(isNotNull(devices.revokedAt))
      .all()
      .map((d) => d.id),
    revokedRules: db
      .select({ id: rules.id })
      .from(rules)
      .where(isNotNull(rules.revokedAt))
      .all()
      .map((r) => r.id),
    strictRules: db
      .select()
      .from(rules)
      .where(and(isNull(rules.revokedAt), inArray(rules.effect, ['deny', 'ask', 'handoff'])))
      .all()
      .map((r) => ({
        kind: r.kind,
        target: r.target,
        effect: r.effect,
        scope: r.scope,
        conversationId: r.conversationId,
      })),
    sent: db
      .select({ key: outbox.idempotencyKey })
      .from(outbox)
      .where(inArray(outbox.status, ['sending', 'sent', 'uncertain']))
      .all()
      .map((o) => o.key),
    ran: db
      .select({ id: approvals.id })
      .from(approvals)
      .where(inArray(approvals.status, ['consumed', 'done', 'uncertain', 'not_run']))
      .all()
      .map((a) => a.id),
    liveMemoryIds: db
      .select({ id: memories.id })
      .from(memories)
      .all()
      .map((m) => m.id),
    revokedShares: db
      .select({ id: shareLinks.id })
      .from(shareLinks)
      .where(eq(shareLinks.status, 'revoked'))
      .all()
      .map((s) => s.id),
    sourcesOff: sourcesOff(db),
  };
}

/**
 * Starts a Rewind: checks the checkpoint, uploads the manifest (and waits for Box to confirm),
 * records it, then asks the Sprite to restore. Returns before the restore restarts everything.
 */
export async function startRewind(
  db: Db,
  log: (m: string) => void,
  checkpointId: string,
  byDeviceId: string,
): Promise<{ ok: true; manifestId: string } | { ok: false; error: string }> {
  if (!insideSprite()) return { ok: false, error: 'not_on_a_sprite' };
  if (!ID_FORMAT.test(checkpointId)) return { ok: false, error: 'bad_checkpoint' };
  const list = await checkpoints();
  if (!list.some((c) => c.id === checkpointId)) return { ok: false, error: 'unknown_checkpoint' };
  const gw = await gateway(db, log);
  if (!gw?.has('box')) return { ok: false, error: 'box_unavailable' };

  const manifest = buildManifest(db, checkpointId);
  const folder = await rewindFolder(db, gw);
  const fileId = await uploadFile(
    gw,
    folder,
    `${manifest.id}.json`,
    JSON.stringify(manifest),
    'application/json',
  );
  if (!fileId) return { ok: false, error: 'manifest_not_saved' };
  // Written before the restore: finding this row at the next boot means no restore happened.
  recordActivity(db, {
    kind: 'rewind_started',
    title: `Rewinding to checkpoint ${checkpointId}`,
    startedBy: 'you',
    outcome: 'info',
    detail: { manifestId: manifest.id, checkpointId, by: byDeviceId, boxFileId: fileId },
  });
  setTimeout(() => {
    const child = spawn('sprite-env', ['checkpoints', 'restore', checkpointId], {
      stdio: 'ignore',
      detached: true,
    });
    child.on('error', (err) => log(`[rewind] restore failed to start: ${String(err)}`));
    child.unref();
  }, REWIND.restoreDelayMs);
  return { ok: true, manifestId: manifest.id };
}

async function rewindFolder(db: Db, gw: NonNullable<Awaited<ReturnType<typeof gateway>>>) {
  const known = getSetting<string>(db, 'box.rewindFolder');
  if (known) return known;
  const { root } = await rusubanFolders(db, gw);
  const id = await ensureFolder(gw, root, REWIND.folder);
  setSetting(db, 'box.rewindFolder', id);
  return id;
}

async function newestManifest(
  db: Db,
  log: (m: string) => void,
): Promise<RewindManifest | null | 'unavailable'> {
  const gw = await gateway(db, log);
  if (!gw?.has('box')) return 'unavailable';
  const folder = await rewindFolder(db, gw);
  const page = await gw.json<{ entries?: { id: string; name: string; type: string }[] }>(
    'box',
    `/2.0/folders/${folder}/items?fields=id,name,type&limit=1000`,
  );
  // Names start with rw-<epoch ms>, so the largest number is the newest.
  const newest = (page.entries ?? [])
    .filter((e) => e.type === 'file' && /^rw-\d+-[a-f0-9]+\.json$/.test(e.name))
    .sort((a, b) => Number(b.name.split('-')[1]) - Number(a.name.split('-')[1]))[0];
  if (!newest) return null;
  const res = await gw.fetch('box', `/2.0/files/${newest.id}/content`);
  return (await res.json()) as RewindManifest;
}

export function applyManifest(db: Db, m: RewindManifest): Record<string, number> {
  const now = clock.now();
  const counts = db.transaction(
    (tx) => {
      const c: Record<string, number> = {};
      c.devices = m.revokedDevices.length
        ? tx
            .update(devices)
            .set({ revokedAt: now })
            .where(and(inArray(devices.id, m.revokedDevices), isNull(devices.revokedAt)))
            .run().changes
        : 0;
      c.rulesRevoked = m.revokedRules.length
        ? tx
            .update(rules)
            .set({ revokedAt: now })
            .where(and(inArray(rules.id, m.revokedRules), isNull(rules.revokedAt)))
            .run().changes
        : 0;
      c.rulesRestored = 0;
      for (const r of m.strictRules) {
        const exists = tx
          .select({ id: rules.id })
          .from(rules)
          .where(
            and(
              isNull(rules.revokedAt),
              eq(rules.kind, r.kind),
              eq(rules.target, r.target),
              eq(rules.effect, r.effect as 'deny'),
              eq(rules.scope, r.scope as 'global'),
            ),
          )
          .get();
        if (exists) continue;
        tx.insert(rules)
          .values({
            kind: r.kind,
            target: r.target,
            effect: r.effect as 'deny',
            scope: r.scope as 'global',
            conversationId: r.conversationId,
            note: 'Kept through a Rewind',
          })
          .run();
        c.rulesRestored++;
      }
      // Sends that already left: never again.
      c.sent = m.sent.length
        ? tx
            .update(outbox)
            .set({ status: 'sent', error: 'already sent before a Rewind' })
            .where(
              and(
                inArray(outbox.idempotencyKey, m.sent),
                inArray(outbox.status, ['queued', 'sending', 'uncertain']),
              ),
            )
            .run().changes
        : 0;
      c.ran = m.ran.length
        ? tx
            .update(approvals)
            .set({ status: 'done', result: { note: 'Ran before a Rewind.' } })
            .where(
              and(inArray(approvals.id, m.ran), inArray(approvals.status, ['pending', 'approved'])),
            )
            .run().changes
        : 0;
      // Every card still waiting (or approved, not yet sent) is asked again, never run.
      const open = tx
        .select({ id: approvals.id })
        .from(approvals)
        .where(inArray(approvals.status, ['pending', 'approved']))
        .all()
        .map((a) => a.id);
      if (open.length) {
        tx.update(outbox)
          .set({ status: 'cancelled', error: 'expired by a Rewind' })
          .where(and(inArray(outbox.approvalId, open), eq(outbox.status, 'queued')))
          .run();
        tx.update(approvals)
          .set({
            status: 'expired',
            result: { note: 'Expired by a Rewind: ask again if you still want it.' },
          })
          .where(inArray(approvals.id, open))
          .run();
      }
      c.expired = open.length;
      c.memories = tx
        .delete(memories)
        .where(m.liveMemoryIds.length ? notInArray(memories.id, m.liveMemoryIds) : sql`1 = 1`)
        .run().changes;
      c.shares = m.revokedShares.length
        ? tx
            .update(shareLinks)
            .set({ status: 'revoked', revokedAt: now, token: null })
            .where(
              and(inArray(shareLinks.id, m.revokedShares), sql`${shareLinks.status} != 'revoked'`),
            )
            .run().changes
        : 0;
      return c;
    },
    { behavior: 'immediate' },
  );
  for (const s of m.sourcesOff) setSourceOff(db, s, true);
  setSetting(db, APPLIED, m.id);
  recordActivity(db, {
    kind: 'rewind_applied',
    title: `Rewound to checkpoint ${m.checkpointId}: ${counts.expired} card(s) to ask again, ${counts.sent} send(s) kept from repeating`,
    startedBy: 'system',
    outcome: 'done',
    detail: { manifestId: m.id, ...counts },
  });
  appendEvent(db, GLOBAL_STREAM, 'rewind', { manifestId: m.id, ...counts });
  return counts;
}

/**
 * At boot, before sends: reads the newest manifest and applies it once. A manifest whose
 * "rewind_started" row is still in this database was written but never restored (the restore
 * didn't happen), so it is only marked as seen.
 */
export async function reconcileAtBoot(db: Db, log: (m: string) => void): Promise<void> {
  holdSends(true);
  const bootAt = clock.now();
  try {
    const found = await Promise.race([
      newestManifest(db, log),
      new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), REWIND.bootCheckTimeoutMs)),
    ]);
    if (found === 'timeout' || found === 'unavailable') {
      holdOverdue(db, bootAt, found);
      return;
    }
    if (!found || getSetting<string>(db, APPLIED) === found.id) return;
    const started = db
      .select({ id: activity.id })
      .from(activity)
      .where(
        and(
          eq(activity.kind, 'rewind_started'),
          sql`json_extract(${activity.detail}, '$.manifestId') = ${found.id}`,
        ),
      )
      .get();
    if (started) {
      setSetting(db, APPLIED, found.id);
      log(`[rewind] manifest ${found.id} was written but no restore happened`);
      return;
    }
    applyManifest(db, found);
    log(`[rewind] applied manifest ${found.id}`);
  } catch (err) {
    log(`[rewind] boot check failed: ${String(err)}`);
    holdOverdue(db, bootAt, 'error');
  } finally {
    holdSends(false);
  }
}

/**
 * The manifest couldn't be read: sends that were due long before this boot (only a crash or a
 * restore leaves those) don't go out on their own; their cards say they need asking again.
 */
function holdOverdue(db: Db, bootAt: number, why: string): void {
  const overdue = db
    .update(outbox)
    .set({ status: 'cancelled', error: `held after a restart (${why}): ask again` })
    .where(and(eq(outbox.status, 'queued'), lt(outbox.notBefore, bootAt - 10 * 60_000)))
    .returning({ approvalId: outbox.approvalId })
    .all();
  const ids = overdue.map((o) => o.approvalId).filter((x): x is string => Boolean(x));
  if (ids.length)
    db.update(approvals)
      .set({
        status: 'expired',
        result: { note: 'Held after a restart: ask again if you still want it.' },
      })
      .where(and(inArray(approvals.id, ids), eq(approvals.status, 'approved')))
      .run();
}
