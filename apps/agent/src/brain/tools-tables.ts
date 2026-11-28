import { tool } from 'ai';
import { z } from 'zod';
import { appAccess } from '../modules/apps/access.ts';
import { getPaper } from '../modules/papers/papers.ts';
import { TABLE_SOURCE_NAMES, TABLE_SOURCES } from '../modules/tables/sources.ts';
import {
  createTable,
  getTable,
  listTables,
  MAX_INLINE_ROWS,
  readFromBox,
  summaryOf,
  totals,
} from '../modules/tables/tables.ts';
import type { RunScope } from './tools.ts';

/** Rows a tool answer carries (the card shows 5; read_table gives more). */
const PREVIEW = 5;
const READ_ROWS = 200;

const cellValue = z.union([z.string().max(500), z.number(), z.null()]);

/** Rows as objects by column key; a row given as a list follows the columns' order. */
function byKey(
  columns: { key: string }[],
  rows: (Record<string, string | number | null> | (string | number | null)[])[],
): Record<string, string | number | null>[] {
  return rows.map((r) =>
    Array.isArray(r) ? Object.fromEntries(columns.map((c, i) => [c.key, r[i] ?? null])) : r,
  );
}

/** A row about a paper (a paperId from its folder, and a page) opens the reader at that page. */
function withPaperLinks(
  s: RunScope,
  rows: Record<string, string | number | null>[],
): Record<string, string | number | null>[] {
  return rows.map((r) => {
    const id = typeof r.paperId === 'string' ? r.paperId : null;
    if (!id || !getPaper(s.db, id)) return r;
    const page = typeof r.page === 'number' && r.page > 0 ? Math.floor(r.page) : null;
    return { ...r, _href: `/paper/${id}${page ? `?page=${page}` : ''}` };
  });
}

const column = z.object({
  key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/),
  label: z.string().min(1).max(60),
  type: z.enum(['text', 'number', 'money', 'date']),
});

/**
 * Tables in the thread: the owner asks to see, compare or total things and gets a table they
 * can open, sort, chart and keep. From their own records the rows are read by code; the agent
 * only types rows for things it put together itself (research findings, a list it made).
 */
export function tableTools(s: RunScope) {
  return {
    show_table: tool({
      description: `Show the owner a table (with an optional chart) they can open, sort and save to Drive or Box. Use it when they ask to see, list, compare, chart or total things, or for a sheet of something. For their own records give a source and the rows are read for you (never type those numbers yourself): ${TABLE_SOURCE_NAMES.map((n) => `${n} = ${TABLE_SOURCES[n].label}`).join('; ')}. For something you put together yourself (research findings, a comparison), give columns and rows (at most ${MAX_INLINE_ROWS}). After it, say one line about what stands out; the table shows itself. Offer to save it only where canSave says it can. For papers in a Papers folder (a table of methods and results), give each row paperId and page columns: the row then opens the paper at that page.`,
      inputSchema: z.object({
        title: z.string().min(2).max(120),
        source: z.enum(TABLE_SOURCE_NAMES).optional(),
        filter: z
          .object({
            status: z.string().max(40).optional(),
            days: z.number().int().min(1).max(3_650).optional().describe('Only the last N days'),
          })
          .optional(),
        columns: z.array(column).max(12).optional(),
        rows: z
          .array(
            z.union([
              z.record(z.string(), cellValue),
              z.array(cellValue).describe('Values in the order of columns'),
            ]),
          )
          .max(MAX_INLINE_ROWS)
          .optional(),
        chart: z
          .object({ type: z.enum(['bar', 'line']), x: z.string(), y: z.string() })
          .optional()
          .describe('A chart: x is the label or date column, y the number or money column'),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional()
          .describe(
            'ISO code (NGN, GBP) when the money in your rows is all one currency: amounts then show with its sign, so keep it out of column names',
          ),
      }),
      execute: async ({ title, source, filter, columns, rows, chart, currency }) => {
        if (!source && !columns?.length)
          return { shown: false, note: 'Give a source, or columns and rows.' };
        const long = (rows ?? []).findIndex(
          (r) => Array.isArray(r) && r.length > (columns?.length ?? 0),
        );
        if (long >= 0)
          return {
            shown: false,
            note: `Row ${long + 1} has more values than there are columns. Give each row in the columns' order.`,
          };
        const t = createTable(s.db, {
          title,
          conversationId: s.conversationId,
          source: source ?? null,
          filter,
          columns,
          rows: rows && columns ? withPaperLinks(s, byKey(columns, rows)) : undefined,
          chart: chart ?? null,
          currency: currency ?? null,
        });
        // Where it can be kept, so the agent only offers what works.
        const canSave = {
          drive: appAccess(s.db, s.gw, s.config, 'googledrive').state === 'ok',
          box: appAccess(s.db, s.gw, s.config, 'box').state === 'ok',
        };
        return {
          shown: true,
          tableId: t.id,
          title: t.title,
          summary: summaryOf(t),
          columns: t.columns,
          preview: t.rows.slice(0, PREVIEW),
          rowCount: t.rows.length,
          totals: totals(t),
          chart: t.chart,
          canSave,
        };
      },
    }),

    read_table: tool({
      description:
        "Read a table the owner kept (from list_tables or a card in this chat): its rows and totals. from 'box' reads the copy saved in their Box (use it when they ask what the saved file says).",
      inputSchema: z.object({
        id: z.string().min(1).max(60),
        from: z.enum(['here', 'box']).default('here'),
      }),
      execute: async ({ id, from }) => {
        const t = getTable(s.db, id);
        if (!t) return { found: false };
        const rows = from === 'box' ? await readFromBox(s.gw, t) : t.rows;
        return {
          found: true,
          title: t.title,
          from,
          columns: t.columns,
          rows: rows.slice(0, READ_ROWS).map(({ _href, ...r }) => r),
          rowCount: rows.length,
          totals: totals({ columns: t.columns, rows }),
          savedTo: { drive: t.drive?.link ?? null, box: Boolean(t.box) },
        };
      },
    }),

    list_tables: tool({
      description: 'The tables the owner has, newest first, with where each was saved.',
      inputSchema: z.object({}),
      execute: async () => ({
        tables: listTables(s.db, 30).map((t) => ({
          id: t.id,
          title: t.title,
          rows: t.rows.length,
          madeAt: new Date(t.createdAt).toISOString(),
          drive: Boolean(t.drive),
          box: Boolean(t.box),
        })),
      }),
    }),
  };
}
