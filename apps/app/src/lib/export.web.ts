import type { Agent } from './api';

/** Activity as CSV (surfaces §6): on the web, a real file download. */
export async function exportCsv(agent: Agent, query: string): Promise<void> {
  const res = await fetch(`${agent.url}/api/activity/export?${query}`, {
    headers: agent.token ? { authorization: `Bearer ${agent.token}` } : {},
  });
  if (!res.ok) throw new Error(`export ${res.status}`);
  const name =
    /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
    'rusuban-activity.csv';
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
