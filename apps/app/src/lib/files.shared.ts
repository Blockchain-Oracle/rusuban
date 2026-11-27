import type { Agent } from './api';

/** What both platforms share for attaching a file in chat: the upload and its errors. */

export interface Attached {
  id: string;
  name: string;
  pages: number | null;
}

export const ACCEPT =
  '.pdf,.txt,.md,.csv,.json,application/pdf,text/plain,text/markdown,text/csv,application/json';

/** 15 MB, the agent's own limit; checked here too so a big file fails before it uploads. */
export const MAX_BYTES = 15 * 1024 * 1024;

export class AttachError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export async function upload(agent: Agent, form: FormData): Promise<Attached> {
  const res = await fetch(`${agent.url}/api/files`, {
    method: 'POST',
    headers: agent.token ? { authorization: `Bearer ${agent.token}` } : {},
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    pages?: number | null;
    error?: string;
  };
  if (!res.ok || !data.id) throw new AttachError(data.error ?? 'failed');
  return { id: data.id, name: data.name ?? 'File', pages: data.pages ?? null };
}

export const ATTACH_ERROR: Record<string, string> = {
  too_large: 'That file is over 15 MB.',
  unsupported: 'Attach a PDF, or a text, Markdown, CSV or JSON file.',
  unreadable: 'That file couldn’t be read. If it’s a scanned PDF, it has no text to read.',
  empty: 'That file has no text in it.',
  failed: 'The file didn’t upload. Try again.',
};
