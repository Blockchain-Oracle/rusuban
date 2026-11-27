import { extractText, getDocumentProxy } from 'unpdf';
import { publicPage } from './web.ts';

/**
 * PDFs read page by page, so a quote can be checked against the exact page it is on. Downloaded
 * straight from a public address (never the agent's own or a private one), size-capped; or given
 * as bytes (a file the owner uploaded).
 */

export interface PdfText {
  pages: string[];
  totalPages: number;
}

/** Big enough for a long paper; anything larger is a book, not a source. */
export const PDF_MAX_BYTES = 15 * 1024 * 1024;
/** Pages read from one PDF (the rest is rarely where the answer is, and costs tokens). */
export const PDF_MAX_PAGES = 40;

export async function pdfFromBytes(bytes: Uint8Array): Promise<PdfText> {
  const doc = await getDocumentProxy(bytes);
  const { totalPages, text } = await extractText(doc, { mergePages: false });
  const pages = (Array.isArray(text) ? text : [text]).slice(0, PDF_MAX_PAGES).map((p) =>
    p
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  );
  return { pages, totalPages };
}

export async function readPdf(raw: string): Promise<PdfText> {
  const url = await publicPage(raw);
  if (!url) throw new Error('Only public http(s) PDFs can be read');
  const res = await fetch(url, {
    redirect: 'follow',
    headers: {
      'user-agent': 'Rusuban-research/1.0 (+https://rusuban.xyz)',
      accept: 'application/pdf',
    },
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`The PDF answered ${res.status}`);
  const size = Number(res.headers.get('content-length') ?? 0);
  if (size > PDF_MAX_BYTES) throw new Error('The PDF is too large to read');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > PDF_MAX_BYTES) throw new Error('The PDF is too large to read');
  // Some "PDF" links answer with an HTML landing page: not a PDF, so not read as one.
  if (!(buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46))
    throw new Error('That link is not a PDF');
  return pdfFromBytes(buf);
}

export const looksLikePdf = (url: string) =>
  /\.pdf($|[?#])/i.test(url) || /arxiv\.org\/pdf\//i.test(url);
