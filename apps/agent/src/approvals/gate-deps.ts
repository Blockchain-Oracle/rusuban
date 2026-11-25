import type { GatewayClient } from '@rusuban/sprites';
import type { Config } from '../config.ts';
import type { Db } from '../db/client.ts';
import { composioExecute } from '../integrations/composio.ts';
import { ownerAsked } from '../integrations/jev.ts';
import type { GateDeps } from './gate.ts';

/** What the gate needs from the outside world, for chat runs and background drafts alike. */
export function gateDeps(db: Db, gw: GatewayClient, config: Config): GateDeps {
  return {
    db,
    // "Known" means the owner has written to this address before (§2.8.7).
    knownRecipient: async (address) => {
      try {
        const data = await composioExecute<{ messages?: unknown[] }>(gw, config, {
          slug: 'GMAIL_FETCH_EMAILS',
          toolkit: 'gmail',
          retries: 1,
          args: { query: `in:sent to:${address}`, max_results: 1, ids_only: true },
        });
        return (data?.messages ?? []).length > 0;
      } catch {
        return false;
      }
    },
    ownerAsked: (text, action) => ownerAsked(gw, text, action),
  };
}
