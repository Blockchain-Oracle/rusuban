import { PAIRING } from '@rusuban/shared';
import { Hono } from 'hono';
import { rateLimiter } from 'hono-rate-limiter';
import { z } from 'zod';
import { type Device, redeemPairingCode } from '../auth/pairing.ts';
import { recordActivity } from '../core/activity.ts';
import { gateState } from '../core/hold.ts';
import { type AppEnv, clientIp, type Deps } from './context.ts';

const pairBody = z.object({
  code: z.string().regex(new RegExp(`^\\d{${PAIRING.codeDigits}}$`)),
  name: z.string().trim().min(1).max(60),
  platform: z.enum(['ios', 'android', 'web', 'cli']),
});

/** What a client may see about a device (never the token hash). */
export const deviceView = (d: Device) => ({
  id: d.id,
  name: d.name,
  platform: d.platform,
  role: d.role,
  createdAt: d.createdAt,
  lastSeenAt: d.lastSeenAt,
  revokedAt: d.revokedAt,
});

/**
 * `POST /pair` exchanges a 6-digit code for a device token (PLAN §2.7). Outside `/api/*` because
 * the caller has no token yet; limited per IP and globally on top of the 5-wrong-tries kill.
 */
export function pairRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  const perIp = rateLimiter<AppEnv>({
    windowMs: PAIRING.rateWindowMs,
    limit: PAIRING.rateLimitPerIp,
    standardHeaders: 'draft-7',
    keyGenerator: (c) => clientIp(c).ip,
  });
  const global = rateLimiter<AppEnv>({
    windowMs: PAIRING.rateWindowMs,
    limit: PAIRING.rateLimitGlobal,
    standardHeaders: 'draft-7',
    keyGenerator: () => 'all-callers',
  });

  app.post('/', perIp, global, async (c) => {
    // A just-restored database may hold codes that were used or cancelled since (§2.8.1).
    if (gateState() !== 'ready') return c.json({ error: 'agent_busy' }, 503);
    const parsed = pairBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'bad_request' }, 400);
    const result = redeemPairingCode(db, parsed.data);
    if (!result.ok) return c.json({ error: 'invalid_code' }, 401);
    recordActivity(db, {
      kind: 'pair',
      title: `Paired ${result.device.name} (${result.device.platform})`,
      startedBy: 'you',
      outcome: 'done',
      detail: { deviceId: result.device.id, role: result.device.role },
    });
    return c.json({ token: result.token, device: deviceView(result.device) }, 201);
  });

  return app;
}
