import { Receiver } from '@upstash/qstash';
import { Hono } from 'hono';
import { sha256 } from '../auth/pairing.ts';
import { clock } from '../core/clock.ts';
import { hookReplays } from '../db/schema.ts';
import { recordUnits } from '../modules/usage/usage.ts';
import type { AppEnv, Deps } from './context.ts';

/** QStash signatures stay valid this long (plus tolerance), so each is remembered this long. */
const SIGNATURE_LIFETIME_MS = 6 * 60_000;

/**
 * Signed inbound calls. The tick answers 202 at once and drains due work in
 * the background under a lease; the signature is checked against the configured public URL,
 * never the URL seen behind the Sprite proxy, and each signature is accepted only once.
 */
export function hookRoutes(deps: Deps) {
  const { db, config, worker } = deps;
  const app = new Hono<AppEnv>();
  const receiver =
    config.QSTASH_CURRENT_SIGNING_KEY && config.QSTASH_NEXT_SIGNING_KEY
      ? new Receiver({
          currentSigningKey: config.QSTASH_CURRENT_SIGNING_KEY,
          nextSigningKey: config.QSTASH_NEXT_SIGNING_KEY,
        })
      : undefined;

  app.post('/tick', async (c) => {
    if (!receiver || !config.PUBLIC_URL) return c.json({ error: 'tick_not_configured' }, 503);
    const signature = c.req.header('upstash-signature');
    if (!signature) return c.json({ error: 'unsigned' }, 401);
    const body = await c.req.text();
    try {
      await receiver.verify({ signature, body, url: `${config.PUBLIC_URL}/hooks/tick` });
    } catch {
      return c.json({ error: 'bad_signature' }, 401);
    }
    const fresh = db
      .insert(hookReplays)
      .values({ signatureHash: sha256(signature), expiresAt: clock.now() + SIGNATURE_LIFETIME_MS })
      .onConflictDoNothing()
      .run().changes;
    if (!fresh) return c.json({ duplicate: true }, 200);

    // QStash messages for Usage (one schedule, 288 a day; C14).
    recordUnits(db, { service: 'upstash', unit: 'message', units: 1 });
    void worker.kick('tick').catch((err) => deps.log(`[tick] drain failed: ${String(err)}`));
    // Rusuban Cloud has no schedule of its own: the owner's tick wakes it too.
    if (config.HUB_URL && config.HUB_SECRET)
      void fetch(`${config.HUB_URL}/hooks/tick`, {
        method: 'POST',
        headers: { 'x-hub-secret': config.HUB_SECRET },
        signal: AbortSignal.timeout(10_000),
      })
        .then((r) => r.body?.cancel())
        .catch(() => undefined);
    return c.json({ accepted: true }, 202);
  });

  return app;
}
