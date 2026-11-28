import { GatewayError } from '@rusuban/sprites';
import { gateway } from './mail.ts';

/**
 * A trial's connected apps go with it: when its 24 hours end, every Composio account its agent
 * linked (Composio user `ws-<id>`) is deleted, tokens included, so nothing of the visitor's
 * Notion or Outlook outlives the trial. True only once Composio lists none left for that user;
 * anything else (no connector yet, a failed delete) is retried on the next sweep.
 */
export async function forgetComposioUser(userId: string): Promise<boolean> {
  const g = await gateway();
  if (!g?.has('composio')) return false;
  const list = async () => {
    const page = await g.json<{ items?: { id: string }[] }>(
      'composio',
      `/api/v3.1/connected_accounts?user_ids=${encodeURIComponent(userId)}&limit=100`,
    );
    // An answer without a list is not "none left".
    if (!Array.isArray(page?.items)) throw new Error('Composio listed no accounts field');
    return page.items;
  };
  // Deleting shrinks the list, so the first page is read again until it comes back empty.
  for (let round = 0; round < 20; round++) {
    const items = await list();
    if (!items.length) return true;
    let progress = false;
    for (const a of items) {
      try {
        await g.fetch('composio', `/api/v3.1/connected_accounts/${encodeURIComponent(a.id)}`, {
          method: 'DELETE',
        });
        progress = true;
      } catch (err) {
        // Gone already (deleted between the list and now): that is progress too.
        if (err instanceof GatewayError && err.status === 404) progress = true;
      }
    }
    if (!progress) return false;
  }
  return false;
}
