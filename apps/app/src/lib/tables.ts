import { useMutation, useQuery } from '@tanstack/react-query';
import { openURL } from 'expo-linking';
import { Platform } from 'react-native';
import { api } from '@/lib/api';
import { queryClient } from '@/lib/query';
import { useAgent } from '@/lib/session';

/** Tables the agent made: shown in the thread, opened full screen, kept in Drive or Box. */

export interface TableColumn {
  key: string;
  label: string;
  type: 'text' | 'number' | 'money' | 'date';
}
export type TableRow = Record<string, string | number | null> & { _href?: string | null };
export interface TableChart {
  type: 'bar' | 'line';
  x: string;
  y: string;
}

export interface DataTable {
  id: string;
  title: string;
  source: string | null;
  columns: TableColumn[];
  rows: TableRow[];
  chart: TableChart | null;
  truncated: boolean;
  drive: { link: string } | null;
  box: { csvFileId: string; xlsxFileId: string | null } | null;
  refreshedAt: number;
  createdAt: number;
}

/** What show_table hands the thread: enough for the card without a fetch. */
export interface TableCardData {
  shown: true;
  tableId: string;
  title: string;
  summary: string;
  columns: TableColumn[];
  preview: TableRow[];
  rowCount: number;
  totals: Record<string, string>;
  chart: TableChart | null;
}

export function useTable(id: string | undefined) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['table', id],
    enabled: Boolean(id),
    queryFn: () =>
      api<{ table: DataTable; totals: Record<string, string>; summary: string }>(
        agent,
        `/api/tables/${encodeURIComponent(id as string)}`,
      ),
  });
}

export function useTables() {
  const agent = useAgent();
  return useQuery({
    queryKey: ['tables'],
    queryFn: () =>
      api<{
        items: {
          id: string;
          title: string;
          summary: string;
          drive: { link: string } | null;
          box: boolean;
          createdAt: number;
        }[];
      }>(agent, '/api/tables'),
  });
}

export function useRefreshTable(id: string) {
  const agent = useAgent();
  return useMutation({
    mutationFn: () =>
      api(agent, `/api/tables/${encodeURIComponent(id)}/refresh`, { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['table', id] }),
  });
}

/** Save to Drive (a real Sheet) or Box (CSV + XLSX); the link opens what was made. */
export function useSaveTable(id: string) {
  const agent = useAgent();
  return useMutation({
    mutationFn: (to: 'drive' | 'box') =>
      api<{ link: string; partial?: boolean }>(
        agent,
        `/api/tables/${encodeURIComponent(id)}/save`,
        {
          method: 'POST',
          body: { to },
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['table', id] });
      void queryClient.invalidateQueries({ queryKey: ['tables'] });
    },
  });
}

/** Download: a signed link the browser (or the phone's browser) opens; good for ten minutes. */
export function useDownloadTable(id: string) {
  const agent = useAgent();
  return useMutation({
    mutationFn: async (format: 'xlsx' | 'csv') => {
      const r = await api<{ path: string }>(
        agent,
        `/api/tables/${encodeURIComponent(id)}/link?format=${format}`,
        { method: 'POST' },
      );
      const url = `${agent.url}${r.path}`;
      if (Platform.OS === 'web') {
        // The file comes back as an attachment, so a link click saves it and the page stays.
        // (A window.open after the await above counts as a pop-up and is often blocked.)
        const a = document.createElement('a');
        a.href = url;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } else await openURL(url);
    },
  });
}

/**
 * A cell as people read it: amounts with their currency's sign ("₦450,000", "£51.77"; cents only
 * when there are any), dates as "3 Dec 2026".
 */
export function cellText(
  v: string | number | null | undefined,
  type: TableColumn['type'],
  currency?: string | number | null,
  /** The column has pence somewhere: every amount in it shows two decimals, so they line up. */
  cents?: boolean,
): string {
  if (v === null || v === undefined || v === '') return '—';
  if (type === 'money' && typeof v === 'number') {
    const digits = cents || !Number.isInteger(v) ? 2 : 0;
    if (typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)) {
      try {
        return new Intl.NumberFormat('en', {
          style: 'currency',
          currency,
          currencyDisplay: 'narrowSymbol',
          minimumFractionDigits: digits,
          maximumFractionDigits: 2,
        }).format(v);
      } catch {
        // An unknown code falls through to the plain number.
      }
    }
    return v.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: 2 });
  }
  if (type === 'number' && typeof v === 'number') return v.toLocaleString('en');
  if (type === 'date') {
    const d = new Date(String(v));
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  return String(v);
}

/** The columns people see: amounts carry their own currency sign, so its column stays out. */
export function shownColumns(columns: TableColumn[]): TableColumn[] {
  const signed = columns.some((c) => c.type === 'money');
  return signed ? columns.filter((c) => c.key !== 'currency') : columns;
}

/** Money columns where some amount has pence (their cells all show two decimals). */
export function centColumns(columns: TableColumn[], rows: TableRow[]): Set<string> {
  return new Set(
    columns
      .filter((c) => c.type === 'money')
      .filter((c) => rows.some((r) => typeof r[c.key] === 'number' && !Number.isInteger(r[c.key])))
      .map((c) => c.key),
  );
}

/**
 * Money columns summed over the rows given (the ones a search left), per currency: a total
 * always matches the rows above it, and never adds pounds to naira.
 */
export function sumRows(columns: TableColumn[], rows: TableRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of columns.filter((x) => x.type === 'money')) {
    const sums = new Map<string, number>();
    for (const r of rows) {
      const v = r[c.key];
      if (typeof v !== 'number') continue;
      const cur = typeof r.currency === 'string' ? r.currency : '';
      sums.set(cur, (sums.get(cur) ?? 0) + v);
    }
    const cents = [...sums.values()].some((v) => !Number.isInteger(Math.round(v * 100) / 100));
    if (sums.size)
      out[c.key] = [...sums]
        .map(([cur, v]) => cellText(Math.round(v * 100) / 100, 'money', cur || null, cents))
        .join(' + ');
  }
  return out;
}

/** The one currency every row shares, if they do (for a chart's labels). */
export function sharedCurrency(rows: TableRow[]): string | null {
  const first = rows[0]?.currency;
  return typeof first === 'string' && rows.every((r) => r.currency === first) ? first : null;
}

/** Stable keys for rows that have no id: their content, with a count on repeats. */
export function contentKeys<T>(items: T[], of: (x: T) => string): string[] {
  const seen = new Map<string, number>();
  return items.map((x) => {
    const k = of(x);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n === 1 ? k : `${k}#${n}`;
  });
}
