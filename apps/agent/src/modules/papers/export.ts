import type { Db } from '../../db/client.ts';
import { madeOn, renderPdf } from '../exports/pdf.ts';
import { cellText } from '../tables/cells.ts';
import { listTables } from '../tables/tables.ts';
import { type Folder, folderPapers, paperLine } from './papers.ts';

/**
 * A folder as one PDF to keep: its papers (title, authors · year · pages, where it was
 * published, its abstract) and the newest methods-and-results table made from them. pdfmake
 * lays it out (tables break across pages with their header row repeated); DejaVu Sans prints
 * any language's letters and every currency sign.
 */

/** The newest table made from this folder's papers (its rows carry a paperId). */
function methodsTable(db: Db, ids: Set<string>) {
  return listTables(db, 50).find((t) =>
    t.rows.some((r) => typeof r.paperId === 'string' && ids.has(r.paperId)),
  );
}

export async function exportFolderPdf(db: Db, folder: Folder): Promise<Buffer> {
  const list = folderPapers(db, folder.id);
  const table = methodsTable(db, new Set(list.map((p) => p.id)));
  const shown = table?.columns.filter((c) => !['paperId', 'page', 'currency'].includes(c.key));
  const content: unknown[] = [];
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
  return renderPdf(
    folder.name,
    `${list.length} paper${list.length === 1 ? '' : 's'} · ${madeOn()}`,
    content,
  );
}
