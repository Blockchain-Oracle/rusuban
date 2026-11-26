import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendEvent, type EventRow, follow, GLOBAL_STREAM } from '../src/core/events.ts';
import { setup } from './helpers.ts';

test('follow replays after a seq, then goes live, in order, with no gaps or repeats', async () => {
  const { db } = setup();
  for (let i = 0; i < 1200; i++) appendEvent(db, GLOBAL_STREAM, 'n', { i }); // > one replay page
  appendEvent(db, 'chat:other', 'n', { other: true });

  const seen: EventRow[] = [];
  const feed = follow(db, GLOBAL_STREAM, 100, async (row) => {
    seen.push(row);
    // Appends land while the replay is still being delivered.
    if (seen.length === 5)
      for (let i = 0; i < 10; i++) appendEvent(db, GLOBAL_STREAM, 'n', { late: i });
    await new Promise((r) => setImmediate(r));
  });
  await feed.ready;
  for (let i = 0; i < 10; i++) appendEvent(db, GLOBAL_STREAM, 'n', { after: i });
  await new Promise((r) => setTimeout(r, 50));
  feed.stop();

  const seqs = seen.map((r) => r.seq);
  assert.equal(seqs[0], 101, 'starts right after the cursor');
  assert.equal(new Set(seqs).size, seqs.length, 'no repeats');
  for (let i = 1; i < seqs.length; i++) assert.ok((seqs[i] ?? 0) > (seqs[i - 1] ?? 0), 'in order');
  assert.ok(
    seen.every((r) => r.stream === GLOBAL_STREAM),
    'other streams are not mixed in',
  );
  // 1200 - 100 replayed + 10 during replay + 10 after.
  assert.equal(seen.length, 1100 + 20);
});

test('an event arriving during the replay-to-live handoff is not skipped', async () => {
  const { db } = setup();
  appendEvent(db, GLOBAL_STREAM, 'n', { backlog: true });
  const seen: number[] = [];
  let injected = false;
  const feed = follow(db, GLOBAL_STREAM, 0, async (row) => {
    seen.push(row.seq);
    const p = row.payload as Record<string, unknown>;
    // While the backlog row is delivered, two rows arrive (held as pending)…
    if (p.backlog) {
      appendEvent(db, GLOBAL_STREAM, 'n', { held: 1 });
      appendEvent(db, GLOBAL_STREAM, 'n', { held: 2 });
    }
    // …and while the first held row is delivered, a new live row arrives.
    if (p.held === 1 && !injected) {
      injected = true;
      appendEvent(db, GLOBAL_STREAM, 'n', { live: true });
    }
    await new Promise((r) => setImmediate(r));
  });
  await feed.ready;
  await new Promise((r) => setTimeout(r, 20));
  feed.stop();
  assert.deepEqual(seen, [1, 2, 3, 4], 'every row once, in order');
});

test('a failing delivery stops the follower without an unhandled rejection', async () => {
  const { db } = setup();
  let calls = 0;
  const feed = follow(db, GLOBAL_STREAM, 0, async () => {
    calls++;
    throw new Error('client gone');
  });
  await feed.ready;
  appendEvent(db, GLOBAL_STREAM, 'n', {});
  appendEvent(db, GLOBAL_STREAM, 'n', {});
  await new Promise((r) => setTimeout(r, 20));
  feed.stop();
  assert.equal(calls, 1, 'stops after the first failure');
});

test('a follower that fails mid-replay ends instead of re-reading the same page forever', async () => {
  const { db } = setup();
  for (let i = 0; i < 1200; i++) appendEvent(db, GLOBAL_STREAM, 'n', { i });
  const feed = follow(db, GLOBAL_STREAM, 0, async () => {
    throw new Error('client gone');
  });
  const outcome = await Promise.race([
    feed.ready.then(() => 'ended'),
    new Promise((r) => setTimeout(() => r('looping'), 2_000)),
  ]);
  feed.stop();
  assert.equal(outcome, 'ended');
});

test('revoking a device ends its open stream', async () => {
  const { app, db } = setup();
  const { createPairingCode } = await import('../src/auth/pairing.ts');
  const pairOne = async (name: string) => {
    const { code } = createPairingCode(db, { role: 'owner' });
    const res = await app.request('/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': name },
      body: JSON.stringify({ code, name, platform: 'cli' }),
    });
    return (await res.json()) as { token: string; device: { id: string } };
  };
  const phone = await pairOne('phone');
  const laptop = await pairOne('laptop');
  const res = await app.request('/api/stream', {
    headers: { authorization: `Bearer ${phone.token}` },
  });
  const reader = res.body?.getReader();
  assert.ok(reader);
  await reader.read(); // ready
  const del = await app.request(`/api/devices/${phone.device.id}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${laptop.token}` },
  });
  assert.equal(del.status, 200);
  const outcome = await Promise.race([
    (async () => {
      for (;;) if ((await reader.read()).done) return 'closed';
    })(),
    new Promise((r) => setTimeout(() => r('still open'), 2_000)),
  ]);
  assert.equal(outcome, 'closed');
});

test('the SSE feed replays from ?after= and sends ids', async () => {
  const { app, db } = setup();
  const { createPairingCode } = await import('../src/auth/pairing.ts');
  const { code } = createPairingCode(db, { role: 'owner' });
  const paired = (await (
    await app.request('/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, name: 't', platform: 'cli' }),
    })
  ).json()) as { token: string };
  const first = appendEvent(db, GLOBAL_STREAM, 'note', { n: 1 });
  appendEvent(db, GLOBAL_STREAM, 'note', { n: 2 });

  const controller = new AbortController();
  const res = await app.request(`/api/stream?after=${first.seq}`, {
    headers: { authorization: `Bearer ${paired.token}` },
    signal: controller.signal,
  });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body?.getReader();
  assert.ok(reader);
  let text = '';
  while (!text.includes('event: ready')) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  // Cancelling the body is what a closed connection looks like; it ends the stream and its ping.
  await reader.cancel();
  controller.abort();
  assert.ok(text.includes('event: ready'));
  assert.ok(
    text.indexOf('"n":2') < text.indexOf('event: ready'),
    'ready comes after the replay, so a fresh read lands after every replayed row',
  );
  assert.ok(!text.includes('"n":1'), 'events up to the cursor are not resent');
  const note = text.split('\n\n').find((block) => block.includes('data: {"n":2}'));
  assert.ok(note?.includes('event: note'), 'carries the event type');
  assert.match(note ?? '', /^id: \d+$/m, 'carries the seq as the SSE id');
});

test('a cursor ahead of the log is reset to the end and flagged', async () => {
  const { app, db } = setup();
  const { createPairingCode } = await import('../src/auth/pairing.ts');
  const { code } = createPairingCode(db, { role: 'owner' });
  const { token } = (await (
    await app.request('/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, name: 't', platform: 'cli' }),
    })
  ).json()) as { token: string };
  const res = await app.request('/api/stream?after=999999', {
    headers: { authorization: `Bearer ${token}` },
  });
  const reader = res.body?.getReader();
  assert.ok(reader);
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.match(first, /"reset":true/);
  appendEvent(db, GLOBAL_STREAM, 'note', { fresh: true });
  let text = '';
  while (!text.includes('fresh')) text += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  assert.ok(text.includes('"fresh":true'), 'new events flow after the reset');
});
