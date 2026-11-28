import type { calls, research } from '../../db/schema.ts';
import { madeOn, renderPdf } from './pdf.ts';

/** A research brief to keep: the answer, each finding with its quote and source, the sources. */
export async function researchPdf(r: typeof research.$inferSelect): Promise<Buffer> {
  const brief = r.brief;
  const byId = new Map(r.sources.map((s) => [s.id, s]));
  const content: unknown[] = brief
    ? [
        { text: brief.answer, fontSize: 12, margin: [0, 0, 0, 12] },
        ...brief.findings.flatMap((f, i) => {
          const src = byId.get(f.sourceId);
          return [
            { text: `${i + 1}. ${f.claim}`, bold: true, margin: [0, 6, 0, 2] },
            {
              text: `“${f.quote}”`,
              italics: true,
              color: '#333333',
              margin: [12, 0, 0, 2],
            },
            {
              text: `${src?.title ?? f.sourceId}${f.page ? `, p. ${f.page}` : ''}`,
              color: '#6b6b6b',
              fontSize: 9,
              margin: [12, 0, 0, 4],
            },
          ];
        }),
        ...(brief.caveats ? [{ text: brief.caveats, italics: true, margin: [0, 10, 0, 0] }] : []),
        { text: 'Sources', fontSize: 13, bold: true, margin: [0, 16, 0, 6] },
        ...r.sources.map((s) => ({
          text: `${s.id}. ${s.title}${s.year ? ` (${s.year})` : ''} — ${s.url}`,
          fontSize: 9,
          margin: [0, 0, 0, 3],
        })),
      ]
    : [{ text: r.error ?? 'This research has no brief yet.', italics: true }];
  return renderPdf(
    r.question.slice(0, 160),
    `Research · ${madeOn()}${brief ? ` · every quote checked against its source` : ''}`,
    content,
  );
}

/** A call's transcript to keep: who said what, with the summary and what was agreed first. */
export async function transcriptPdf(c: typeof calls.$inferSelect): Promise<Buffer> {
  const lines = c.transcript ?? [];
  const content: unknown[] = [
    ...(c.summary ? [{ text: c.summary, margin: [0, 0, 0, 12] }] : []),
    ...lines.map((l) => ({
      text: [
        { text: l.role === 'agent' ? 'Rusuban: ' : `${c.business}: `, bold: true },
        { text: l.message },
      ],
      margin: [0, 0, 0, 5],
    })),
    ...(lines.length ? [] : [{ text: 'No transcript was kept for this call.', italics: true }]),
  ];
  const when = c.startedAt
    ? new Date(c.startedAt).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : madeOn();
  return renderPdf(
    `Call to ${c.business}`,
    `${when}${c.durationSecs ? ` · ${Math.round(c.durationSecs / 60)} min` : ''}`,
    content,
  );
}
