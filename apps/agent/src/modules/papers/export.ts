import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import pdfmake from 'pdfmake';
import { clock } from '../../core/clock.ts';
import type { Db } from '../../db/client.ts';
import { cellText } from '../tables/cells.ts';
import { listTables } from '../tables/tables.ts';
import { type Folder, folderPapers, paperLine } from './papers.ts';

/**
 * A folder as one PDF to keep: its papers (title, authors · year · pages, where it was
 * published, its abstract) and the newest methods-and-results table made from them. pdfmake
 * lays it out (tables break across pages with their header row repeated); DejaVu Sans prints
 * any language's letters and every currency sign.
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
  // Nothing in a document fetches a file or a URL (titles and abstracts are other people's text).
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy(() => false);
  ready = true;
}

/** The newest table made from this folder's papers (its rows carry a paperId). */
function methodsTable(db: Db, ids: Set<string>) {
  return listTables(db, 50).find((t) =>
    t.rows.some((r) => typeof r.paperId === 'string' && ids.has(r.paperId)),
  );
}

export async function exportFolderPdf(db: Db, folder: Folder): Promise<Buffer> {
  setUp();
  const list = folderPapers(db, folder.id);
  const table = methodsTable(db, new Set(list.map((p) => p.id)));
  const shown = table?.columns.filter((c) => !['paperId', 'page', 'currency'].includes(c.key));
  const made = new Date(clock.now()).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const content: unknown[] = [
    { text: folder.name, fontSize: 20, bold: true, margin: [0, 0, 0, 4] },
    {
      text: `${list.length} paper${list.length === 1 ? '' : 's'} · ${made}`,
      color: '#6b6b6b',
      margin: [0, 0, 0, 16],
    },
  ];
  list.forEach((p, i) => {
    content.push(
      { text: `${i + 1}. ${p.title}`, bold: true, fontSize: 12, margin: [0, 6, 0, 2] },
      { text: paperLine(p) || '—', color: '#6b6b6b', fontSize: 9 },
      ...(p.venue || p.doi
        ? [
            {
              text: [p.venue, p.doi ? `doi:${p.doi}` : null].filter(Boolean).join(' · '),
              color: '#6b6b6b',
              fontSize: 9,
            },
          ]
        : []),
      ...(p.status === 'needs_pdf'
        ? [{ text: 'No free copy found; the PDF wasn’t added.', italics: true, fontSize: 9 }]
        : []),
      ...(p.abstract
        ? [{ text: p.abstract.slice(0, 1_500), margin: [0, 4, 0, 6], fontSize: 10 }]
        : [{ text: '', margin: [0, 0, 0, 4] }]),
    );
  });
  if (table && shown?.length) {
    content.push(
      { text: table.title, fontSize: 14, bold: true, margin: [0, 16, 0, 6], pageBreak: 'before' },
      {
        table: {
          headerRows: 1,
          widths: shown.map((c) => (c.type === 'text' ? '*' : 'auto')),
          body: [
            shown.map((c) => ({ text: c.label, bold: true, fontSize: 9 })),
            ...table.rows.map((r) =>
              shown.map((c) => ({
                text: `${cellText(r[c.key], c.type, r.currency)}${
                  c === shown[0] && typeof r.page === 'number' ? ` (p. ${r.page})` : ''
                }`,
                fontSize: 9,
              })),
            ),
          ],
        },
        layout: 'lightHorizontalLines',
      },
    );
  }
  return pdfmake
    .createPdf({
      info: { title: folder.name, creator: 'Rusuban' },
      defaultStyle: { font: 'DejaVu', fontSize: 10, lineHeight: 1.25 },
      pageMargins: [44, 48, 44, 52],
      content,
      footer: (page: number, pages: number) => ({
        text: `${folder.name} · ${page} of ${pages}`,
        alignment: 'center',
        fontSize: 8,
        color: '#9a9a9a',
        margin: [0, 18, 0, 0],
      }),
    } as never)
    .getBuffer();
}
