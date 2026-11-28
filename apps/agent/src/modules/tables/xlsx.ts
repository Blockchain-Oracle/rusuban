import writeExcelFile from 'write-excel-file/node';
import type { DataTable } from './tables.ts';

/**
 * A table as an Excel file people open anywhere: typed cells (numbers stay numbers, amounts are
 * formatted, dates are dates), a bold frozen header row, columns sized to their contents.
 */
export async function toXlsx(t: Pick<DataTable, 'columns' | 'rows'>): Promise<Uint8Array> {
  const header = t.columns.map((c) => ({ value: c.label, fontWeight: 'bold' as const }));
  const body = t.rows.map((r) =>
    t.columns.map((c) => {
      const v = r[c.key];
      if (v === null || v === undefined || v === '') return null;
      if ((c.type === 'number' || c.type === 'money') && typeof v === 'number')
        return { value: v, type: Number, format: c.type === 'money' ? '#,##0.00' : '#,##0.##' };
      if (c.type === 'date') {
        const d = new Date(String(v));
        if (!Number.isNaN(d.getTime())) return { value: d, type: Date, format: 'd mmm yyyy' };
      }
      return { value: String(v), type: String };
    }),
  );
  const widths = t.columns.map((c) => ({
    width: Math.min(
      48,
      Math.max(
        10,
        c.label.length + 2,
        ...t.rows.slice(0, 200).map((r) => String(r[c.key] ?? '').length + 2),
      ),
    ),
  }));
  const buf = await writeExcelFile([header, ...body] as never, {
    columns: widths,
    stickyRowsCount: 1,
  }).toBuffer();
  return new Uint8Array(buf);
}
