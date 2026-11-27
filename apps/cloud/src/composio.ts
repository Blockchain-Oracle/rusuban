import { gateway } from './mail.ts';

/**
 * A trial's connected apps go with it: when its 24 hours end, every Composio account its agent
 * linked (Composio user `ws-<id>`) is deleted, tokens included, so nothing of the visitor's
 * Notion or Outlook outlives the trial. Runs in the background; a failure is retried next sweep.
 */
export async function forgetComposioUser(userId: string): Promise<boolean> {
  const g = await gateway();
  if (!g?.has('composio')) return true;
  const list = await g.json<{ items?: { id: string }[] }>(
    'composio',
    `/api/v3.1/connected_accounts?user_ids=${encodeURIComponent(userId)}&limit=100`,
  );
  let ok = true;
  for (const a of list.items ?? []) {
    const res = await g.fetch(
      'composio',
      `/api/v3.1/connected_accounts/${encodeURIComponent(a.id)}`,
      {
        method: 'DELETE',
      },
    );
    if (!res.ok && res.status !== 404) ok = false;
  }
  return ok;
}
