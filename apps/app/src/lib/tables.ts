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
      api<{ link: string }>(agent, `/api/tables/${encodeURIComponent(id)}/save`, {
        method: 'POST',
        body: { to },
      }),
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
      if (Platform.OS === 'web') window.open(url, '_blank', 'noopener');
      else await openURL(url);
    },
  });
}

/** A cell as people read it: amounts with two decimals, dates as "3 Dec 2026". */
export function cellText(v: string | number | null | undefined, type: TableColumn['type']): string {
  if (v === null || v === undefined || v === '') return '—';
  if (type === 'money' && typeof v === 'number')
    return v.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (type === 'number' && typeof v === 'number') return v.toLocaleString('en');
  if (type === 'date') {
    const d = new Date(String(v));
    if (!Number.isNaN(d.getTime()))
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  return String(v);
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
