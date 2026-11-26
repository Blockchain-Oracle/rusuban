import { Share } from 'react-native';
import type { Agent } from './api';

/**
 * Activity as CSV (surfaces §6). On iOS and Android the file's text goes to the share sheet
 * (Files, Mail, Notes…), which needs no extra native module in the installed build.
 */
export async function exportCsv(agent: Agent, query: string): Promise<void> {
  const res = await fetch(`${agent.url}/api/activity/export?${query}`, {
    headers: agent.token ? { authorization: `Bearer ${agent.token}` } : {},
  });
  if (!res.ok) throw new Error(`export ${res.status}`);
  await Share.share({ title: 'Rusuban activity', message: await res.text() });
}
