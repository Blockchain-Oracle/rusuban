import { STREAM } from '@rusuban/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { Hono, type MiddlewareHandler } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { deviceForToken, deviceIsLive, listDevices, revokeDevice } from '../auth/pairing.ts';
import { recordActivity } from '../core/activity.ts';
import { follow, GLOBAL_STREAM, latestSeq } from '../core/events.ts';
import { gateState } from '../core/hold.ts';
import { sendPush, vapidKeys } from '../core/push.ts';
import { closeDeviceStreams, trackStream } from '../core/streams.ts';
import { pushReceipts, pushTokens } from '../db/schema.ts';
import { listScheduled, listTasks } from '../modules/tasks/tasks.ts';
import { approvalRoutes } from './approvals.ts';
import { appsRoutes } from './apps.ts';
import { callRoutes } from './calls.ts';
import { chatRoutes } from './chat.ts';
import { codeRoutes } from './code.ts';
import { type AppEnv, clientIp, type Deps } from './context.ts';
import { errandRoutes } from './errands.ts';
import { exportRoutes } from './exports.ts';
import { fileRoutes } from './files.ts';
import { itemRoutes } from './items.ts';
import { jobRoutes } from './jobs.ts';
import { moneyRoutes } from './money.ts';
import { deviceView } from './pair.ts';
import { paperRoutes } from './papers.ts';
import { researchRoutes } from './research.ts';
import { tableRoutes } from './tables.ts';
import { voiceApiRoutes } from './voice.ts';
import { watcherRoutes } from './watchers.ts';
import { youRoutes } from './you.ts';

/** Bearer device token on every /api route. */
const auth =
  ({ db }: Deps): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    const device = token ? deviceForToken(db, token) : undefined;
    if (!device) return c.json({ error: 'unauthorized' }, 401);
    c.set('device', device);
    await next();
  };

const ownerOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get('device').role !== 'owner') return c.json({ error: 'forbidden' }, 403);
  await next();
};

const pushTokenBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('expo'), token: z.string().min(10).max(200) }),
  z.object({
    kind: z.literal('webpush'),
    subscription: z.object({
      endpoint: z.url().max(1000),
      keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    }),
  }),
]);

export function apiRoutes(deps: Deps) {
  const { db, config } = deps;
  const app = new Hono<AppEnv>();
  app.use('*', auth(deps));

  app.get('/whoami', (c) => {
    const { ip, source } = clientIp(c);
    return c.json({ device: deviceView(c.get('device')), ip, ipSource: source });
  });

  /** Rusuban Cloud: whether this is a trial or kept workspace, when a trial ends, its try inbox. */
  app.get('/workspace', (c) =>
    c.json(
      config.MODE === 'cloud'
        ? {
            mode: 'cloud',
            id: config.WORKSPACE_ID ?? null,
            kind: config.WORKSPACE_KIND ?? 'trial',
            endsAt: config.WORKSPACE_KIND === 'kept' ? null : (config.TRIAL_ENDS_AT ?? null),
            tryInbox: config.TRY_INBOX ?? null,
            tryCode: config.TRY_CODE ?? null,
            hubUrl: config.HUB_URL ?? null,
          }
        : { mode: 'own', hubUrl: config.HUB_URL ?? null },
    ),
  );

  app.use('*', ownerOnly);

  // While the boot Rewind check runs or a Rewind is being written, nothing may change.
  app.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && gateState() !== 'ready')
      return c.json({ error: 'agent_busy', state: gateState() }, 503);
    await next();
  });

  /**
   * The global feed: replays everything after `?after=` (or Last-Event-ID), then follows live,
   * with a comment ping every 15 s. Never throws inside the stream (an SSE error event would
   * break clients that parse every event).
   */
  app.get('/stream', (c) => {
    const newest = latestSeq(db, GLOBAL_STREAM);
    // `latest`: a client that has just read everything follows from the end (replaying a week of
    // events into a fresh page made it reload every screen hundreds of times).
    const raw = c.req.query('after') ?? c.req.header('last-event-id') ?? '0';
    const asked = raw === 'latest' ? newest : Number(raw) || 0;
    // A cursor ahead of the log (after a Rewind restored an older database) would wait forever
    // for numbers that were reused; the client is told to reload and follows from the end.
    const reset = asked > newest;
    const after = reset ? newest : asked;
    return streamSSE(c, async (stream) => {
      // Listen for the close first: a client that leaves during the replay must still end the
      // stream (and its ping timer), or both live on with nobody reading.
      const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
      const deviceId = c.get('device').id;
      const untrack = trackStream(deviceId, () => stream.abort());
      const feed = follow(db, GLOBAL_STREAM, after, async (row) => {
        if (stream.aborted) return;
        await stream.writeSSE({
          id: String(row.seq),
          event: row.type,
          data: JSON.stringify(row.payload),
        });
      });
      // Each ping also re-checks the device, so a revoke made elsewhere (the CLI) ends the stream.
      const ping = setInterval(() => {
        if (!deviceIsLive(db, deviceId)) {
          stream.abort();
          return;
        }
        void stream.write(': ping\n\n').catch(() => stream.abort());
      }, STREAM.keepAliveMs);
      try {
        // `ready` goes out only after the replay: the app re-reads its cards on it, and a fresh
        // read must land after any older replayed row, never before it.
        await Promise.race([feed.ready, closed]);
        if (!stream.aborted) {
          await stream.writeSSE({ event: 'ready', data: JSON.stringify({ after, reset }) });
        }
        await closed;
      } catch (err) {
        deps.log(`[stream] ended: ${String(err)}`);
      } finally {
        clearInterval(ping);
        feed.stop();
        untrack();
      }
    });
  });

  app.get('/devices', (c) => c.json({ items: listDevices(db).map(deviceView) }));

  app.delete('/devices/:id', (c) => {
    const id = c.req.param('id');
    if (!revokeDevice(db, id)) return c.json({ error: 'not_found' }, 404);
    closeDeviceStreams(id);
    recordActivity(db, {
      kind: 'device_revoked',
      title: 'Removed a device',
      startedBy: 'you',
      outcome: 'done',
      detail: { deviceId: id, by: c.get('device').id },
    });
    return c.json({ ok: true });
  });

  app.get('/push/vapid', (c) => c.json({ publicKey: vapidKeys(db).publicKey }));

  app.post('/push/tokens', async (c) => {
    const parsed = pushTokenBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const deviceId = c.get('device').id;
    const body = parsed.data;
    const values =
      body.kind === 'expo'
        ? { deviceId, kind: body.kind, token: body.token, subscription: null }
        : {
            deviceId,
            kind: body.kind,
            token: body.subscription.endpoint,
            subscription: body.subscription,
          };
    const row = db
      .insert(pushTokens)
      .values(values)
      .onConflictDoUpdate({
        target: pushTokens.token,
        set: { deviceId, subscription: values.subscription, disabledAt: null },
      })
      .returning()
      .get();
    return c.json({ id: row.id }, 201);
  });

  /** Settings → Notifications off on this device: every push token it registered stops. */
  app.delete('/push/mine', (c) => {
    const n = db
      .update(pushTokens)
      .set({ disabledAt: Date.now() })
      .where(and(eq(pushTokens.deviceId, c.get('device').id), isNull(pushTokens.disabledAt)))
      .run().changes;
    return c.json({ disabled: n });
  });

  app.delete('/push/tokens/:id', (c) => {
    const id = Number(c.req.param('id'));
    const changes = db.transaction(
      (tx) => {
        tx.delete(pushReceipts).where(eq(pushReceipts.pushTokenId, id)).run();
        return tx.delete(pushTokens).where(eq(pushTokens.id, id)).run().changes;
      },
      { behavior: 'immediate' },
    );
    return changes ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404);
  });

  /** Sends a test notification to the calling device only. */
  app.post('/push/test', async (c) => {
    if (!config.PUBLIC_URL) return c.json({ error: 'public_url_unset' }, 503);
    const summary = await sendPush(
      db,
      { title: 'Rusuban', body: 'Notifications work on this device.', url: '/' },
      { publicUrl: config.PUBLIC_URL, deviceIds: [c.get('device').id] },
    );
    return c.json(summary);
  });

  app.route('/', chatRoutes(deps));
  app.route('/', approvalRoutes(deps));
  app.route('/', itemRoutes(deps));
  app.route('/', moneyRoutes(deps));
  app.route('/', callRoutes(deps));
  app.route('/', watcherRoutes(deps));
  app.route('/', errandRoutes(deps));
  app.route('/', jobRoutes(deps));
  app.route('/', tableRoutes(deps));
  app.route('/', paperRoutes(deps));
  app.route('/', exportRoutes(deps));
  app.route('/', codeRoutes(deps));
  app.route('/', youRoutes(deps));
  app.route('/', appsRoutes(deps));
  app.route('/', researchRoutes(deps));
  app.route('/', fileRoutes(deps));
  app.route('/', voiceApiRoutes(deps));
  // Tasks: everything the agent is working on, one status each, and what's scheduled next.
  app.get('/tasks', (c) =>
    c.json({ items: listTasks(deps.db), scheduled: listScheduled(deps.db, deps.config) }),
  );

  return app;
}
