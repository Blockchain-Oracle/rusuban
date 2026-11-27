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
  const list = async () =>
    (
      await g.json<{ items?: { id: string }[] }>(
        'composio',
        `/api/v3.1/connected_accounts?user_ids=${encodeURIComponent(userId)}&limit=100`,
      )
    ).items ?? [];
  // Deleting shrinks the list, so the first page is read again until it comes back empty.
  for (let round = 0; round < 20; round++) {
    const items = await list();
    if (!items.length) return true;
    let progress = false;
    for (const a of items) {
      const res = await g.fetch(
        'composio',
        `/api/v3.1/connected_accounts/${encodeURIComponent(a.id)}`,
        { method: 'DELETE' },
      );
      if (res.ok || res.status === 404) progress = true;
    }
    if (!progress) return false;
  }
  return false;
}
