import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from './api';
import { queryClient } from './query';
import { useAgent } from './session';

/**
 * Research briefs: a question, the sources the agent read, and an answer whose every quote was
 * found word for word in its source (checked in code on the agent, page by page for a PDF).
 * Titles, quotes and the answer are someone else's text or the model's: shown as plain text.
 */

export type ResearchStatus = 'running' | 'done' | 'failed';

export interface ResearchSource {
  id: string;
  title: string;
  url: string;
  kind: 'web' | 'paper' | 'pdf';
  via: 'exa' | 'openalex' | 'arxiv' | 'browserbase';
  authors: string | null;
  year: number | null;
  pages: number | null;
  read: boolean;
}

export interface ResearchFinding {
  claim: string;
  sourceId: string;
  quote: string;
  page: number | null;
}

export interface Research {
  id: string;
  question: string;
  status: ResearchStatus;
  conversationId: string | null;
  steps: { at: number; text: string }[];
  sources: ResearchSource[];
  brief: {
    answer: string;
    findings: ResearchFinding[];
    caveats: string | null;
    dropped: number;
  } | null;
  error: string | null;
  boxFileId: string | null;
  createdAt: number;
  updatedAt: number;
}

/** Where each source came from, in words. */
export const VIA: Record<ResearchSource['via'], string> = {
  exa: 'Web search',
  openalex: 'OpenAlex',
  arxiv: 'arXiv',
  browserbase: 'Browser',
};

export function useResearch(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['research', id],
    enabled: Boolean(id),
    queryFn: () => api<Research>(agent, `/api/research/${encodeURIComponent(id as string)}`),
    // A running job reports its steps over the live feed; this is the fallback when that drops.
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 8_000 : false),
  });
}

export function useResearchList() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['research'],
    queryFn: () => api<{ items: Research[] }>(agent, '/api/research'),
  });
}

export function useStartResearch() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (question: string) =>
      api<{ id: string }>(agent, '/api/research', { method: 'POST', body: { question } }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['research'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

/** A Box file opens in Box itself (the owner's own account), never through a shared link. */
export const boxFileUrl = (id: string) => `https://app.box.com/file/${encodeURIComponent(id)}`;

/** Runs a research that didn't finish again; resolves with the new research's id. */
export function useRetryResearch() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ id: string }>(agent, `/api/research/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['research'] }),
  });
}
