import { randomUUID } from 'node:crypto';
import { LEASE } from '@rusuban/shared';
import { insideSprite, socketRequest } from './socket.ts';

/**
 * Tasks-API leases keep the Sprite from pausing while a unit of work runs (PLAN §2.1, §2.8.4).
 * Each unit gets its own task name, so leases are independent and reference-counting is just
 * "one task per unit". Outside a Sprite (local dev) leases are no-ops.
 */

export interface Lease {
  readonly name: string;
  release(): Promise<void>;
}

const tasksPath = (name?: string) => (name ? `/v1/tasks/${encodeURIComponent(name)}` : '/v1/tasks');

export async function acquireLease(
  purpose: string,
  log: (msg: string) => void = () => {},
): Promise<Lease> {
  const name = `${purpose}-${randomUUID().slice(0, 8)}`;
  if (!insideSprite()) {
    return { name, release: async () => {} };
  }

  const create = async () => {
    const res = await socketRequest('POST', tasksPath(), { name, expire: LEASE.expire });
    if (res.status >= 300) log(`lease ${name}: create failed ${res.status} ${res.body}`);
  };
  // A lease only keeps the Sprite awake; failing to get one must never stop the work itself.
  try {
    await create();
  } catch (err) {
    log(`lease ${name}: create error ${String(err)} (running without a lease)`);
  }

  const startedAt = Date.now();
  const heartbeat = setInterval(async () => {
    try {
      if (Date.now() - startedAt > LEASE.renewAfterMs) {
        await socketRequest('DELETE', tasksPath(name));
        await create();
        return;
      }
      const res = await socketRequest('PUT', tasksPath(name), { expire: LEASE.expire });
      if (res.status === 404) await create();
      else if (res.status >= 300) log(`lease ${name}: refresh failed ${res.status}`);
    } catch (err) {
      log(`lease ${name}: refresh error ${String(err)}`);
    }
  }, LEASE.heartbeatMs);
  heartbeat.unref();

  let released = false;
  return {
    name,
    async release() {
      if (released) return;
      released = true;
      clearInterval(heartbeat);
      try {
        await socketRequest('DELETE', tasksPath(name));
      } catch (err) {
        log(`lease ${name}: release error ${String(err)}`);
      }
    },
  };
}

/** Run `fn` while holding a lease; always releases. */
export async function withLease<T>(
  purpose: string,
  fn: () => Promise<T>,
  log?: (msg: string) => void,
): Promise<T> {
  const lease = await acquireLease(purpose, log);
  try {
    return await fn();
  } finally {
    await lease.release();
  }
}
