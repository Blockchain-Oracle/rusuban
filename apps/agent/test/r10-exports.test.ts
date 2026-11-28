import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addUserMessage } from '../src/brain/runs.ts';
import { pdfFromBytes } from '../src/integrations/pdf.ts';
import { trialPdf } from '../src/modules/exports/documents.ts';
import { everything } from '../src/modules/exports/everything.ts';
import { ensureAgentThread } from '../src/modules/notes/notes.ts';
import { createTable } from '../src/modules/tables/tables.ts';
import { setup } from './helpers.ts';

test("a trial's data comes out as one readable PDF: threads, research, tables", async () => {
  const env = setup();
  ensureAgentThread(env.db);
  addUserMessage(env.db, 'agent', { id: 'm1', text: 'Plan my Calabar weekend' });
  createTable(env.db, {
    title: 'Trip costs',
    conversationId: null,
    columns: [
      { key: 'item', label: 'Item', type: 'text' },
      { key: 'cost', label: 'Cost', type: 'money' },
    ],
    rows: [{ item: 'Hotel', cost: 45_000 }],
    currency: 'NGN',
  });
  const pdf = await trialPdf(everything(env.db));
  const text = (await pdfFromBytes(new Uint8Array(pdf))).pages.join('\n');
  for (const s of ['Your Rusuban trial', 'Plan my Calabar weekend', 'Trip costs', '₦45,000'])
    assert.ok(text.includes(s), `has "${s}"`);
});
