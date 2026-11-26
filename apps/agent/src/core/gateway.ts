import { MS } from '@rusuban/shared';
import {
  createGatewayClient,
  type GatewayClient,
  insideSprite,
  listGateway,
} from '@rusuban/sprites';
import type { Db } from '../db/client.ts';
import { connectionsCache } from '../db/schema.ts';
import { recordCall } from '../modules/usage/usage.ts';
import { clock } from './clock.ts';

/**
 * The connector gateway, discovered at boot and refreshed hourly (PLAN §2.3: ids are never
 * hard-coded). Outside a Sprite there is no gateway, and callers get null.
 */

const REFRESH_MS = MS.hour;
let cached: { client: GatewayClient; at: number } | undefined;

export async function gateway(db: Db, log: (m: string) => void): Promise<GatewayClient | null> {
  if (!insideSprite()) return null;
  if (cached && clock.now() - cached.at < REFRESH_MS) return cached.client;
  try {
    const list = await listGateway();
    const at = clock.now();
    cached = {
      // Every request counts toward its service's usage (C14) and "last used" (C15).
      client: createGatewayClient(list, fetch, ({ provider, path }) => {
        try {
          recordCall(db, provider, path);
        } catch {
          // Counting never breaks a request.
        }
      }),
      at,
    };
    db.transaction(
      (tx) => {
        tx.delete(connectionsCache).run();
        for (const c of list.connections) {
          const key = c.provider === 'custom_api' ? (c.display_name ?? c.provider) : c.provider;
          tx.insert(connectionsCache)
            .values({
              provider: key.toLowerCase(),
              connectionId: c.gateway_base_url.split('/').pop() ?? null,
              baseUrl: c.gateway_base_url,
              displayName: c.display_name ?? null,
              checkedAt: at,
            })
            .onConflictDoNothing()
            .run();
        }
      },
      { behavior: 'immediate' },
    );
    return cached.client;
  } catch (err) {
    log(`[gateway] list failed: ${String(err)}`);
    return cached?.client ?? null;
  }
}

/** Forget the cached list so the next call re-reads it (after a connector change). */
export function invalidateGateway(): void {
  cached = undefined;
}
