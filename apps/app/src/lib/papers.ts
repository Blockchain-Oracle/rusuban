import { useMutation, useQuery } from '@tanstack/react-query';
import { Platform } from 'react-native';
import { ApiError, api } from '@/lib/api';
import { queryClient } from '@/lib/query';
import { useAgent } from '@/lib/session';

/** Papers: folders of research papers, each paper's PDF in a reader that opens at a page. */

export interface Folder {
  id: string;
  name: string;
  count: number;
  provider: 'box' | null;
  updatedAt: number;
}

export interface Paper {
  id: string;
  folderId: string;
  title: string;
  /** "Authors · 2020 · 12 pages" */
  line: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  doi: string | null;
  url: string | null;
  abstract: string | null;
  status: 'ready' | 'needs_pdf' | 'failed';
  note: string | null;
  totalPages: number | null;
  addedBy: 'you' | 'agent';
  inBox: boolean;
  createdAt: number;
}

export function useFolders() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['papers', 'folders'],
    queryFn: () => api<{ items: Folder[] }>(agent, '/api/papers/folders'),
  });
}

export function useFolder(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['papers', 'folder', id],
    enabled: Boolean(id),
    queryFn: () =>
      api<{
        folder: { id: string; name: string; provider: 'box' | null; remoteFolderId: string | null };
        papers: Paper[];
      }>(agent, `/api/papers/folders/${encodeURIComponent(id as string)}`),
  });
}

export function usePaper(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['papers', 'paper', id],
    enabled: Boolean(id),
    queryFn: () =>
      api<{ paper: Paper; folder: { id: string; name: string } | null }>(
        agent,
        `/api/papers/${encodeURIComponent(id as string)}`,
      ),
  });
}

const refresh = () => void queryClient.invalidateQueries({ queryKey: ['papers'] });

export function useCreateFolder() {
  const agent = useAgent();
  return useMutation({
    mutationFn: (name: string) =>
      api<{ folder: { id: string; name: string } }>(agent, '/api/papers/folders', {
        method: 'POST',
        body: { name },
      }),
    onSuccess: refresh,
  });
}

/** What the agent said when it couldn't add a paper ("Couldn't find that paper…"). */
export const addError = (err: unknown) =>
  err instanceof ApiError
    ? (err.detail ?? 'Couldn’t add it. Try again.')
    : 'Couldn’t add it. Try again.';

export function useAddPaper(folderId: string) {
  const agent = useAgent();
  return useMutation({
    mutationFn: (input: string) =>
      api<{ paper: Paper; existed: boolean }>(
        agent,
        `/api/papers/folders/${encodeURIComponent(folderId)}/add`,
        { method: 'POST', body: { input } },
      ),
    onSuccess: refresh,
  });
}

/** A PDF from this device: a new paper, or the one a paper was waiting for. */
export function useUploadPaper(folderId: string) {
  const agent = useAgent();
  return useMutation({
    mutationFn: async (input: {
      file: { uri: string; name: string; mimeType?: string; file?: File };
      paperId?: string;
    }) => {
      const form = new FormData();
      if (Platform.OS === 'web' && input.file.file) form.append('file', input.file.file);
      else
        form.append('file', {
          uri: input.file.uri,
          name: input.file.name,
          type: input.file.mimeType ?? 'application/pdf',
        } as unknown as Blob);
      if (input.paperId) form.append('paperId', input.paperId);
      const res = await fetch(
        `${agent.url}/api/papers/folders/${encodeURIComponent(folderId)}/upload`,
        {
          method: 'POST',
          headers: agent.token ? { authorization: `Bearer ${agent.token}` } : {},
          body: form,
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        paper?: Paper;
        error?: string;
        message?: string;
      };
      if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message);
      return data.paper as Paper;
    },
    onSuccess: refresh,
  });
}

export function useKeepInBox(folderId: string) {
  const agent = useAgent();
  return useMutation({
    mutationFn: () =>
      api<{ copied: number; failed: number }>(
        agent,
        `/api/papers/folders/${encodeURIComponent(folderId)}/box`,
        { method: 'POST' },
      ),
    onSuccess: refresh,
  });
}

/** The reader's signed links (good for ten minutes; asked again when they lapse). */
export function usePaperLink(id: string | undefined, enabled: boolean) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['papers', 'link', id],
    enabled: Boolean(id) && enabled,
    staleTime: 8 * 60_000,
    queryFn: async () => {
      const r = await api<{ viewer: string; pdf: string }>(
        agent,
        `/api/papers/${encodeURIComponent(id as string)}/link`,
        { method: 'POST' },
      );
      return { viewer: `${agent.url}${r.viewer}`, pdf: `${agent.url}${r.pdf}` };
    },
  });
}

/** The folder as one PDF: a signed link opened like a download. */
export function useExportFolder(folderId: string) {
  const agent = useAgent();
  return useMutation({
    mutationFn: async () => {
      const r = await api<{ path: string }>(
        agent,
        `/api/papers/folders/${encodeURIComponent(folderId)}/export-link`,
        { method: 'POST' },
      );
      return `${agent.url}${r.path}`;
    },
  });
}

export interface FoundPaper {
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  doi: string | null;
  abstract: string | null;
}

/** Open-access papers OpenAlex relates to this folder's (nothing is added until picked). */
export function useFindMore(folderId: string) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['papers', 'more', folderId],
    staleTime: 5 * 60_000,
    queryFn: () =>
      api<{ items: FoundPaper[]; note?: 'needs_doi' }>(
        agent,
        `/api/papers/folders/${encodeURIComponent(folderId)}/more`,
      ),
  });
}
