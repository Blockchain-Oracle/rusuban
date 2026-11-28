import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { calls, research } from '../db/schema.ts';
import { researchPdf, transcriptPdf, trialPdf } from '../modules/exports/documents.ts';
import { everything } from '../modules/exports/everything.ts';
import { attachment } from '../modules/exports/pdf.ts';
import type { AppEnv, Deps } from './context.ts';
import { LINK_MS, sameSig, signLink } from './signed.ts';

/** Exports to keep: a research brief and a call's transcript, as PDFs behind signed links. */
const KINDS = {
  research: { file: 'brief.pdf' },
  call: { file: 'transcript.pdf' },
  // Everything this agent holds (a trial, before it ends): one document.
  all: { file: 'rusuban.pdf' },
} as const;
type Kind = keyof typeof KINDS;

export function exportRoutes({ db }: Deps) {
  const app = new Hono<AppEnv>();
  const link = (kind: Kind, id: string) => {
    const exp = Date.now() + LINK_MS;
    return `/x/${kind}/${encodeURIComponent(id)}/${exp}/${signLink(db, `export.${kind}.${id}.${exp}`)}/${KINDS[kind].file}`;
  };
  app.post('/research/:id/export-link', (c) => {
    const r = db
      .select({ id: research.id })
      .from(research)
      .where(eq(research.id, c.req.param('id')))
      .get();
    return r ? c.json({ path: link('research', r.id) }) : c.json({ error: 'not_found' }, 404);
  });
  app.post('/export-link', (c) => c.json({ path: link('all', 'agent') }));
  app.post('/calls/:id/export-link', (c) => {
    const r = db
      .select({ id: calls.id })
      .from(calls)
      .where(eq(calls.id, c.req.param('id')))
      .get();
    return r ? c.json({ path: link('call', r.id) }) : c.json({ error: 'not_found' }, 404);
  });
  return app;
}

/** The signed downloads themselves (outside /api: the link is the key, and it expires). */
export function exportLinkRoutes({ db }: Pick<Deps, 'db'>) {
  const app = new Hono();
  app.get('/x/:kind/:id/:exp/:sig/:file', async (c) => {
    const kind = c.req.param('kind') as Kind;
    const id = c.req.param('id');
    const exp = Number(c.req.param('exp'));
    if (!(kind in KINDS) || c.req.param('file') !== KINDS[kind].file)
      return c.text('Not found', 404);
    if (!exp || exp < Date.now()) return c.text('This link has expired.', 410);
    if (!sameSig(c.req.param('sig'), signLink(db, `export.${kind}.${id}.${exp}`)))
      return c.text('Not found', 404);
    const headers = (name: string) => ({
      'content-type': 'application/pdf',
      'content-disposition': attachment(name, 'pdf'),
      'cache-control': 'no-store',
    });
    if (kind === 'all') {
      const pdf = await trialPdf(everything(db));
      return c.body(new Uint8Array(pdf), 200, headers('Your Rusuban trial'));
    }
    if (kind === 'research') {
      const r = db.select().from(research).where(eq(research.id, id)).get();
      if (!r) return c.text('Not found', 404);
      return c.body(new Uint8Array(await researchPdf(r)), 200, headers(r.question));
    }
    const call = db.select().from(calls).where(eq(calls.id, id)).get();
    if (!call) return c.text('Not found', 404);
    return c.body(
      new Uint8Array(await transcriptPdf(call)),
      200,
      headers(`Call to ${call.business}`),
    );
  });
  return app;
}
