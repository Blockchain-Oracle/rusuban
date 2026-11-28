import { openURL } from 'expo-linking';
import { router } from 'expo-router';
import { ArrowUpRight, Table2 } from 'lucide-react-native';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { TableChart } from '@/components/table-chart';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  cellText,
  centColumns,
  contentKeys,
  shownColumns,
  type TableCardData,
  useSaveTable,
} from '@/lib/tables';
import { useIcon } from '@/lib/theme';

/**
 * A table the agent showed, in the thread: its title and one line, a small chart, the first
 * rows, then Open (full screen) and Save to Drive. Built from the tool's own answer: no fetch.
 */
export function TableCard({ t }: { t: TableCardData }) {
  const icon = useIcon();
  const phone = useWindowDimensions().width < 640;
  const save = useSaveTable(t.tableId);
  const cols = shownColumns(t.columns).slice(0, phone ? 3 : 5);
  const link = save.data?.link;
  const refused =
    save.error instanceof ApiError && save.error.code === 'app'
      ? 'Google Drive isn’t connected. Connect it under You → Apps.'
      : save.isError
        ? 'Couldn’t save it. Try again.'
        : null;
  const keys = contentKeys(t.preview, (r) => JSON.stringify(r));
  const cents = centColumns(t.columns, t.preview);
  const open = () => router.push({ pathname: '/table/[id]', params: { id: t.tableId } });
  return (
    <View className="max-w-[640px] gap-3 rounded-card border border-line bg-surface p-4">
      <Pressable onPress={open} className="flex-row items-center gap-3 active:opacity-80">
        <View className="h-9 w-9 items-center justify-center rounded-tile bg-primary/10">
          <Table2 size={17} color={icon.primary} />
        </View>
        <View className="flex-1">
          <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
            {t.title}
          </Text>
          <Text className="text-[13px] text-muted">{t.summary}</Text>
        </View>
      </Pressable>
      {t.chart ? (
        <TableChart chart={t.chart} columns={t.columns} rows={t.preview} height={72} compact />
      ) : null}
      <View className="overflow-hidden rounded-tile border border-line">
        <View className="flex-row bg-tab-card">
          {cols.map((c) => (
            <Text
              key={c.key}
              className={cn(
                'flex-1 px-2.5 py-1.5 text-[12px] text-muted',
                (c.type === 'money' || c.type === 'number') && 'text-right',
              )}
              numberOfLines={1}
            >
              {c.label}
            </Text>
          ))}
        </View>
        {t.preview.map((r, i) => (
          <View key={keys[i]} className="flex-row border-t border-line">
            {cols.map((c) => (
              <Text
                key={c.key}
                className={cn(
                  'flex-1 px-2.5 py-1.5 text-[13px] text-ink',
                  (c.type === 'money' || c.type === 'number') && 'text-right',
                )}
                numberOfLines={1}
              >
                {cellText(r[c.key], c.type, r.currency, cents.has(c.key))}
              </Text>
            ))}
          </View>
        ))}
      </View>
      {t.rowCount > t.preview.length ? (
        <Text className="text-[12px] text-muted">
          {t.rowCount - t.preview.length} more in the full table
        </Text>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <Pressable
          onPress={open}
          accessibilityRole="button"
          className="rounded-xl bg-primary px-3.5 py-2 active:opacity-80"
        >
          <Text className="font-sans-medium text-[13px] text-primary-ink">Open</Text>
        </Pressable>
        {link ? (
          <Pressable
            onPress={() =>
              Platform.OS === 'web' ? window.open(link, '_blank', 'noopener') : openURL(link)
            }
            accessibilityRole="link"
            className="flex-row items-center gap-1.5 rounded-xl bg-tab-card px-3.5 py-2 active:opacity-80"
          >
            <Text className="font-sans-medium text-[13px] text-ink">Saved · Open in Drive</Text>
            <ArrowUpRight size={13} color={icon.muted} />
          </Pressable>
        ) : (
          <Pressable
            onPress={() => save.mutate('drive')}
            disabled={save.isPending}
            accessibilityRole="button"
            className="rounded-xl bg-tab-card px-3.5 py-2 active:opacity-80"
          >
            <Text className="font-sans-medium text-[13px] text-ink">
              {save.isPending ? 'Saving…' : 'Save to Drive'}
            </Text>
          </Pressable>
        )}
      </View>
      {refused ? <Text className="text-[13px] text-danger">{refused}</Text> : null}
    </View>
  );
}
