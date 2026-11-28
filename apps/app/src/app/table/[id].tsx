import { openURL } from 'expo-linking';
import { type Href, router, useLocalSearchParams } from 'expo-router';
import { ArrowDown, ArrowUp, ArrowUpRight, Search } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { DeleteJobButton } from '@/components/delete-job';
import { Action, Sheet } from '@/components/sheet';
import { TableChart } from '@/components/table-chart';
import { Text } from '@/components/ui/text';
import { Loading } from '@/components/you-ui';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { RequirePaired } from '@/lib/session';
import {
  cellText,
  centColumns,
  contentKeys,
  type DataTable,
  shownColumns,
  sumRows,
  type TableColumn,
  useDownloadTable,
  useRefreshTable,
  useSaveTable,
  useTable,
} from '@/lib/tables';
import { useIcon } from '@/lib/theme';

/** Rows drawn at once; "Show more" draws the next batch. */
const PAGE = 300;
const WIDTH: Record<TableColumn['type'], number> = {
  text: 180,
  number: 110,
  money: 120,
  date: 124,
};

/**
 * A table, full screen: its chart, then the rows to search and sort (a row opens its record),
 * with a totals row; saved to Drive or Box, downloaded, refreshed from its source, or deleted.
 */
export default function TableScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <RequirePaired>
      <Sheet label="Table" width={980} action={<DeleteJobButton kind="table" id={id} />}>
        <TableDetail id={id} />
      </Sheet>
    </RequirePaired>
  );
}

function TableDetail({ id }: { id: string }) {
  const q = useTable(id);
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Text className="text-[15px] text-danger">Couldn't load this table.</Text>;
  return <Body t={q.data.table} totals={q.data.totals} summary={q.data.summary} />;
}

function Body({
  t,
  totals,
  summary,
}: {
  t: DataTable;
  totals: Record<string, string>;
  summary: string;
}) {
  const icon = useIcon();
  const save = useSaveTable(t.id);
  const download = useDownloadTable(t.id);
  const refresh = useRefreshTable(t.id);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: string; up: boolean } | null>(null);
  const [shown, setShown] = useState(PAGE);
  const rows = useMemo(() => {
    const words = query.trim().toLowerCase();
    const kept = words
      ? t.rows.filter((r) =>
          t.columns.some((c) =>
            String(r[c.key] ?? '')
              .toLowerCase()
              .includes(words),
          ),
        )
      : t.rows;
    if (!sort) return kept;
    // One comparison per column type; blanks always last, whichever way it's sorted.
    const type = t.columns.find((c) => c.key === sort.key)?.type ?? 'text';
    const sortKey = (v: unknown): number | string | null => {
      if (v === null || v === undefined || v === '') return null;
      if (type === 'number' || type === 'money') {
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      }
      if (type === 'date') {
        const d = Date.parse(String(v));
        return Number.isNaN(d) ? null : d;
      }
      return String(v);
    };
    return [...kept].sort((a, b) => {
      const x = sortKey(a[sort.key]);
      const y = sortKey(b[sort.key]);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      const c =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x).localeCompare(String(y), undefined, { numeric: true });
      return sort.up ? c : -c;
    });
  }, [t, query, sort]);
  const keys = contentKeys(rows.slice(0, shown), (r) => JSON.stringify(r));
  const columns = shownColumns(t.columns);
  const cents = centColumns(t.columns, t.rows);
  // The total under a search is the total of what it found.
  const shownTotals = query.trim() ? sumRows(t.columns, rows) : totals;
  const refused =
    save.error instanceof ApiError && save.error.code === 'app'
      ? `${save.variables === 'box' ? 'Box' : 'Google Drive'} isn’t connected. Connect it under You → Apps.`
      : save.isError
        ? 'Couldn’t save it. Try again.'
        : null;
  const openLink = (url: string) =>
    Platform.OS === 'web' ? window.open(url, '_blank', 'noopener') : void openURL(url);
  const driveLink = save.data && save.variables === 'drive' ? save.data.link : t.drive?.link;
  return (
    <View className="gap-5">
      <View className="gap-1">
        <Text className="font-sans-medium text-[22px] leading-7 text-ink">{t.title}</Text>
        <Text className="text-[13px] text-muted">
          {summary} · updated {timeAgo(t.refreshedAt)}
        </Text>
      </View>

      {t.chart ? (
        <View className="rounded-card border border-line bg-surface p-4">
          <TableChart chart={t.chart} columns={t.columns} rows={t.rows} height={200} />
        </View>
      ) : null}

      <View className="flex-row flex-wrap gap-2">
        {driveLink ? (
          <Pressable
            onPress={() => openLink(driveLink)}
            accessibilityRole="link"
            className="flex-row items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 active:opacity-80"
          >
            <Text className="font-sans-medium text-[14px] text-primary-ink">Open in Drive</Text>
            <ArrowUpRight size={14} color={icon.onPrimary} />
          </Pressable>
        ) : (
          <Action
            label={save.isPending && save.variables === 'drive' ? 'Saving…' : 'Save to Drive'}
            primary
            onPress={() => save.mutate('drive')}
          />
        )}
        <Action
          label={
            save.isPending && save.variables === 'box'
              ? 'Saving…'
              : t.box || (save.isSuccess && save.variables === 'box')
                ? 'Saved to Box'
                : 'Save to Box'
          }
          onPress={() => save.mutate('box')}
        />
        <Action
          label={download.isPending ? 'Preparing…' : 'Download'}
          onPress={() => download.mutate('xlsx')}
        />
        {t.source ? (
          <Action
            label={refresh.isPending ? 'Updating…' : 'Refresh'}
            onPress={() => refresh.mutate()}
          />
        ) : null}
      </View>
      {refused ? <Text className="text-[13px] text-danger">{refused}</Text> : null}
      {save.data?.partial ? (
        <Text className="text-[13px] text-muted">
          Saved the CSV to Box. The Excel copy didn’t upload; try again for it.
        </Text>
      ) : null}

      <View className="flex-row items-center gap-2 rounded-xl border border-line bg-surface px-3">
        <Search size={15} color={icon.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search the table"
          placeholderTextColor="#A3A3A3"
          className="flex-1 py-2.5 font-sans text-[14px] text-ink"
        />
      </View>

      <ScrollView
        horizontal
        className="rounded-card border border-line bg-surface"
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <View style={{ flexGrow: 1 }}>
          <View className="flex-row bg-tab-card">
            {columns.map((c) => {
              const on = sort?.key === c.key;
              return (
                <Pressable
                  key={c.key}
                  onPress={() =>
                    setSort(
                      on ? { key: c.key, up: !sort?.up } : { key: c.key, up: c.type === 'text' },
                    )
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`Sort by ${c.label}`}
                  style={grow(c)}
                  className={cn(
                    'flex-row items-center gap-1 px-3 py-2.5 web:hover:opacity-80',
                    (c.type === 'money' || c.type === 'number') && 'justify-end',
                  )}
                >
                  <Text className="font-sans-medium text-[12.5px] text-muted" numberOfLines={1}>
                    {c.label}
                  </Text>
                  {on ? (
                    sort?.up ? (
                      <ArrowUp size={12} color={icon.ink} />
                    ) : (
                      <ArrowDown size={12} color={icon.ink} />
                    )
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          {rows.slice(0, shown).map((r, i) => (
            <Pressable
              key={keys[i]}
              disabled={!r._href}
              onPress={() => r._href && router.push(r._href as Href)}
              className="flex-row border-t border-line active:bg-tab-card web:hover:bg-tab-card"
            >
              {columns.map((c) => (
                <Cell key={c.key} column={c}>
                  {cellText(r[c.key], c.type, r.currency, cents.has(c.key))}
                </Cell>
              ))}
            </Pressable>
          ))}
          {rows.length ? null : (
            <Text className="border-t border-line px-3 py-3 text-[13.5px] text-muted">
              Nothing matches “{query.trim()}”.
            </Text>
          )}
          {Object.keys(shownTotals).length && rows.length ? (
            <View className="flex-row border-t border-line bg-tab-card">
              {columns.map((c, i) => (
                <Cell key={c.key} column={c} strong>
                  {shownTotals[c.key] ??
                    (i === 0
                      ? rows.length > shown
                        ? `Total of ${rows.length.toLocaleString('en')}`
                        : 'Total'
                      : '')}
                </Cell>
              ))}
            </View>
          ) : null}
        </View>
      </ScrollView>
      {rows.length > shown ? (
        <Action
          label={`Show ${Math.min(PAGE, rows.length - shown)} more`}
          onPress={() => setShown((n) => n + PAGE)}
        />
      ) : null}
      {t.truncated ? (
        <Text className="text-[12px] text-muted">
          Showing the newest {t.rows.length.toLocaleString('en')} rows.
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A column's share of the row: its base width, growing to fill a wide card. Header, rows and
 * totals use the same base and grow, so they stay lined up.
 */
const grow = (c: TableColumn) => ({ flexBasis: WIDTH[c.type], flexGrow: 1, flexShrink: 0 });

/**
 * One cell. The padding sits on a wrapper: on web a two-line clamp with padding on the text
 * itself lets the third line show through the bottom padding.
 */
function Cell({
  column,
  strong = false,
  children,
}: {
  column: TableColumn;
  strong?: boolean;
  children: string;
}) {
  const right = column.type === 'money' || column.type === 'number';
  return (
    <View style={grow(column)} className="px-3 py-2.5">
      <Text
        className={cn(
          'text-ink',
          strong ? 'font-sans-medium text-[13px]' : 'text-[13.5px]',
          right && 'text-right',
        )}
        numberOfLines={2}
      >
        {children}
      </Text>
    </View>
  );
}
