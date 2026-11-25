import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { PAIRING } from '@rusuban/shared';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { clock } from '../core/clock.ts';
import type { Db } from '../db/client.ts';
import { type DevicePlatform, type DeviceRole, devices, pairingCodes } from '../db/schema.ts';

/**
 * Pairing codes and device tokens (PLAN §2.7, §2.8.14). A code is 6 digits, lives 10 minutes,
 * works once, and dies after 5 wrong guesses. A wrong guess can't be tied to one code, so every
 * live code counts it; with one code open at a time (the usual case) that is exact.
 */

export type Device = typeof devices.$inferSelect;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const CODE_MAX = 10 ** PAIRING.codeDigits;
const CODE_RETRIES = 5;

const liveCode = (now: number) =>
  and(
    isNull(pairingCodes.usedAt),
    gt(pairingCodes.expiresAt, now),
    lt(pairingCodes.wrongAttempts, PAIRING.maxWrongAttempts),
  );

export function createPairingCode(
  db: Db,
  opts: { role: DeviceRole; label?: string },
): { code: string; expiresAt: number } {
  const now = clock.now();
  for (let i = 0; i < CODE_RETRIES; i++) {
    const code = String(randomInt(0, CODE_MAX)).padStart(PAIRING.codeDigits, '0');
    const expiresAt = now + PAIRING.codeTtlMs;
    const inserted = db
      .insert(pairingCodes)
      .values({ codeHash: sha256(code), role: opts.role, label: opts.label, expiresAt })
      .onConflictDoNothing()
      .run();
    if (inserted.changes === 1) return { code, expiresAt };
  }
  throw new Error('could not create a unique pairing code');
}

export type RedeemResult =
  | { ok: true; device: Device; token: string }
  | { ok: false; reason: 'invalid' };

export function redeemPairingCode(
  db: Db,
  input: { code: string; name: string; platform: DevicePlatform },
): RedeemResult {
  const now = clock.now();
  // IMMEDIATE: read-then-write must hold the write lock from the start (the CLI writes too).
  return db.transaction(
    (tx) => {
      const code = tx
        .select()
        .from(pairingCodes)
        .where(and(eq(pairingCodes.codeHash, sha256(input.code)), liveCode(now)))
        .get();
      if (!code) {
        tx.update(pairingCodes)
          .set({ wrongAttempts: sql`${pairingCodes.wrongAttempts} + 1` })
          .where(liveCode(now))
          .run();
        return { ok: false, reason: 'invalid' } as const;
      }
      const token = randomBytes(PAIRING.deviceTokenBytes).toString('base64url');
      const device = tx
        .insert(devices)
        .values({
          id: randomUUID(),
          name: input.name,
          platform: input.platform,
          role: code.role,
          tokenHash: sha256(token),
          lastSeenAt: now,
        })
        .returning()
        .get();
      tx.update(pairingCodes)
        .set({ usedAt: now, usedByDeviceId: device.id })
        .where(eq(pairingCodes.id, code.id))
        .run();
      return { ok: true, device, token } as const;
    },
    { behavior: 'immediate' },
  );
}

const LAST_SEEN_RESOLUTION_MS = 60_000;

/** The live (not revoked) device for a bearer token; refreshes last-seen at most once a minute. */
export function deviceForToken(db: Db, token: string): Device | undefined {
  const device = db
    .select()
    .from(devices)
    .where(and(eq(devices.tokenHash, sha256(token)), isNull(devices.revokedAt)))
    .get();
  if (!device) return undefined;
  const now = clock.now();
  if (!device.lastSeenAt || now - device.lastSeenAt > LAST_SEEN_RESOLUTION_MS) {
    db.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, device.id)).run();
  }
  return device;
}

/** True while the device exists and is not revoked (open streams re-check this on each ping). */
export function deviceIsLive(db: Db, id: string): boolean {
  const row = db
    .select({ revokedAt: devices.revokedAt })
    .from(devices)
    .where(eq(devices.id, id))
    .get();
  return Boolean(row) && row?.revokedAt == null;
}

export function revokeDevice(db: Db, id: string): boolean {
  return (
    db
      .update(devices)
      .set({ revokedAt: clock.now() })
      .where(and(eq(devices.id, id), isNull(devices.revokedAt)))
      .run().changes === 1
  );
}

export function listDevices(db: Db): Device[] {
  return db.select().from(devices).all();
}
