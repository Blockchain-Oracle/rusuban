import { Hono } from 'hono';
import { z } from 'zod';
import { gateway } from '../core/gateway.ts';
import { appCondition } from '../core/graph.ts';
import { relatedOpenPapers } from '../integrations/scholar.ts';
import { appAccess } from '../modules/apps/access.ts';
import { exportFolderPdf } from '../modules/papers/export.ts';
import {
  addPaper,
  addUpload,
  attachBox,
  createFolder,
  folderPapers,
  getFolder,
  getPaper,
  listFolders,
  type Paper,
  PaperError,
  paperLine,
  readPaperBytes,
  renameFolder,
} from '../modules/papers/papers.ts';
import type { AppEnv, Deps } from './context.ts';
import { viewerHtml } from './paper-viewer.ts';
import { LINK_MS, sameSig, signLink } from './signed.ts';

/** A paper as lists and its page show it (never its pages' text: that stays on the agent). */
const view = (p: Paper) => ({
  id: p.id,
  folderId: p.folderId,
  title: p.title,
  line: paperLine(p),
  authors: p.authors,
  year: p.year,
  venue: p.venue,
  doi: p.doi,
  url: p.url,
  abstract: p.abstract,
  status: p.status,
  note: p.note,
  totalPages: p.totalPages,
  addedBy: p.addedBy,
  inBox: Boolean(p.boxFileId),
  createdAt: p.createdAt,
});

const errorStatus = (e: PaperError) =>
  e.code === 'no_folder' ? 404 : e.code === 'too_large' ? 413 : e.code === 'full' ? 409 : 422;

/** Papers: folders, adding by DOI/arXiv/link/title or upload, Box, the reader's signed links. */
export function paperRoutes({ db, config, log }: Deps) {
  const app = new Hono<AppEnv>();

  app.get('/papers/folders', (c) =>
    c.json({
      items: listFolders(db).map((f) => ({
        id: f.id,
        name: f.name,
        count: f.count,
        provider: f.provider,
        updatedAt: f.updatedAt,
      })),
    }),
  );

  app.post('/papers/folders', async (c) => {
    const body = z
      .object({ name: z.string().trim().min(1).max(80) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    return c.json({ folder: createFolder(db, body.data.name) }, 201);
  });

  app.get('/papers/folders/:id', (c) => {
    const f = getFolder(db, c.req.param('id'));
    if (!f) return c.json({ error: 'not_found' }, 404);
    return c.json({ folder: f, papers: folderPapers(db, f.id).map(view) });
  });

  app.patch('/papers/folders/:id', async (c) => {
    const body = z
      .object({ name: z.string().trim().min(1).max(80) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const f = renameFolder(db, c.req.param('id'), body.data.name);
    return f ? c.json({ folder: f }) : c.json({ error: 'not_found' }, 404);
  });

  /** Add by DOI, arXiv id, link or title: the record, then the free PDF (or "Upload the PDF"). */
  app.post('/papers/folders/:id/add', async (c) => {
    const body = z
      .object({ input: z.string().trim().min(3).max(500) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const gw = await gateway(db, log).catch(() => null);
    try {
      const r = await addPaper(db, config, gw, c.req.param('id'), body.data.input, 'you');
      return c.json({ paper: view(r.paper), existed: r.existed }, r.existed ? 200 : 201);
    } catch (err) {
      if (err instanceof PaperError)
        return c.json({ error: err.code, message: err.message }, errorStatus(err));
      throw err;
    }
  });

  /** Upload a PDF: a new paper, or the PDF a paper was waiting for (`paperId`). */
  app.post('/papers/folders/:id/upload', async (c) => {
    const body = await c.req.parseBody().catch(() => null);
    const file = body?.file;
    if (!(file instanceof File)) return c.json({ error: 'bad_request' }, 400);
    const into = typeof body?.paperId === 'string' ? body.paperId : undefined;
    const gw = await gateway(db, log).catch(() => null);
    try {
      const p = await addUpload(
        db,
        config,
        gw,
        c.req.param('id'),
        { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) },
        into,
      );
      return c.json({ paper: view(p) }, 201);
    } catch (err) {
      if (err instanceof PaperError)
        return c.json({ error: err.code, message: err.message }, errorStatus(err));
      throw err;
    }
  });

  /** Keep this folder in Box too (every PDF now, and each one added later). */
  app.post('/papers/folders/:id/box', async (c) => {
    const gw = await gateway(db, log);
    if (!gw) return c.json({ error: 'no_gateway' }, 503);
    const access = appAccess(db, gw, config, 'box');
    if (access.state !== 'ok')
      return c.json({ error: 'app', condition: appCondition('Box', 'box', access) }, 409);
    try {
      return c.json(await attachBox(db, config, gw, c.req.param('id')));
    } catch (err) {
      if (err instanceof PaperError) return c.json({ error: err.code }, errorStatus(err));
      log(`[papers] box ${c.req.param('id')}: ${String(err)}`);
      return c.json({ error: 'save_failed' }, 502);
    }
  });

  /** Find more like these: open-access papers OpenAlex relates to this folder's, to pick from. */
  app.get('/papers/folders/:id/more', async (c) => {
    const f = getFolder(db, c.req.param('id'));
    if (!f) return c.json({ error: 'not_found' }, 404);
    const list = folderPapers(db, f.id);
    const dois = list.map((p) => p.doi).filter((d): d is string => Boolean(d));
    if (!dois.length) return c.json({ items: [], note: 'needs_doi' });
    try {
      const found = await relatedOpenPapers(dois, new Set(dois.map((d) => d.toLowerCase())), 5);
      return c.json({
        items: found.map((p) => ({
          title: p.title,
          authors: p.authors,
          year: p.year,
          venue: p.venue,
          doi: p.doi,
          abstract: p.abstract?.slice(0, 280) ?? null,
        })),
      });
    } catch (err) {
      log(`[papers] more ${f.id}: ${String(err)}`);
      return c.json({ error: 'search_failed' }, 502);
    }
  });

  app.get('/papers/:id', (c) => {
    const p = getPaper(db, c.req.param('id'));
    if (!p) return c.json({ error: 'not_found' }, 404);
    const f = getFolder(db, p.folderId);
    return c.json({ paper: view(p), folder: f ? { id: f.id, name: f.name } : null });
  });

  /** The reader's links: the viewer page and the PDF it opens (signed, ten minutes). */
  app.post('/papers/:id/link', (c) => {
    const p = getPaper(db, c.req.param('id'));
    if (!p) return c.json({ error: 'not_found' }, 404);
    if (p.status !== 'ready') return c.json({ error: 'no_pdf' }, 409);
    const exp = Date.now() + LINK_MS;
    const base = `/p/${encodeURIComponent(p.id)}/${exp}/${signLink(db, `paper.${p.id}.${exp}`)}`;
    return c.json({ viewer: `${base}/view`, pdf: `${base}/doc.pdf` });
  });

  /** The folder as one PDF to keep: its papers, their summaries and its methods table. */
  app.post('/papers/folders/:id/export-link', (c) => {
    const f = getFolder(db, c.req.param('id'));
    if (!f) return c.json({ error: 'not_found' }, 404);
    const exp = Date.now() + LINK_MS;
    return c.json({
      path: `/p/folder/${encodeURIComponent(f.id)}/${exp}/${signLink(db, `folder.${f.id}.${exp}`)}/export.pdf`,
    });
  });

  return app;
}

/** The signed reader, PDF and export (outside /api: the link is the key, and it expires). */
export function paperLinkRoutes({ db, config }: Pick<Deps, 'db' | 'config'>) {
  const app = new Hono();
  const valid = (what: string, exp: string, sig: string) => {
    const at = Number(exp);
    if (!at || at < Date.now()) return 'expired' as const;
    return sameSig(sig, signLink(db, `${what}.${at}`)) ? ('ok' as const) : ('bad' as const);
  };

  app.get('/p/folder/:id/:exp/:sig/export.pdf', async (c) => {
    const id = c.req.param('id');
    const v = valid(`folder.${id}`, c.req.param('exp'), c.req.param('sig'));
    if (v === 'expired') return c.text('This link has expired.', 410);
    const f = v === 'ok' ? getFolder(db, id) : undefined;
    if (!f) return c.text('Not found', 404);
    const pdf = await exportFolderPdf(db, f);
    const name =
      f.name
        .replace(/[^\x20-\x7e]/g, '')
        .replace(/["\\]/g, '')
        .trim() || 'papers';
    return c.body(new Uint8Array(pdf), 200, {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${name}.pdf"; filename*=UTF-8''${encodeURIComponent(`${f.name}.pdf`)}`,
      'cache-control': 'no-store',
    });
  });

  app.get('/p/:id/:exp/:sig/doc.pdf', (c) => {
    const id = c.req.param('id');
    const v = valid(`paper.${id}`, c.req.param('exp'), c.req.param('sig'));
    if (v === 'expired') return c.text('This link has expired.', 410);
    const bytes = v === 'ok' ? readPaperBytes(config, id) : null;
    if (!bytes) return c.text('Not found', 404);
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': 'application/pdf',
      'content-length': String(bytes.byteLength),
      'cache-control': 'private, max-age=600',
      'x-content-type-options': 'nosniff',
    });
  });

  app.get('/p/:id/:exp/:sig/view', (c) => {
    const id = c.req.param('id');
    const v = valid(`paper.${id}`, c.req.param('exp'), c.req.param('sig'));
    if (v === 'expired') return c.text('This link has expired. Open the paper again.', 410);
    const p = v === 'ok' ? getPaper(db, id) : undefined;
    if (!p) return c.text('Not found', 404);
    c.header('cache-control', 'no-store');
    c.header('referrer-policy', 'no-referrer');
    c.header('x-content-type-options', 'nosniff');
    c.header(
      'content-security-policy',
      "default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; worker-src blob: https://cdn.jsdelivr.net; connect-src 'self' https://cdn.jsdelivr.net; img-src 'self' blob: data:; style-src 'unsafe-inline'; font-src https://cdn.jsdelivr.net data:",
    );
    return c.html(viewerHtml(p.title));
  });

  return app;
}
