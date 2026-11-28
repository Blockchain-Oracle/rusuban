import { useMutation } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { openDownload } from '@/lib/download';
import { useAgent } from '@/lib/session';

/** A research brief or a call's transcript as a PDF: a ten-minute link, saved like a download. */
export function useExportPdf(kind: 'research' | 'calls', id: string) {
  const agent = useAgent();
  return useMutation({
    mutationFn: async () => {
      const r = await api<{ path: string }>(
        agent,
        `/api/${kind}/${encodeURIComponent(id)}/export-link`,
        { method: 'POST' },
      );
      await openDownload(`${agent.url}${r.path}`);
    },
  });
}

/** Everything this agent holds (a trial, before it ends) as one PDF. */
export function useExportAll() {
  const agent = useAgent();
  return useMutation({
    mutationFn: async () => {
      const r = await api<{ path: string }>(agent, '/api/export-link', { method: 'POST' });
      await openDownload(`${agent.url}${r.path}`);
    },
  });
}
