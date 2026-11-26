import { spawn } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { MS, REWIND } from '@rusuban/shared';
import { createCheckpoint, insideSprite, listCheckpoints } from '@rusuban/sprites';
import { and, desc, eq, inArray, isNotNull, isNull, lt, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { canonicalJson } from '../approvals/canonical.ts';
import type { Db } from '../db/client.ts';
import {
  activity,
  approvals,
  devices,
  memories,
  outbox,
  pairingCodes,
  rules,
  shareLinks,
} from '../db/schema.ts';
import { ensureFolder, rusubanFolders, uploadFile } from '../integrations/box.ts';
import { recordActivity } from './activity.ts';
import { clock } from './clock.ts';
import { appendEvent, GLOBAL_STREAM } from './events.ts';
import { gateway } from './gateway.ts';
import { gateState, setGate } from './hold.ts';
import { getSetting, setSetting } from './settings.ts';
import { setSourceOff, sourcesOff } from './sources.ts';

/**
 * Rewind (PLAN C19, §2.8.1). A checkpoint restore puts the whole disk back, database included, so
 * before restoring the agent writes a manifest to Box (off the Sprite): what must survive. On the
 * next boot, before anything runs or sends, it reads the newest manifest back and applies it:
 *  - revoked devices stay revoked; disconnected sources stay disconnected;
 *  - rules that only made Rusuban stricter come back, revoked rules stay revoked (an "allow"
 *    added since is gone and must be confirmed again);
 *  - every send that left keeps the status it had, so nothing is sent twice;
 *  - every card that was waiting or approved expires, so each is asked again, never run;
 *  - facts forgotten since stay forgotten; share links revoked since stay revoked.
 *
 * Box is only storage, never authority (Codex S09 #1): a manifest counts only if it is signed
 * with this agent's own key (kept in its database, created before any checkpoint a Rewind may
 * use), names this agent, is recent, was never applied here, and is newer than everything in this
 * database (which is true only after a restore).
 */

const ID_FORMAT = /^v\d+$/;
const KEY = 'rewind.key';
const AGENT_ID = 'agent.id';
/** When this agent first ran Rewind-aware code; older checkpoints can't be rewound to. */
const SINCE = 'rewind.since';
const APPLIED = 'rewind.applied';
/** Manifests older than this are never applied. */
const MAX_AGE_MS = 30 * MS.day;
/** At boot, how many of the newest manifest files are read and checked. */
const CANDIDATES = 5;
/** At boot the Box check is retried this long before held sends are asked again. */
const BOOT_GIVE_UP_MS = 15 * MS.minute;
/** This process's start: rows written by this boot (recovery, check-ins) don't count as history. */
const PROCESS_START = Date.now();

const status = z.string().max(20);
const manifestSchema = z.object({
  v: z.literal(1),
  id: z.string().regex(/^rw-\d+-[a-f0-9]+$/),
  agentId: z.string().min(8).max(64),
  checkpointId: z.string().regex(ID_FORMAT),
  writtenAt: z.number().int().positive(),
  revokedDevices: z.array(z.string().max(64)).max(10_000),
  revokedRules: z.array(z.number().int()).max(10_000),
  strictRules: z
    .array(
      z.object({
        kind: z.string().max(100),
        target: z.string().max(300),
        effect: z.enum(['deny', 'ask', 'handoff']),
        scope: z.enum(['global', 'conversation']),
        conversationId: z.string().max(64).nullable(),
      }),
    )
    .max(10_000),
  /** Outbox idempotency key → the status it had (sent, uncertain, sending). */
  sent: z.record(z.string().max(200), status),
  /** Approval id → the status it had (done, consumed, uncertain, not_run). */
  ran: z.record(z.string().max(64), status),
  liveMemoryIds: z.array(z.number().int()).max(1_000_000),
  revokedShares: z.array(z.string().max(64)).max(10_000),
  sourcesOff: z.array(z.string().max(40)).max(50),
  sig: z.string().regex(/^[a-f0-9]{64}$/),
});
export type RewindManifest = z.infer<typeof manifestSchema>;

/** Creates this agent's id and manifest key the first time (kept in its own database). */
export function ensureRewindKeys(db: Db): void {
  if (!getSetting<string>(db, KEY)) {
    setSetting(db, KEY, randomBytes(32).toString('hex'));
    setSetting(db, AGENT_ID, randomBytes(12).toString('hex'));
    setSetting(db, SINCE, clock.now());
  }
}

function signature(key: string, body: Omit<RewindManifest, 'sig'>): string {
  return createHmac('sha256', key).update(canonicalJson(body)).digest('hex');
}

export function signManifest(db: Db, body: Omit<RewindManifest, 'sig'>): RewindManifest {
  const key = getSetting<string>(db, KEY);
  if (!key) throw new Error('no rewind key');
  return { ...body, sig: signature(key, body) };
}

/** The manifest, parsed and checked against this agent's key and id; null when it doesn't hold. */
export function verifyManifest(db: Db, raw: unknown): RewindManifest | null {
  const parsed = manifestSchema.safeParse(raw);
  const key = getSetting<string>(db, KEY);
  if (!parsed.success || !key) return null;
  const { sig, ...body } = parsed.data;
  const want = Buffer.from(signature(key, body), 'hex');
  const got = Buffer.from(sig, 'hex');
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (body.agentId !== getSetting<string>(db, AGENT_ID)) return null;
  return parsed.data;
}

export interface Checkpoint {
  id: string;
  createdAt: string;
  comment: string | null;
  /** False for checkpoints older than this agent's Rewind support (Codex S09 #5). */
  rewindable: boolean;
}

export async function checkpoints(db: Db): Promise<Checkpoint[]> {
  const raw = (await listCheckpoints()) as {
    id: string;
    create_time: string;
    comment?: string;
  }[];
  const since = getSetting<number>(db, SINCE) ?? Number.POSITIVE_INFINITY;
  return (Array.isArray(raw) ? raw : [])
    .filter((c) => ID_FORMAT.test(c.id))
    .map((c) => ({
      id: c.id,
      createdAt: c.create_time,
      comment: c.comment ?? null,
      // Code that can reconcile, and the key to check manifests, are only in later checkpoints.
      rewindable: Date.parse(c.create_time) > since,
    }));
}

export async function checkpointNow(comment: string): Promise<boolean> {
  const r = await createCheckpoint(comment.slice(0, 120));
  return r.ok;
}

function buildManifest(db: Db, checkpointId: string): Omit<RewindManifest, 'sig'> {
  return {
    v: 1,
    id: `rw-${clock.now()}-${randomBytes(3).toString('hex')}`,
    agentId: getSetting<string>(db, AGENT_ID) ?? '',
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
        effect: r.effect as 'deny',
        scope: r.scope,
        conversationId: r.conversationId,
      })),
    sent: Object.fromEntries(
      db
        .select({ key: outbox.idempotencyKey, status: outbox.status })
        .from(outbox)
        .where(inArray(outbox.status, ['sending', 'sent', 'uncertain']))
        .all()
        .map((o) => [o.key, o.status]),
    ),
    ran: Object.fromEntries(
      db
        .select({ id: approvals.id, status: approvals.status })
        .from(approvals)
        .where(inArray(approvals.status, ['consumed', 'done', 'uncertain', 'not_run']))
        .all()
        .map((a) => [a.id, a.status]),
    ),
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
 * Starts a Rewind (Codex S09 #4): the gate closes first (the API takes no changes, the worker
 * finishes its pass and stops), then the manifest is built from a still database, uploaded and
 * confirmed by Box, and only then is the Sprite asked to restore. Any failure reopens the gate.
 */
export async function startRewind(
  db: Db,
  log: (m: string) => void,
  idle: () => Promise<void>,
  checkpointId: string,
  byDeviceId: string,
): Promise<{ ok: true; manifestId: string } | { ok: false; error: string }> {
  if (!insideSprite()) return { ok: false, error: 'not_on_a_sprite' };
  if (!ID_FORMAT.test(checkpointId)) return { ok: false, error: 'bad_checkpoint' };
  if (gateState() !== 'ready') return { ok: false, error: 'busy' };
  const pick = (await checkpoints(db)).find((c) => c.id === checkpointId);
  if (!pick) return { ok: false, error: 'unknown_checkpoint' };
  if (!pick.rewindable) return { ok: false, error: 'checkpoint_too_old' };
  const gw = await gateway(db, log);
  if (!gw?.has('box')) return { ok: false, error: 'box_unavailable' };

  setGate('rewinding');
  try {
    await idle();
    const manifest = signManifest(db, buildManifest(db, checkpointId));
    const folder = await rewindFolder(db, gw);
    const fileId = await uploadFile(
      gw,
      folder,
      `${manifest.id}.json`,
      JSON.stringify(manifest),
      'application/json',
    );
    if (!fileId) throw new Error('manifest_not_saved');
    // Written before the restore: a boot that still has this row was never restored.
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
      child.on('error', (err) => {
        log(`[rewind] restore failed to start: ${String(err)}`);
        setGate('ready');
      });
      child.unref();
    }, REWIND.restoreDelayMs);
    return { ok: true, manifestId: manifest.id };
  } catch (err) {
    setGate('ready');
    log(`[rewind] not started: ${String(err)}`);
    return { ok: false, error: 'manifest_not_saved' };
  }
}

async function rewindFolder(db: Db, gw: NonNullable<Awaited<ReturnType<typeof gateway>>>) {
  const known = getSetting<string>(db, 'box.rewindFolder');
  if (known) return known;
  const { root } = await rusubanFolders(db, gw);
  const id = await ensureFolder(gw, root, REWIND.folder);
  setSetting(db, 'box.rewindFolder', id);
  return id;
}

/** The newest manifest that checks out (by its own signed time, never by file name). */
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
  const files = (page.entries ?? [])
    .filter((e) => e.type === 'file' && /^rw-\d+-[a-f0-9]+\.json$/.test(e.name))
    .sort((a, b) => Number(b.name.split('-')[1]) - Number(a.name.split('-')[1]))
    .slice(0, CANDIDATES);
  let best: RewindManifest | null = null;
  for (const f of files) {
    try {
      const res = await gw.fetch('box', `/2.0/files/${f.id}/content`);
      const m = verifyManifest(db, await res.json());
      if (m && (!best || m.writtenAt > best.writtenAt)) best = m;
    } catch {
      // An unreadable file is skipped like a forged one.
    }
  }
  return best;
}

/** Should this verified manifest be applied to this database? */
export function manifestApplies(db: Db, m: RewindManifest, now = clock.now()): boolean {
  if (now - m.writtenAt > MAX_AGE_MS || m.writtenAt > now + MS.minute) return false;
  if (getSetting<string>(db, APPLIED) === m.id) return false;
  const seen = db
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(
        inArray(activity.kind, ['rewind_started', 'rewind_applied']),
        sql`json_extract(${activity.detail}, '$.manifestId') = ${m.id}`,
      ),
    )
    .get();
  if (seen) return false;
  // Only a restored database is older than the manifest written just before its restore.
  const newest = db
    .select({ at: activity.at })
    .from(activity)
    .where(sql`${activity.at} < ${PROCESS_START}`)
    .orderBy(desc(activity.at))
    .get();
  return !newest || newest.at < m.writtenAt;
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
      // Codes made before the restore and not yet used are dead too.
      tx.update(pairingCodes)
        .set({ expiresAt: now })
        .where(and(isNull(pairingCodes.usedAt), sql`${pairingCodes.expiresAt} > ${now}`))
        .run();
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
              eq(rules.effect, r.effect),
              eq(rules.scope, r.scope),
            ),
          )
          .get();
        if (exists) continue;
        tx.insert(rules)
          .values({ ...r, note: 'Kept through a Rewind' })
          .run();
        c.rulesRestored++;
      }
      // Sends that left keep the status they had (Codex S09 #14): never sent twice.
      c.sent = 0;
      for (const [key, was] of Object.entries(m.sent)) {
        c.sent += tx
          .update(outbox)
          .set({
            status: was === 'sent' ? 'sent' : 'uncertain',
            error: 'state kept through a Rewind',
          })
          .where(
            and(
              eq(outbox.idempotencyKey, key),
              inArray(outbox.status, ['queued', 'sending', 'uncertain']),
            ),
          )
          .run().changes;
      }
      c.ran = 0;
      for (const [id, was] of Object.entries(m.ran)) {
        const next = was === 'consumed' ? 'uncertain' : (was as 'done');
        c.ran += tx
          .update(approvals)
          .set({ status: next, result: { note: 'Ran before a Rewind.' } })
          .where(
            and(
              eq(approvals.id, id),
              inArray(approvals.status, ['pending', 'approved', 'consumed', 'uncertain']),
            ),
          )
          .run().changes;
      }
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
 * At boot, before anything runs (Codex S09 #2, #3): the gate stays closed while the newest
 * manifest is read and, if it belongs to a restore of this database, applied. When Box can't be
 * read the check is retried every minute; after BOOT_GIVE_UP_MS the gate opens and every send
 * queued before this boot is cancelled and its card asked again, since it can't be told apart
 * from one a restore brought back.
 */
export async function reconcileAtBoot(db: Db, log: (m: string) => void): Promise<void> {
  ensureRewindKeys(db);
  setGate('checking');
  const bootAt = clock.now();
  for (;;) {
    try {
      const found = await Promise.race([
        newestManifest(db, log),
        new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), REWIND.bootCheckTimeoutMs)),
      ]);
      if (found !== 'timeout') {
        // No Box connector at all: nothing could ever have been written there.
        if (found !== 'unavailable' && found && manifestApplies(db, found)) {
          applyManifest(db, found);
          log(`[rewind] applied manifest ${found.id}`);
        }
        break;
      }
    } catch (err) {
      log(`[rewind] boot check failed: ${String(err)}`);
    }
    if (clock.now() - bootAt > BOOT_GIVE_UP_MS) {
      askAgainQueuedBefore(db, bootAt);
      break;
    }
    await new Promise((r) => setTimeout(r, MS.minute));
  }
  setGate('ready');
}

function askAgainQueuedBefore(db: Db, bootAt: number): void {
  const held = db
    .update(outbox)
    .set({ status: 'cancelled', error: "held after a restart: Box couldn't be checked" })
    .where(and(eq(outbox.status, 'queued'), lt(outbox.createdAt, bootAt)))
    .returning({ approvalId: outbox.approvalId })
    .all();
  const ids = held.map((o) => o.approvalId).filter((x): x is string => Boolean(x));
  if (ids.length)
    db.update(approvals)
      .set({
        status: 'expired',
        result: { note: 'Held after a restart: ask again if you still want it.' },
      })
      .where(and(inArray(approvals.id, ids), eq(approvals.status, 'approved')))
      .run();
  recordActivity(db, {
    kind: 'rewind_check',
    title: `Couldn't read the Rewind record in Box; ${ids.length} waiting send(s) will be asked again`,
    startedBy: 'system',
    outcome: ids.length ? 'not_run' : 'info',
  });
}
