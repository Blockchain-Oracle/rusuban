import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import pdfmake from 'pdfmake';
import { clock } from '../../core/clock.ts';

/**
 * Documents to keep: one layout for every export (a Papers folder, a research brief, a call's
 * transcript). pdfmake lays it out (tables break across pages with their header repeated);
 * DejaVu Sans prints any language's letters and every currency sign. Nothing in a document
 * fetches a file or a URL: titles, quotes and transcripts are other people's text.
 */

const require = createRequire(import.meta.url);
let ready = false;

function setUp() {
  if (ready) return;
  const font = (f: string) => readFileSync(require.resolve(`dejavu-fonts-ttf/ttf/${f}`));
  pdfmake.addFonts({
    DejaVu: {
      normal: font('DejaVuSans.ttf'),
      bold: font('DejaVuSans-Bold.ttf'),
      italics: font('DejaVuSans-Oblique.ttf'),
      bolditalics: font('DejaVuSans-BoldOblique.ttf'),
    },
  });
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy(() => false);
  ready = true;
}

/** "28 November 2026" */
export const madeOn = () =>
  new Date(clock.now()).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

/** A document from its title, a line under it, and its content (pdfmake nodes). */
export async function renderPdf(title: string, line: string, content: unknown[]): Promise<Buffer> {
  setUp();
  return pdfmake
    .createPdf({
      info: { title, creator: 'Rusuban' },
      defaultStyle: { font: 'DejaVu', fontSize: 10, lineHeight: 1.25 },
      pageMargins: [44, 48, 44, 52],
      content: [
        { text: title, fontSize: 18, bold: true, margin: [0, 0, 0, 4] },
        { text: line, color: '#6b6b6b', margin: [0, 0, 0, 16] },
        ...content,
      ],
      footer: (page: number, pages: number) => ({
        text: `${title.slice(0, 80)} · ${page} of ${pages}`,
        alignment: 'center',
        fontSize: 8,
        color: '#9a9a9a',
        margin: [0, 18, 0, 0],
      }),
    } as never)
    .getBuffer();
}

/** A file name a header can carry: ASCII for the plain name, the real one encoded beside it. */
export function attachment(name: string, ext: string): string {
  const plain =
    name
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/["\\]/g, '')
      .trim() || 'rusuban';
  return `attachment; filename="${plain.slice(0, 80)}.${ext}"; filename*=UTF-8''${encodeURIComponent(`${name.slice(0, 80)}.${ext}`)}`;
}
