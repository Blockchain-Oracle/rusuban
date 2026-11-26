import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import { DEVICE_ADD, decide, issuedCode, proposeDeviceCard } from '../src/approvals/store.ts';
import { createPairingCode, redeemPairingCode } from '../src/auth/pairing.ts';
import { recordActivity } from '../src/core/activity.ts';
import { setFallbackZone, wallToInstant } from '../src/core/localtime.ts';
import { quietUntil, setQuietHours } from '../src/core/quiet.ts';
import {
  applyManifest,
  ensureRewindKeys,
  manifestApplies,
  signManifest,
  verifyManifest,
} from '../src/core/rewind.ts';
import { getSetting } from '../src/core/settings.ts';
import { offNow, setSourceOff, sourceOff } from '../src/core/sources.ts';
import { approvals, devices, items, memories, outbox, rules, usage } from '../src/db/schema.ts';
import { composioExecute } from '../src/integrations/composio.ts';
import { disconnectSource, reconnectSource } from '../src/modules/connections/connections.ts';
import { nextRun } from '../src/modules/routines/schedule.ts';
import { modelCostMicros, overLimit, setMonthlyLimit } from '../src/modules/usage/usage.ts';
import { freezeClock, setup } from './helpers.ts';

const LAGOS = 'Africa/Lagos';
// Wednesday 2026-11-25 10:00 in Lagos (UTC+1).
const WED_10_LAGOS = Date.UTC(2026, 10, 25, 9, 0, 0);

test('routine schedules land on the owner’s wall clock', () => {
  assert.equal(
    new Date(nextRun({ type: 'daily', time: '08:00' }, LAGOS, WED_10_LAGOS)).toISOString(),
    '2026-11-26T07:00:00.000Z',
  );
  // Friday and Monday at 17:00: from Wednesday morning the next one is Friday.
  assert.equal(
    new Date(
      nextRun({ type: 'weekly', days: [5, 1], time: '17:00' }, LAGOS, WED_10_LAGOS),
    ).toISOString(),
    '2026-11-27T16:00:00.000Z',
  );
  // Today at 17:00 is still ahead.
  assert.equal(
    new Date(
      nextRun({ type: 'weekly', days: [3], time: '17:00' }, LAGOS, WED_10_LAGOS),
    ).toISOString(),
    '2026-11-25T16:00:00.000Z',
  );
  assert.equal(
    nextRun({ type: 'every', minutes: 30 }, LAGOS, WED_10_LAGOS),
    WED_10_LAGOS + 1_800_000,
  );
});

test('quiet hours hold across midnight and end at the owner’s time', () => {
  const { db } = setup();
  setFallbackZone(LAGOS);
  setQuietHours(db, { enabled: true, start: '22:00', end: '07:00' });
  assert.equal(quietUntil(db, WED_10_LAGOS), null);
  const late = Date.UTC(2026, 10, 25, 22, 30); // 23:30 Lagos
  assert.equal(new Date(quietUntil(db, late) ?? 0).toISOString(), '2026-11-26T06:00:00.000Z');
  const early = Date.UTC(2026, 10, 26, 4, 0); // 05:00 Lagos
  assert.equal(new Date(quietUntil(db, early) ?? 0).toISOString(), '2026-11-26T06:00:00.000Z');
  setQuietHours(db, { enabled: false, start: '22:00', end: '07:00' });
  assert.equal(quietUntil(db, late), null);
});

test('usage: model cost from published prices, and the monthly limit', () => {
  // 1M fresh input + 1M output on gpt-5.5 = $5 + $30.
  assert.equal(modelCostMicros('gpt-5.5', { inputTokens: 1e6, outputTokens: 1e6 }), 35_000_000);
  // Cached input is billed at the cached price.
  assert.equal(modelCostMicros('gpt-5.5', { inputTokens: 1e6, cachedInputTokens: 1e6 }), 500_000);
  assert.equal(modelCostMicros('unknown-model', { inputTokens: 1e6 }), 0);
  const { db } = setup();
  const clock = freezeClock(WED_10_LAGOS);
  try {
    assert.equal(overLimit(db), false);
    setMonthlyLimit(db, 1);
    db.insert(usage)
      .values({
        service: 'openai',
        unit: 'tokens',
        units: 1,
        costMicros: 999_999,
        at: WED_10_LAGOS,
      })
      .run();
    assert.equal(overLimit(db), false);
    db.insert(usage)
      .values({ service: 'openai', unit: 'tokens', units: 1, costMicros: 1, at: WED_10_LAGOS })
      .run();
    assert.equal(overLimit(db), true);
    // Last month's spend doesn't count.
    setMonthlyLimit(db, 1);
    clock.set(Date.UTC(2026, 11, 2));
    assert.equal(overLimit(db), false);
  } finally {
    clock.restore();
  }
});

test('rewind: revoked stays revoked, sent never resends, open cards expire, forgotten stays gone', () => {
  const { db } = setup();
  const now = Date.now();
  // The state as the checkpoint had it.
  db.insert(devices)
    .values({ id: 'd1', name: 'old phone', platform: 'ios', role: 'owner', tokenHash: 'h1' })
    .run();
  db.insert(approvals)
    .values([
      {
        id: 'a-open',
        kind: 'email.send',
        action: {},
        payload: {},
        actionHash: 'x1',
        equivalenceHash: 'e1',
        preview: {},
        status: 'pending',
        remindAt: now,
        expiresAt: now + 1e9,
        createdAt: now,
      },
      {
        id: 'a-sent',
        kind: 'email.send',
        action: {},
        payload: {},
        actionHash: 'x2',
        equivalenceHash: 'e2',
        preview: {},
        status: 'approved',
        remindAt: now,
        expiresAt: now + 1e9,
        createdAt: now,
      },
    ])
    .run();
  db.insert(outbox)
    .values({
      approvalId: 'a-sent',
      kind: 'email.send',
      payload: {},
      idempotencyKey: 'k-sent',
      notBefore: now,
    })
    .run();
  db.insert(rules)
    .values({ scope: 'global', kind: 'email.send', target: 'x@y.z', effect: 'allow' })
    .run();
  db.insert(memories)
    .values([
      { source: 'slack', fact: 'kept' },
      { source: 'slack', fact: 'forgotten since' },
    ])
    .run();
  const [kept] = db.select().from(memories).where(eq(memories.fact, 'kept')).all();

  ensureRewindKeys(db);
  const manifest = signManifest(db, {
    v: 1,
    id: `rw-${now}-aa`,
    agentId: String(getSetting(db, 'agent.id')),
    checkpointId: 'v1',
    writtenAt: now,
    revokedDevices: ['d1'],
    revokedRules: [1],
    strictRules: [
      {
        kind: 'email.*',
        target: 'spam@x.y',
        effect: 'deny',
        scope: 'global',
        conversationId: null,
      },
    ],
    sent: { 'k-sent': 'sent' },
    ran: { 'a-sent': 'done' },
    liveMemoryIds: [kept?.id ?? -1],
    revokedShares: [],
    sourcesOff: ['slack'],
  });
  assert.ok(verifyManifest(db, manifest), 'a manifest signed with this agent key checks out');
  const counts = applyManifest(db, manifest);

  assert.ok(db.select().from(devices).where(eq(devices.id, 'd1')).get()?.revokedAt);
  assert.equal(
    db.select().from(outbox).where(eq(outbox.idempotencyKey, 'k-sent')).get()?.status,
    'sent',
  );
  assert.equal(db.select().from(approvals).where(eq(approvals.id, 'a-sent')).get()?.status, 'done');
  assert.equal(
    db.select().from(approvals).where(eq(approvals.id, 'a-open')).get()?.status,
    'expired',
  );
  assert.ok(
    db.select().from(rules).where(eq(rules.id, 1)).get()?.revokedAt,
    'revoked rule stays revoked',
  );
  assert.ok(
    db
      .select()
      .from(rules)
      .all()
      .some((r) => r.effect === 'deny' && r.target === 'spam@x.y' && !r.revokedAt),
    'a stricter rule added since comes back',
  );
  assert.deepEqual(
    db
      .select()
      .from(memories)
      .all()
      .map((m) => m.fact),
    ['kept'],
  );
  assert.equal(counts.expired, 1);
  assert.equal(counts.sent, 1);
});

test('add a device: only another paired device can approve; the code shows once approved', () => {
  const { db } = setup();
  db.insert(devices)
    .values([
      { id: 'web', name: 'web', platform: 'web', role: 'owner', tokenHash: 't-web' },
      { id: 'phone', name: 'phone', platform: 'ios', role: 'owner', tokenHash: 't-phone' },
    ])
    .run();
  const card = proposeDeviceCard(db, { requestedByDeviceId: 'web', label: 'iPad' });
  assert.equal(card.kind, DEVICE_ADD);
  const same = decide(db, card.id, 'once', 'web');
  assert.equal(same.ok, false);
  assert.equal(issuedCode(card.id), null);
  const other = decide(db, card.id, 'once', 'phone');
  assert.equal(other.ok, true);
  const issued = issuedCode(card.id);
  assert.ok(issued && /^\d{6}$/.test(issued.code));
  const r = redeemPairingCode(db, { code: issued.code, name: 'iPad', platform: 'ios' });
  assert.equal(r.ok, true);
  // A viewer code needs no card (read-only).
  assert.ok(createPairingCode(db, { role: 'viewer' }).code);
});

test('disconnect and forget: facts and items go, checks and Composio stop, reconnect turns it back on', async () => {
  const { db, config } = setup();
  db.insert(memories)
    .values([
      { source: 'slack', fact: 'Dana <dana@x.y> wrote about the launch' },
      { source: 'gmail', fact: 'kept from gmail' },
    ])
    .run();
  db.insert(items)
    .values({ id: 'slack:1', source: 'slack', externalId: '1', title: 'mention', occurredAt: 1 })
    .run();
  const r = await disconnectSource(db, () => {}, 'slack');
  assert.deepEqual(r, { memories: 1, items: 1 });
  assert.deepEqual(
    db
      .select()
      .from(memories)
      .all()
      .map((m) => m.source),
    ['gmail'],
  );
  assert.equal(db.select().from(items).all().length, 0);
  assert.equal(sourceOff(db, 'slack'), true);
  assert.equal(offNow('slack'), true);
  // Composio refuses a switched-off source before any request leaves.
  setSourceOff(db, 'gmail', true);
  await assert.rejects(
    composioExecute({} as never, config, {
      slug: 'GMAIL_FETCH_EMAILS',
      toolkit: 'gmail',
      args: {},
      retries: 0,
    }),
    /disconnected in Rusuban/,
  );
  setSourceOff(db, 'gmail', false);
  assert.equal(reconnectSource(db, 'slack'), true);
  assert.equal(offNow('slack'), false);
  assert.equal(
    await disconnectSource(db, () => {}, 'openai'),
    null,
    'only sources can be disconnected',
  );
});

test('rewind manifests: forged, edited, foreign or replayed ones are refused', () => {
  const { db } = setup();
  ensureRewindKeys(db);
  const now = Date.now();
  const body = {
    v: 1 as const,
    id: `rw-${now}-bb`,
    agentId: String(getSetting(db, 'agent.id')),
    checkpointId: 'v2',
    writtenAt: now,
    revokedDevices: [],
    revokedRules: [],
    strictRules: [],
    sent: {},
    ran: {},
    liveMemoryIds: [],
    revokedShares: [],
    sourcesOff: [],
  };
  const good = signManifest(db, body);
  assert.ok(verifyManifest(db, good));
  // Edited after signing (an "allow" rule slipped in, or anything else): refused.
  assert.equal(verifyManifest(db, { ...good, revokedDevices: ['someone'] }), null);
  assert.equal(
    verifyManifest(db, {
      ...good,
      strictRules: [
        { kind: '*', target: '*', effect: 'allow', scope: 'global', conversationId: null },
      ],
    }),
    null,
  );
  // Signed with another key, or for another agent: refused.
  assert.equal(verifyManifest(db, { ...good, sig: 'a'.repeat(64) }), null);
  const other = setup().db;
  ensureRewindKeys(other);
  assert.equal(verifyManifest(other, good), null);
  // A database that wasn't restored has history newer than the manifest: not applied.
  recordActivity(db, { kind: 'action', title: 'later', startedBy: 'you', outcome: 'done' });
  const fresh = setup().db;
  ensureRewindKeys(fresh);
  const forFresh = signManifest(fresh, { ...body, agentId: String(getSetting(fresh, 'agent.id')) });
  assert.equal(manifestApplies(fresh, forFresh), true, 'a restored (older) database applies it');
  applyManifest(fresh, forFresh);
  assert.equal(manifestApplies(fresh, forFresh), false, 'never twice');
  const stale = signManifest(fresh, {
    ...body,
    id: `rw-${now - 40 * 86_400_000}-cc`,
    agentId: String(getSetting(fresh, 'agent.id')),
    writtenAt: now - 40 * 86_400_000,
  });
  assert.equal(manifestApplies(fresh, stale), false, 'too old');
});

test('local time: a skipped hour moves forward, a repeated hour takes the first', () => {
  const NY = 'America/New_York';
  // 2027-03-14 02:30 does not exist in New York: it becomes 03:30 EDT (07:30Z).
  assert.equal(
    new Date(wallToInstant(Date.UTC(2027, 2, 14, 2, 30), NY)).toISOString(),
    '2027-03-14T07:30:00.000Z',
  );
  // 2027-11-07 01:30 happens twice: the first is 01:30 EDT (05:30Z).
  assert.equal(
    new Date(wallToInstant(Date.UTC(2027, 10, 7, 1, 30), NY)).toISOString(),
    '2027-11-07T05:30:00.000Z',
  );
  // An ordinary time is unchanged.
  assert.equal(
    new Date(wallToInstant(Date.UTC(2027, 5, 1, 8, 0), NY)).toISOString(),
    '2027-06-01T12:00:00.000Z',
  );
});
