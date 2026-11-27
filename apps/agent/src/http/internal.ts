import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { createPairingCode, redeemPairingCode } from '../auth/pairing.ts';
import { recordActivity } from '../core/activity.ts';
import { isCloud } from '../core/mode.ts';
import { unwrapForward } from '../modules/items/forward.ts';
import { upsertItem } from '../modules/items/store.ts';
import type { AppEnv, Deps } from './context.ts';
import { deviceView } from './pair.ts';

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const mintBody = z.object({
  name: z.string().trim().min(1).max(60),
  platform: z.enum(['ios', 'android', 'web', 'cli']),
  /** What the person proved to the hub (shown in Activity). */
  via: z.enum(['email', 'try']),
});

const inboxBody = z.object({
  messageId: z.string().min(1).max(300),
  threadId: z.string().max(300).nullish(),
  fromName: z.string().max(200).nullish(),
  fromAddress: z.string().max(320).nullish(),
  subject: z.string().max(500),
  text: z.string().max(50_000),
  at: z.number().int().positive(),
});

/**
 * Calls only the Rusuban Cloud hub makes, with the secret it shares with this agent: a device
 * token for someone who proved their email (or just started a trial), mail from the try inbox,
 * and the wake-up tick. Without the secret every path answers 404, as if it didn't exist.
 */
export function internalRoutes({ db, config, worker, log }: Deps) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    const secret = config.HUB_SECRET;
    if (!secret || !same(c.req.header('x-hub-secret') ?? '', secret))
      return c.json({ error: 'not_found' }, 404);
    await next();
  });

  /** A new owner device, made the same way a pairing code makes one (code made and used here). */
  app.post('/mint', async (c) => {
    const parsed = mintBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const { name, platform, via } = parsed.data;
    const { code } = createPairingCode(db, { role: 'owner', label: name });
    const result = redeemPairingCode(db, { code, name, platform });
    if (!result.ok) return c.json({ error: 'mint_failed' }, 500);
    recordActivity(db, {
      kind: 'pair',
      title:
        via === 'email'
          ? `Signed in on ${result.device.name} with your email`
          : `Started on ${result.device.name}`,
      startedBy: 'you',
      outcome: 'done',
      detail: { deviceId: result.device.id, role: result.device.role, via },
    });
    return c.json({ token: result.token, device: deviceView(result.device) }, 201);
  });

  /** Mail sent to the try inbox with this workspace's code in the subject. Cloud only. */
  app.post('/inbox', async (c) => {
    if (!isCloud()) return c.json({ error: 'not_found' }, 404);
    const parsed = inboxBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const m = parsed.data;
    // A forward is about its original sender; a reply still goes to whoever sent it here.
    const fwd = unwrapForward(m.subject, m.text);
    const fresh = upsertItem(db, {
      source: 'agentmail',
      externalId: m.messageId,
      threadId: m.threadId ?? null,
      title: fwd?.subject || m.subject || '(no subject)',
      sender: fwd?.name ?? fwd?.address ?? m.fromName ?? m.fromAddress ?? null,
      senderAddress: fwd?.address ?? m.fromAddress ?? null,
      preview: m.text.slice(0, 280),
      occurredAt: m.at,
      detail: {
        text: m.text.slice(0, 20_000),
        inbox: config.TRY_INBOX ?? null,
        ...(fwd ? { forwardedBy: m.fromAddress ?? null } : {}),
      },
    });
    void worker.kick('inbox').catch((err) => log(`[inbox] drain failed: ${String(err)}`));
    return c.json({ accepted: fresh }, 202);
  });

  /** The hub's wake-up (passed on from the owner's 5-minute tick). Cloud only. */
  app.post('/tick', (c) => {
    if (!isCloud()) return c.json({ error: 'not_found' }, 404);
    void worker.kick('tick').catch((err) => log(`[tick] drain failed: ${String(err)}`));
    return c.json({ accepted: true }, 202);
  });

  return app;
}
