import { getDocumentProxy } from 'unpdf';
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

/** Text kept from one PDF in all (a few dense pages can hold far more than a paper's worth). */
const PDF_MAX_CHARS = 400_000;

export async function pdfFromBytes(bytes: Uint8Array): Promise<PdfText> {
  // pdf.js takes the buffer it is given (it is detached afterwards): a copy is read, so the
  // caller's bytes are still there to keep (a paper's PDF is saved after it is read).
  const doc = await getDocumentProxy(bytes.slice());
  const totalPages = doc.numPages;
  const pages: string[] = [];
  let chars = 0;
  // Only the pages it will use are extracted: a short file can hold thousands of pages.
  for (let n = 1; n <= Math.min(totalPages, PDF_MAX_PAGES) && chars < PDF_MAX_CHARS; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const text = content.items
      .map((i: { str?: string; hasEOL?: boolean }) => (i.str ?? '') + (i.hasEOL ? '\n' : ''))
      .join('')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, PDF_MAX_CHARS - chars);
    chars += text.length;
    pages.push(text);
    page.cleanup();
  }
  await doc.destroy();
  return { pages, totalPages };
}

/** The body, read in pieces and stopped once it is past the limit (a length header can lie). */
async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Error('The PDF is too large to read');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** Redirects followed for one PDF (each hop is checked like the first address). */
const MAX_REDIRECTS = 5;

export async function readPdf(raw: string): Promise<PdfText> {
  return pdfFromBytes(await fetchPdfBytes(raw));
}

/** A PDF's bytes from a public link (capped, each redirect checked, the %PDF header required). */
export async function fetchPdfBytes(raw: string): Promise<Uint8Array> {
  let url = await publicPage(raw);
  if (!url) throw new Error('Only public http(s) PDFs can be read');
  const signal = AbortSignal.timeout(45_000);
  let res: Response;
  // Redirects one at a time: a public link must not be able to send the agent to a private
  // address (the agent fetches PDFs itself; pages are fetched by Firecrawl or Browserbase).
  for (let hop = 0; ; hop++) {
    res = await fetch(url, {
      redirect: 'manual',
      headers: {
        'user-agent': 'Rusuban-research/1.0 (+https://rusuban.xyz)',
        accept: 'application/pdf',
      },
      signal,
    });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!next) break;
    if (hop >= MAX_REDIRECTS) throw new Error('The PDF link redirects too many times');
    await res.body?.cancel();
    url = await publicPage(new URL(next, url).toString());
    if (!url) throw new Error('The PDF link redirects to an address that is not public');
  }
  if (!res.ok) throw new Error(`The PDF answered ${res.status}`);
  const size = Number(res.headers.get('content-length') ?? 0);
  if (size > PDF_MAX_BYTES) throw new Error('The PDF is too large to read');
  const buf = await readCapped(res, PDF_MAX_BYTES);
  // Some "PDF" links answer with an HTML landing page: not a PDF, so not read as one.
  if (!isPdf(buf)) throw new Error('That link is not a PDF');
  return buf;
}

/** The %PDF magic: a login or error page is not the paper. */
export const isPdf = (b: Uint8Array) =>
  b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

export const looksLikePdf = (url: string) =>
  /\.pdf($|[?#])/i.test(url) || /arxiv\.org\/pdf\//i.test(url);
