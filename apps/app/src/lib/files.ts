import type { Agent } from './api';
import { ACCEPT, AttachError, type Attached, MAX_BYTES, upload } from './files.shared';

export {
  ACCEPT,
  ATTACH_ERROR,
  AttachError,
  type Attached,
} from './files.shared';

/**
 * Attaching a file in chat (web): the browser's own file picker, then a multipart upload to the
 * agent, which keeps only the text (a PDF page by page). Returns what the composer shows.
 */

export const canAttach = () => typeof document !== 'undefined';

function pick(): Promise<File | null> {
  return new Promise((resolve) => {
    const el = document.createElement('input');
    el.type = 'file';
    el.accept = ACCEPT;
    el.onchange = () => resolve(el.files?.[0] ?? null);
    // Closing the picker without a file fires no change event; nothing is waiting on it.
    el.click();
  });
}

/** `onStart` fires once a file is chosen (closing the picker never resolves on the web). */
export async function pickAndUpload(agent: Agent, onStart?: () => void): Promise<Attached | null> {
  const file = await pick();
  if (!file) return null;
  if (file.size > MAX_BYTES) throw new AttachError('too_large');
  onStart?.();
  const form = new FormData();
  form.append('file', file, file.name);
  return upload(agent, form);
}

/** A PDF chosen for a Papers folder (the browser's picker, PDFs only). */
export async function pickPdf(): Promise<{
  uri: string;
  name: string;
  mimeType?: string;
  file?: File;
} | null> {
  const file = await new Promise<File | null>((resolve) => {
    const el = document.createElement('input');
    el.type = 'file';
    el.accept = '.pdf,application/pdf';
    el.onchange = () => resolve(el.files?.[0] ?? null);
    el.click();
  });
  if (!file) return null;
  if (file.size > MAX_BYTES) throw new AttachError('too_large');
  return { uri: '', name: file.name, mimeType: file.type, file };
}
