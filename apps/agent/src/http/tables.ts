import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { gateway } from '../core/gateway.ts';
import { appCondition } from '../core/graph.ts';
import { getSetting, setSetting } from '../core/settings.ts';
import { appAccess } from '../modules/apps/access.ts';
import {
  deleteTable,
  getTable,
  listTables,
  refreshTable,
  saveToBox,
  saveToDrive,
  summaryOf,
  toCsvTable,
  totals,
} from '../modules/tables/tables.ts';
import { toXlsx } from '../modules/tables/xlsx.ts';
import type { AppEnv, Deps } from './context.ts';

/** How long a download link works (a phone opens it in its browser). */
const LINK_MS = 10 * 60_000;

/** Tables: the list, one table, refresh, save to Drive or Box, download, delete. */
export function tableRoutes({ db, config, log }: Deps) {
  const app = new Hono<AppEnv>();

  app.get('/tables', (c) =>
    c.json({
      items: listTables(db).map((t) => ({
        id: t.id,
        title: t.title,
        source: t.source,
        summary: summaryOf(t),
        rowCount: t.rows.length,
        drive: t.drive,
        box: Boolean(t.box),
        createdAt: t.createdAt,
      })),
    }),
  );

  app.get('/tables/:id', (c) => {
    const t = getTable(db, c.req.param('id'));
    if (!t) return c.json({ error: 'not_found' }, 404);
    return c.json({ table: t, totals: totals(t), summary: summaryOf(t) });
  });

  app.post('/tables/:id/refresh', (c) => {
    const t = refreshTable(db, c.req.param('id'));
    if (!t) return c.json({ error: 'not_found' }, 404);
    return c.json({ table: t, totals: totals(t), summary: summaryOf(t) });
  });

  app.delete('/tables/:id', (c) =>
    deleteTable(db, c.req.param('id')) ? c.json({ ok: true }) : c.json({ error: 'not_found' }, 404),
  );

  /** Save to Drive (a real Sheet) or Box (CSV it reads back, and an XLSX). */
  app.post('/tables/:id/save', async (c) => {
    const t = getTable(db, c.req.param('id'));
    if (!t) return c.json({ error: 'not_found' }, 404);
    const body = z
      .object({ to: z.enum(['drive', 'box']) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    const gw = await gateway(db, log);
    if (!gw) return c.json({ error: 'no_gateway' }, 503);
    const slug = body.data.to === 'drive' ? 'googledrive' : 'box';
    const access = appAccess(db, gw, config, slug);
    if (access.state !== 'ok')
      return c.json(
        {
          error: 'app',
          condition: appCondition(slug === 'box' ? 'Box' : 'Google Drive', slug, access),
        },
        409,
      );
    try {
      if (body.data.to === 'drive') return c.json({ link: await saveToDrive(db, config, gw, t) });
      return c.json(await saveToBox(db, gw, t, await toXlsx(t)));
    } catch (err) {
      log(`[tables] save ${t.id} to ${body.data.to}: ${String(err)}`);
      return c.json({ error: 'save_failed' }, 502);
    }
  });

  /** A download link for a phone's browser: signed, and good for ten minutes. */
  app.post('/tables/:id/link', (c) => {
    const t = getTable(db, c.req.param('id'));
    if (!t) return c.json({ error: 'not_found' }, 404);
    const format = c.req.query('format') === 'csv' ? 'csv' : 'xlsx';
    const exp = Date.now() + LINK_MS;
    return c.json({
      path: `/t/${encodeURIComponent(t.id)}/${exp}/${sign(db, `${t.id}.${exp}.${format}`)}.${format}`,
    });
  });

  return app;
}

/** The signed download itself (outside /api: the link is the key, and it expires). */
export function tableDownloadRoutes({ db }: Pick<Deps, 'db'>) {
  const app = new Hono();
  app.get('/t/:id/:exp/:file', async (c) => {
    const [sig, format] = c.req.param('file').split('.');
    const exp = Number(c.req.param('exp'));
    const id = c.req.param('id');
    if (!sig || (format !== 'csv' && format !== 'xlsx') || !exp || exp < Date.now())
      return c.text('This link has expired.', 410);
    if (!same(sig, sign(db, `${id}.${exp}.${format}`))) return c.text('Not found', 404);
    const t = getTable(db, id);
    if (!t) return c.text('Not found', 404);
    const name =
      t.title
        .replace(/[^\p{L}\p{N} _-]/gu, '')
        .trim()
        .slice(0, 80) || 'table';
    // A header holds ASCII only: a plain fallback name, and the real one (東京, Ñandú) encoded.
    const disposition = (ext: string) => {
      const plain = name.replace(/[^\x20-\x7e]/g, '').trim() || 'table';
      return `attachment; filename="${plain}.${ext}"; filename*=UTF-8''${encodeURIComponent(`${name}.${ext}`)}`;
    };
    if (format === 'csv')
      return c.body(toCsvTable(t), 200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': disposition('csv'),
      });
    return c.body(Buffer.from(await toXlsx(t)), 200, {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': disposition('xlsx'),
    });
  });
  return app;
}

function secret(db: Parameters<typeof getSetting>[0]): string {
  let s = getSetting<string>(db, 'tables.linkSecret');
  if (!s) {
    s = randomBytes(32).toString('hex');
    setSetting(db, 'tables.linkSecret', s);
  }
  return s;
}

function sign(db: Parameters<typeof getSetting>[0], what: string): string {
  return createHmac('sha256', secret(db)).update(what).digest('base64url').slice(0, 32);
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
