import type { HttpBindings } from '@hono/node-server';
import type { Context } from 'hono';
import type { Device } from '../auth/pairing.ts';
import type { Config } from '../config.ts';
import type { createWorker } from '../core/worker.ts';
import type { Db } from '../db/client.ts';

export interface Deps {
  db: Db;
  config: Config;
  worker: ReturnType<typeof createWorker>;
  log: (msg: string) => void;
}

export type AppEnv = {
  Bindings: HttpBindings;
  Variables: { device: Device };
};

/**
 * The caller's IP, for rate limits. Behind the Sprite proxy the socket address is the proxy's,
 * so the forwarding headers come first; which one the proxy sets is reported by /api/whoami and
 * recorded in PLAN §11b once seen from outside (probe item 19).
 */
export function clientIp(c: Context<AppEnv>): { ip: string; source: string } {
  const fly = c.req.header('fly-client-ip');
  if (fly) return { ip: fly, source: 'fly-client-ip' };
  const xff = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return { ip: xff, source: 'x-forwarded-for' };
  const real = c.req.header('x-real-ip');
  if (real) return { ip: real, source: 'x-real-ip' };
  return { ip: c.env?.incoming?.socket?.remoteAddress ?? 'unknown', source: 'socket' };
}
