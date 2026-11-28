import { MS, PUSH, ROUTINES } from '@rusuban/shared';
import { and, eq, inArray, isNull, lte } from 'drizzle-orm';
import { Expo, type ExpoPushMessage } from 'expo-server-sdk';
import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push';
import type { Db } from '../db/client.ts';
import { devices, pushReceipts, pushTokens } from '../db/schema.ts';
import { clock } from './clock.ts';
import { sendsHeld } from './hold.ts';
import { holdPush, quietUntil, takeHeld } from './quiet.ts';
import { getSetting, setSetting } from './settings.ts';
import { scheduleTimer } from './timers.ts';
import { onTimer } from './worker.ts';

/**
 * Push to paired devices: Expo push for iOS/Android, VAPID web push for the
 * installed web app. `data.url` deep-links to the exact screen. VAPID keys are generated on the
 * Sprite itself the first time, so the owner has nothing to set up.
 */

export interface PushMessage {
  title: string;
  body: string;
  /** App route to open on tap, e.g. `/approval/<id>`. */
  url?: string;
  /** A note about an item: the phone offers Reply (typed in the notification) and Done. */
  note?: { itemId: string };
  /**
   * A card waiting for the owner: the phone offers Approve (unlocked phones only) and Deny, or
   * only Deny for a card on the floor (a call, money, a delete), which is approved after reading.
   */
  card?: { approvalId: string; floor: boolean };
}

export interface PushOptions {
  publicUrl: string;
  deviceIds?: string[];
  /**
   * The owner chose this time (the brief, their routines, a test): it arrives even in quiet
   * hours. Everything else is held until they end.
   */
  scheduled?: boolean;
}

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

const VAPID_SETTING = 'push.vapid';
const WEB_PUSH_TTL_SECONDS = 3_600;
const GONE = new Set([404, 410]);

const expo = new Expo();

export function vapidKeys(db: Db): VapidKeys {
  const existing = getSetting<VapidKeys>(db, VAPID_SETTING);
  if (existing) return existing;
  const keys = generateVAPIDKeys();
  setSetting(db, VAPID_SETTING, keys);
  return keys;
}

function disableToken(db: Db, id: number): void {
  db.update(pushTokens).set({ disabledAt: clock.now() }).where(eq(pushTokens.id, id)).run();
}

export interface SendSummary {
  sent: number;
  failed: number;
}

/** Sends to every live token of the given devices (default: every live owner device). */
export async function sendPush(
  db: Db,
  msg: PushMessage,
  opts: PushOptions,
): Promise<SendSummary & { held?: boolean }> {
  // Nothing reaches devices before the boot Rewind check has applied revocations.
  if (sendsHeld()) {
    holdPush(db, msg);
    scheduleTimer(db, { kind: 'push.release', dueAt: clock.now() });
    return { sent: 0, failed: 0, held: true };
  }
  const until = opts.scheduled || opts.deviceIds ? null : quietUntil(db);
  if (until) {
    holdPush(db, msg);
    scheduleTimer(db, { kind: 'push.release', dueAt: until });
    return { sent: 0, failed: 0, held: true };
  }
  return deliver(db, msg, opts);
}

async function deliver(db: Db, msg: PushMessage, opts: PushOptions): Promise<SendSummary> {
  const rows = db
    .select({ token: pushTokens, role: devices.role })
    .from(pushTokens)
    .innerJoin(devices, eq(devices.id, pushTokens.deviceId))
    .where(
      and(
        isNull(pushTokens.disabledAt),
        isNull(devices.revokedAt),
        opts.deviceIds ? inArray(devices.id, opts.deviceIds) : eq(devices.role, 'owner'),
      ),
    )
    .all()
    .map((r) => r.token);
  const summary: SendSummary = { sent: 0, failed: 0 };
  const data = {
    ...(msg.url ? { url: msg.url } : {}),
    // A note names its agent, so a reply from the notification goes back only to it.
    ...(msg.note ? { itemId: msg.note.itemId, kind: 'note', agent: opts.publicUrl } : {}),
    ...(msg.card ? { approvalId: msg.card.approvalId, kind: 'card', agent: opts.publicUrl } : {}),
  };

  const expoRows = rows.filter((r) => r.kind === 'expo' && Expo.isExpoPushToken(r.token));
  const messages: ExpoPushMessage[] = expoRows.map((r) => ({
    to: r.token,
    title: msg.title,
    body: msg.body,
    data,
    sound: 'default',
    ...(msg.note ? { categoryId: 'note' } : {}),
    ...(msg.card ? { categoryId: msg.card.floor ? 'card_floor' : 'card' } : {}),
  }));
  let offset = 0;
  for (const chunk of expo.chunkPushNotifications(messages)) {
    let tickets: Awaited<ReturnType<typeof expo.sendPushNotificationsAsync>>;
    try {
      tickets = await expo.sendPushNotificationsAsync(chunk);
    } catch {
      // Expo unreachable: count this chunk as failed and carry on with the rest and web push.
      summary.failed += chunk.length;
      offset += chunk.length;
      continue;
    }
    tickets.forEach((ticket, i) => {
      const row = expoRows[offset + i];
      if (!row) return;
      if (ticket.status === 'ok') {
        summary.sent++;
        db.insert(pushReceipts)
          .values({
            ticketId: ticket.id,
            pushTokenId: row.id,
            checkAfter: clock.now() + PUSH.receiptCheckAfterMs,
          })
          .onConflictDoNothing()
          .run();
      } else {
        summary.failed++;
        if (ticket.details?.error === 'DeviceNotRegistered') disableToken(db, row.id);
      }
    });
    offset += chunk.length;
  }

  const vapid = vapidKeys(db);
  for (const row of rows.filter((r) => r.kind === 'webpush' && r.subscription)) {
    try {
      await sendNotification(
        row.subscription as NonNullable<typeof row.subscription>,
        JSON.stringify({ title: msg.title, body: msg.body, data }),
        {
          TTL: WEB_PUSH_TTL_SECONDS,
          // The subject must be a mailto: or https: URL (Safari rejects localhost).
          vapidDetails: { subject: opts.publicUrl, ...vapid },
        },
      );
      summary.sent++;
    } catch (err) {
      summary.failed++;
      if (err instanceof WebPushError && GONE.has(err.statusCode)) disableToken(db, row.id);
    }
  }
  return summary;
}

/** Expo tickets are checked 15 minutes later; unregistered devices lose their token. */
onTimer('push.receipts', async (_timer, { db }) => {
  const due = db
    .select()
    .from(pushReceipts)
    .where(and(eq(pushReceipts.status, 'pending'), lte(pushReceipts.checkAfter, clock.now())))
    .all();
  for (const ids of expo.chunkPushNotificationReceiptIds(due.map((r) => r.ticketId))) {
    const receipts = await expo.getPushNotificationReceiptsAsync(ids);
    for (const [ticketId, receipt] of Object.entries(receipts)) {
      const row = due.find((r) => r.ticketId === ticketId);
      if (!row) continue;
      const error = receipt.status === 'error' ? (receipt.details?.error ?? receipt.message) : null;
      db.update(pushReceipts)
        .set({ status: receipt.status, error })
        .where(eq(pushReceipts.id, row.id))
        .run();
      if (error === 'DeviceNotRegistered') disableToken(db, row.pushTokenId);
    }
  }
  return clock.now() + 15 * MS.minute;
});

/** Quiet hours ended: what was held arrives now (a few one by one, more as one summary). */
onTimer('push.release', async (_timer, { db, config }) => {
  if (!config.PUBLIC_URL) return undefined;
  const until = quietUntil(db);
  if (until) return until;
  const held = takeHeld(db);
  if (held.length === 0) return undefined;
  const opts = { publicUrl: config.PUBLIC_URL };
  if (held.length <= ROUTINES.heldPushesShown) {
    for (const p of held)
      await deliver(db, { title: p.title, body: p.body, url: p.url, note: p.note }, opts);
  } else {
    await deliver(
      db,
      {
        title: `${held.length} updates while you were away`,
        body: held
          .slice(-ROUTINES.heldPushesShown)
          .map((p) => p.title)
          .join(' · '),
        url: '/approvals',
      },
      opts,
    );
  }
  return undefined;
});
