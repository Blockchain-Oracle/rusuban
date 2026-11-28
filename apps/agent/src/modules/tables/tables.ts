import { randomUUID } from 'node:crypto';
import type { GatewayClient } from '@rusuban/sprites';
import { desc, eq } from 'drizzle-orm';
import type { Config } from '../../config.ts';
import { recordActivity } from '../../core/activity.ts';
import { clock } from '../../core/clock.ts';
import { appendEvent, GLOBAL_STREAM } from '../../core/events.ts';
import type { Db } from '../../db/client.ts';
import { dataTables, type TableChart, type TableColumn, type TableRow } from '../../db/schema.ts';
import { boxFileUrl, ensureFolder, rusubanFolders, uploadFile } from '../../integrations/box.ts';
import { composioExecute } from '../../integrations/composio.ts';
import { formatMoney, toMinor } from '../money/amount.ts';
import { TABLE_SOURCES, type TableSource } from './sources.ts';

/**
 * Tables: data you can see, keep and ask about. A table is made from the owner's own records
 * (a source read by code) or from rows the agent put together once (a research finding, a
 * list). It shows as a card in the thread, opens full screen with a chart, saves to Drive as a
 * real Sheet or to Box (a CSV it can read back later, and an XLSX), and the agent can read it
 * again in any chat.
 */

export type DataTable = typeof dataTables.$inferSelect;

/** Rows kept per table (the newest); the full set stays in its source. */
export const MAX_ROWS = 2_000;
/** Rows the agent may give for a table it puts together itself. */
export const MAX_INLINE_ROWS = 200;

export function getTable(db: Db, id: string): DataTable | undefined {
  return db.select().from(dataTables).where(eq(dataTables.id, id)).get();
}

export function listTables(db: Db, limit = 50): DataTable[] {
  return db.select().from(dataTables).orderBy(desc(dataTables.createdAt)).limit(limit).all();
}

function sourceRows(db: Db, source: TableSource, filter?: { status?: string; days?: number }) {
  const { columns, rows } = TABLE_SOURCES[source].read(db);
  const dateKey = columns.find((c) => c.type === 'date')?.key;
  const since = filter?.days ? clock.now() - filter.days * 86_400_000 : null;
  const kept = rows.filter(
    (r) =>
      (!filter?.status || String(r.status ?? '').toLowerCase() === filter.status.toLowerCase()) &&
      (!since || !dateKey || (r[dateKey] && Date.parse(String(r[dateKey])) >= since)),
  );
  return { columns, rows: kept };
}

export function createTable(
  db: Db,
  input: {
    title: string;
    conversationId: string | null;
    source?: TableSource | null;
    filter?: { status?: string; days?: number };
    columns?: TableColumn[];
    rows?: TableRow[];
    chart?: TableChart | null;
    /** One currency for every amount in rows the agent typed (a source carries its own). */
    currency?: string | null;
  },
): DataTable {
  const base = input.source
    ? sourceRows(db, input.source, input.filter)
    : withCurrency(
        { columns: input.columns ?? [], rows: (input.rows ?? []).slice(0, MAX_INLINE_ROWS) },
        input.currency ?? null,
      );
  const keys = new Set(base.columns.map((c) => c.key));
  // A chart only over columns the table has, measuring a number.
  const chart =
    input.chart &&
    keys.has(input.chart.x) &&
    keys.has(input.chart.y) &&
    base.columns.find(
      (c) => c.key === input.chart?.y && (c.type === 'number' || c.type === 'money'),
    )
      ? input.chart
      : null;
  const row = db
    .insert(dataTables)
    .values({
      id: `table-${randomUUID().slice(0, 12)}`,
      conversationId: input.conversationId,
      title: input.title.trim().slice(0, 120),
      source: input.source ?? null,
      columns: base.columns,
      rows: base.rows.slice(0, MAX_ROWS),
      chart,
      truncated: base.rows.length > MAX_ROWS,
      refreshedAt: clock.now(),
    })
    .returning()
    .get();
  appendEvent(db, GLOBAL_STREAM, 'table', { id: row.id });
  return row;
}

/**
 * Rows the agent typed with one currency: each row gets it in a `currency` column (as source
 * rows have), so amounts show with their sign and totals sum per currency like everywhere else.
 */
function withCurrency(
  t: { columns: TableColumn[]; rows: TableRow[] },
  given: string | null,
): { columns: TableColumn[]; rows: TableRow[] } {
  const money = t.columns.filter((c) => c.type === 'money');
  if (!money.length || t.columns.some((c) => c.key === 'currency')) return t;
  // Models often write the currency into a column name ("Amount (NGN)") instead: read it from
  // there, and take it out of the name, since every amount now shows its sign.
  const named = money
    .map((c) => CODE_IN_LABEL.exec(c.label)?.[1])
    .filter((c): c is string => Boolean(c && KNOWN_CURRENCIES.has(c)));
  const currency = given ?? (new Set(named).size === 1 ? (named[0] ?? null) : null);
  if (!currency) return t;
  return {
    columns: [
      ...t.columns.map((c) =>
        c.type === 'money'
          ? { ...c, label: c.label.replace(CODE_IN_LABEL, '').trim() || c.label }
          : c,
      ),
      { key: 'currency', label: 'Currency', type: 'text' as const },
    ],
    rows: t.rows.map((r) => ({ ...r, currency })),
  };
}

/** "(NGN)", "in GBP", "- USD" at the end of a column name. */
const CODE_IN_LABEL = /\s*(?:\(|\bin\s+|[-–—]\s*)([A-Z]{3})\)?\s*$/;
const KNOWN_CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

/** A table made from a source, read again (another save goes to new files). */
export function refreshTable(db: Db, id: string): DataTable | null {
  const t = getTable(db, id);
  if (!t?.source || !(t.source in TABLE_SOURCES)) return t ?? null;
  const fresh = sourceRows(db, t.source as TableSource);
  const row = db
    .update(dataTables)
    .set({
      columns: fresh.columns,
      rows: fresh.rows.slice(0, MAX_ROWS),
      truncated: fresh.rows.length > MAX_ROWS,
      refreshedAt: clock.now(),
      updatedAt: clock.now(),
    })
    .where(eq(dataTables.id, id))
    .returning()
    .get();
  appendEvent(db, GLOBAL_STREAM, 'table', { id });
  return row ?? null;
}

export function deleteTable(db: Db, id: string): boolean {
  const n = db.delete(dataTables).where(eq(dataTables.id, id)).run().changes;
  if (n) appendEvent(db, GLOBAL_STREAM, 'table', { id, deleted: true });
  return n > 0;
}

/** Money columns summed per currency: "$214.97 + ₦12,000", never one wrong total. */
export function totals(t: Pick<DataTable, 'columns' | 'rows'>): Record<string, string> {
  const out: Record<string, string> = {};
  const currencyKey = t.columns.find((c) => c.key === 'currency')?.key;
  for (const col of t.columns.filter((c) => c.type === 'money')) {
    const sums = new Map<string, number>();
    for (const r of t.rows) {
      const v = r[col.key];
      if (typeof v !== 'number') continue;
      const cur = currencyKey ? String(r[currencyKey] ?? '') : '';
      sums.set(cur, (sums.get(cur) ?? 0) + v);
    }
    if (sums.size)
      out[col.key] = [...sums]
        .map(([cur, v]) =>
          cur
            ? formatMoney({ minor: toMinor(v, cur), currency: cur }, { narrow: true })
            : v.toLocaleString('en', { maximumFractionDigits: 2 }),
        )
        .join(' + ');
  }
  return out;
}

/** "9 subscriptions · $214.97" — the card's line. */
export function summaryOf(t: Pick<DataTable, 'columns' | 'rows' | 'truncated'>): string {
  const n = t.rows.length;
  const total = Object.values(totals(t))[0];
  return `${n}${t.truncated ? '+' : ''} row${n === 1 ? '' : 's'}${total ? ` · ${total}` : ''}`;
}

// ── CSV out and back in ────────────────────────────────────────────────────

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsvTable(t: Pick<DataTable, 'columns' | 'rows'>): string {
  const head = t.columns.map((c) => cell(c.label)).join(',');
  const body = t.rows.map((r) => t.columns.map((c) => cell(r[c.key])).join(','));
  return [head, ...body].join('\n');
}

/** A CSV read back into rows, typed by the table's columns (numbers stay numbers). */
export function fromCsv(csv: string, columns: TableColumn[]): TableRow[] {
  const records: string[][] = [];
  let field = '';
  let rec: string[] = [];
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (quoted) {
      if (ch === '"' && csv[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      rec.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && csv[i + 1] === '\n') i++;
      rec.push(field);
      records.push(rec);
      rec = [];
      field = '';
    } else field += ch;
  }
  if (field || rec.length) {
    rec.push(field);
    records.push(rec);
  }
  return records.slice(1).map((r) => {
    const row: TableRow = {};
    columns.forEach((c, i) => {
      const v = r[i] ?? '';
      row[c.key] = v === '' ? null : c.type === 'number' || c.type === 'money' ? Number(v) : v;
    });
    return row;
  });
}

// ── Keeping it: Drive and Box ──────────────────────────────────────────────

const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';

/** A real Google Sheet in the owner's Drive. */
export async function saveToDrive(
  db: Db,
  config: Config,
  gw: GatewayClient,
  t: DataTable,
): Promise<string> {
  const file = await composioExecute<{ id?: string; display_url?: string }>(gw, config, {
    slug: 'GOOGLEDRIVE_CREATE_FILE_FROM_TEXT',
    toolkit: 'googledrive',
    retries: 0,
    args: { file_name: t.title, text_content: toCsvTable(t), mime_type: SHEET_MIME },
  });
  const link =
    file?.display_url ??
    (file?.id ? `https://docs.google.com/spreadsheets/d/${file.id}/edit` : null);
  if (!link) throw new Error('Drive did not return the Sheet');
  db.update(dataTables)
    .set({ drive: { link, fileId: file?.id ?? null, at: clock.now() }, updatedAt: clock.now() })
    .where(eq(dataTables.id, t.id))
    .run();
  recordActivity(db, {
    kind: 'table_saved',
    title: `Saved "${t.title}" to your Google Drive`,
    startedBy: 'you',
    outcome: 'done',
    source: 'drive',
    detail: { tableId: t.id, link },
  });
  appendEvent(db, GLOBAL_STREAM, 'table', { id: t.id });
  return link;
}

/** Box: the CSV (what it reads back) and, when given, an XLSX, in Rusuban/Tables. */
export async function saveToBox(
  db: Db,
  gw: GatewayClient,
  t: DataTable,
  xlsx: Uint8Array | null,
): Promise<string> {
  const folders = await rusubanFolders(db, gw);
  const tablesFolder = await ensureFolder(gw, folders.root, 'Tables');
  // Box keeps one version on the free plan: each save is new files, named by time.
  const stamp = new Date(clock.now()).toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const name = `${t.title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 80)} ${stamp}`;
  const csvFileId = await uploadFile(gw, tablesFolder, `${name}.csv`, toCsvTable(t), 'text/csv');
  if (!csvFileId) throw new Error('Box did not keep the file');
  const xlsxFileId = xlsx
    ? await uploadFile(
        gw,
        tablesFolder,
        `${name}.xlsx`,
        xlsx,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ).catch(() => null)
    : null;
  db.update(dataTables)
    .set({ box: { csvFileId, xlsxFileId, at: clock.now() }, updatedAt: clock.now() })
    .where(eq(dataTables.id, t.id))
    .run();
  recordActivity(db, {
    kind: 'table_saved',
    title: `Saved "${t.title}" to your Box`,
    startedBy: 'you',
    outcome: 'done',
    source: 'box',
    detail: { tableId: t.id, csvFileId, xlsxFileId },
  });
  appendEvent(db, GLOBAL_STREAM, 'table', { id: t.id });
  return boxFileUrl(xlsxFileId ?? csvFileId);
}

/** The table as kept in Box, read back (what "save it and fetch it and read" means). */
export async function readFromBox(gw: GatewayClient, t: DataTable): Promise<TableRow[]> {
  if (!t.box?.csvFileId) throw new Error('This table was never saved to Box');
  const res = await gw.fetch('box', `/2.0/files/${encodeURIComponent(t.box.csvFileId)}/content`, {
    retries: 1,
  });
  return fromCsv(await res.text(), t.columns);
}
