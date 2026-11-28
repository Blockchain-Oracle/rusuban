import assert from 'node:assert/strict';
import { test } from 'node:test';
import { papers } from '../src/db/schema.ts';
import { pdfFromBytes } from '../src/integrations/pdf.ts';
import { readPaperInput, titleSimilarity } from '../src/integrations/scholar.ts';
import { exportFolderPdf } from '../src/modules/papers/export.ts';
import {
  createFolder,
  deleteFolder,
  folderPapers,
  searchFolder,
} from '../src/modules/papers/papers.ts';
import { createTable } from '../src/modules/tables/tables.ts';
import { setup } from './helpers.ts';

test('what someone pastes is read as a DOI, an arXiv id, a link or a title', () => {
  assert.deepEqual(readPaperInput('10.1038/s41586-020-2649-2'), {
    doi: '10.1038/s41586-020-2649-2',
    arxivId: null,
    link: null,
    title: null,
  });
  assert.equal(
    readPaperInput('https://doi.org/10.1145/3292500.3330701').doi,
    '10.1145/3292500.3330701',
  );
  assert.equal(readPaperInput('2310.06825').arxivId, '2310.06825');
  assert.equal(readPaperInput('https://arxiv.org/abs/1706.03762v7').arxivId, '1706.03762');
  assert.equal(readPaperInput('10.48550/arXiv.1706.03762').arxivId, '1706.03762');
  assert.equal(readPaperInput('10.48550/arXiv.1706.03762').doi, null);
  assert.equal(readPaperInput('Attention is all you need').title, 'Attention is all you need');
  assert.ok(titleSimilarity('Attention Is All You Need', 'attention is all you need.') >= 0.85);
});

test('a folder answers from its own papers, page by page, and exports as one readable PDF', async () => {
  const env = setup();
  const f = createFolder(env.db, 'Fasting — αβγ');
  env.db
    .insert(papers)
    .values({
      id: 'paper-a',
      folderId: f.id,
      title: 'Time-restricted eating and weight loss',
      authors: 'Lowe, Wu et al.',
      year: 2020,
      status: 'ready',
      abstract: 'A trial in Lagos cost ₦12,000 per person; weight fell by 0.94 kg (£, €, Ω).',
      totalPages: 2,
      pages: [
        'Intro text.',
        'Results: weight loss was 0.94 kg in the eating group versus control.',
      ],
    } as never)
    .run();
  env.db
    .insert(papers)
    .values({ id: 'paper-b', folderId: f.id, title: 'No free copy', status: 'needs_pdf' } as never)
    .run();
  const hits = searchFolder(env.db, f.id, 'weight loss results');
  assert.equal(hits.length, 1, 'only papers with their PDF are searched');
  assert.match(hits[0]?.text ?? '', /\[page 2\][\s\S]*0\.94 kg/);
  createTable(env.db, {
    title: 'Methods and results',
    conversationId: null,
    columns: [
      { key: 'study', label: 'Study', type: 'text' },
      { key: 'result', label: 'Result', type: 'text' },
      { key: 'paperId', label: 'Paper', type: 'text' },
      { key: 'page', label: 'Page', type: 'number' },
    ],
    rows: [{ study: 'Lowe 2020', result: '−0.94 kg', paperId: 'paper-a', page: 2 }],
  });
  const pdf = await exportFolderPdf(env.db, f);
  const bytes = new Uint8Array(pdf);
  const text = (await pdfFromBytes(bytes)).pages.join('\n');
  assert.equal(bytes.byteLength, pdf.byteLength, 'reading a PDF leaves its bytes to be kept');
  for (const s of [
    'Fasting — αβγ',
    '₦12,000',
    'Time-restricted eating',
    'No free copy',
    'Methods and results',
    'Lowe 2020 (p. 2)',
  ])
    assert.ok(text.includes(s), `export has "${s}"`);
  assert.equal(deleteFolder(env.db, env.config, f.id), true);
  assert.equal(folderPapers(env.db, f.id).length, 0, 'its papers go with it');
});
