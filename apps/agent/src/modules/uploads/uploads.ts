import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client.ts';
import { uploads } from '../../db/schema.ts';
import { PDF_MAX_BYTES, pdfFromBytes } from '../../integrations/pdf.ts';

/**
 * Files attached in chat. Only their text is kept (PDFs page by page, so answers can cite a
 * page); the file itself is not stored. Text kinds: PDF, plain text, Markdown, CSV and JSON.
 */
export type Upload = typeof uploads.$inferSelect;

export const UPLOAD_MAX_BYTES = PDF_MAX_BYTES;
/** Text kept from one file (a long book is cut; the owner is told). */
const TEXT_MAX = 400_000;

const TEXT_TYPES = /^(text\/|application\/(json|csv|x-ndjson|markdown))/;
const TEXT_NAMES = /\.(txt|md|markdown|csv|tsv|json|log)$/i;

export type UploadErrorCode = 'too_large' | 'unsupported' | 'unreadable' | 'empty';
export class UploadError extends Error {
  readonly code: UploadErrorCode;
  constructor(code: UploadErrorCode) {
    super(code);
    this.code = code;
  }
}

export async function saveUpload(db: Db, file: File): Promise<Upload> {
  if (file.size > UPLOAD_MAX_BYTES) throw new UploadError('too_large');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPdf =
    file.type === 'application/pdf' ||
    /\.pdf$/i.test(file.name) ||
    (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46);
  const id = `file-${randomUUID().slice(0, 12)}`;
  const name = file.name.slice(0, 200) || 'file';
  let row: typeof uploads.$inferInsert;
  if (isPdf) {
    const pdf = await pdfFromBytes(bytes).catch(() => {
      throw new UploadError('unreadable');
    });
    if (!pdf.pages.some((p) => p.trim())) throw new UploadError('empty');
    row = {
      id,
      name,
      mime: 'application/pdf',
      size: file.size,
      totalPages: pdf.totalPages,
      pages: pdf.pages,
    };
  } else if (TEXT_TYPES.test(file.type) || TEXT_NAMES.test(file.name)) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).slice(0, TEXT_MAX);
    if (!text.trim()) throw new UploadError('empty');
    row = { id, name, mime: file.type || 'text/plain', size: file.size, text };
  } else throw new UploadError('unsupported');
  return db.insert(uploads).values(row).returning().get();
}

export function getUpload(db: Db, id: string): Upload | undefined {
  return db.select().from(uploads).where(eq(uploads.id, id)).get();
}

/** A file's text with page markers, from `from` (1-based) for at most `chars` characters. */
export function uploadText(
  u: Upload,
  from = 1,
  chars = 24_000,
): { text: string; through: number | null } {
  if (u.pages?.length) {
    let out = '';
    let last = from - 1;
    for (let i = from - 1; i < u.pages.length; i++) {
      const block = `[page ${i + 1}]\n${u.pages[i]}\n\n`;
      if (out.length + block.length > chars && out) break;
      out += block;
      last = i + 1;
    }
    return { text: out.slice(0, chars), through: last };
  }
  return { text: (u.text ?? '').slice(0, chars), through: null };
}
