import { type Href, router, useLocalSearchParams } from 'expo-router';
import { ChevronRight, Download } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import {
  Card,
  Field,
  Loading,
  Note,
  OUTCOME_DOT,
  Page,
  Pill,
  Segmented,
} from '@/components/you-ui';
import { cn } from '@/lib/cn';
import { exportCsv } from '@/lib/export';
import { useAgent } from '@/lib/session';
import {
  type ActivityFilter,
  type ActivityRow,
  activityHref,
  filterQuery,
  SOURCE_LOGO,
  SOURCE_NAME,
  useActivity,
  useActivityFacets,
  useHeatmap,
} from '@/lib/you';

const OUTCOMES = [
  { value: '', label: 'All' },
  { value: 'done', label: 'Done' },
  { value: 'not_done', label: "Didn't happen" },
  { value: 'uncertain', label: 'May have run' },
];
const STARTED = [
  { value: '', label: 'Anyone' },
  { value: 'you', label: 'You' },
  { value: 'routine', label: 'Routines' },
  { value: 'nobody', label: 'Nobody watching' },
];
const RANGES = [
  { value: '24h', label: '24 h' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
];
const STARTED_LABEL: Record<string, string> = {
  you: 'You',
  routine: 'Routine',
  item: 'From an item',
  nobody: 'Nobody watching',
  system: 'Rusuban',
};

/** Activity (surfaces §6, C14): every wake, read, decision and action, with what you said. */
export default function ActivityScreen() {
  const agent = useAgent();
  const params = useLocalSearchParams<{ q?: string }>();
  const [f, setF] = useState<ActivityFilter>({ range: '7d', q: params.q ?? '' });
  const [q, setQ] = useState(params.q ?? '');
  const [days, setDays] = useState<7 | 30>(7);
  const [exporting, setExporting] = useState<string | null>(null);
  const list = useActivity(f);
  const facets = useActivityFacets().data;
  const rows = useMemo(() => (list.data?.pages ?? []).flatMap((p) => p.items), [list.data]);
  const groups = useMemo(() => byDay(rows), [rows]);

  return (
    <Page
      muted="Activity,"
      title="everything Rusuban did"
      right={
        <Pill
          label={exporting === 'busy' ? 'Exporting…' : 'Export CSV'}
          icon={Download}
          disabled={exporting === 'busy'}
          onPress={async () => {
            setExporting('busy');
            try {
              await exportCsv(agent, filterQuery(f));
              setExporting(null);
            } catch {
              setExporting("Couldn't export. Try again.");
            }
          }}
        />
      }
    >
      {exporting && exporting !== 'busy' ? <Note tone="danger">{exporting}</Note> : null}
      <Heatmap days={days} onDays={setDays} />

      <Card>
        <Field
          value={q}
          onChangeText={setQ}
          placeholder="Search what happened…"
          onSubmitEditing={() => setF({ ...f, q })}
        />
        <Segmented
          options={RANGES}
          value={f.range ?? '7d'}
          onChange={(range) => setF({ ...f, range, q })}
        />
        <View className="flex-row flex-wrap gap-2">
          {OUTCOMES.map((o) => (
            <Pill
              key={o.label}
              label={o.label}
              active={(f.outcome ?? '') === o.value}
              onPress={() => setF({ ...f, outcome: o.value, q })}
            />
          ))}
        </View>
        {facets?.sources.length ? (
          <View className="flex-row flex-wrap gap-2">
            <Pill
              label="Every source"
              active={!f.source}
              onPress={() => setF({ ...f, source: '', q })}
            />
            {facets.sources.map((x) => (
              <Pill
                key={x.source}
                label={SOURCE_NAME[x.source] ?? x.source}
                active={f.source === x.source}
                onPress={() => setF({ ...f, source: x.source, q })}
              />
            ))}
          </View>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {STARTED.map((o) => (
            <Pill
              key={o.label}
              label={o.label}
              active={(f.startedBy ?? '') === o.value}
              onPress={() => setF({ ...f, startedBy: o.value, q })}
            />
          ))}
        </View>
      </Card>

      {list.isLoading ? <Loading /> : null}
      {!list.isLoading && rows.length === 0 ? (
        <Note>Nothing matches. Try a longer range or another filter.</Note>
      ) : null}
      {groups.map(([day, items]) => (
        <View key={day} className="gap-2">
          <Text className="px-1 text-[12px] uppercase tracking-[1.2px] text-muted">{day}</Text>
          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            {items.map((r) => (
              <Row key={r.id} r={r} />
            ))}
          </View>
        </View>
      ))}
      {list.hasNextPage ? (
        <View className="items-center">
          <Pill
            label={list.isFetchingNextPage ? 'Loading…' : 'Load more'}
            onPress={() => void list.fetchNextPage()}
          />
        </View>
      ) : null}
    </Page>
  );
}

function Row({ r }: { r: ActivityRow }) {
  const logo = r.source ? SOURCE_LOGO[r.source] : undefined;
  const href = activityHref(r);
  return (
    <Pressable
      disabled={!href}
      onPress={() => href && router.push(href as Href)}
      accessibilityRole={href ? 'link' : undefined}
      className={cn(
        'flex-row items-start gap-3 rounded-tile px-3 py-2.5',
        href && 'active:bg-tab-card web:hover:bg-tab-card',
      )}
    >
      <View className={cn('mt-1.5 h-2 w-2 rounded-full', OUTCOME_DOT[r.outcome] ?? 'bg-muted')} />
      <View className="flex-1 gap-0.5">
        <Text className="text-[14px] leading-5 text-ink">{r.title}</Text>
        {r.basis ? (
          <Text className="text-[13px] leading-5 text-muted" numberOfLines={2}>
            {r.startedBy === 'routine' ? 'Routine: ' : 'You said '}“{r.basis}”
          </Text>
        ) : null}
        <View className="flex-row flex-wrap items-center gap-2">
          <Text className="text-[12px] text-muted">
            {new Date(r.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
          </Text>
          <Text
            className={cn(
              'rounded-full px-2 py-0.5 text-[11px]',
              r.startedBy === 'nobody' ? 'bg-orange/15 text-orange' : 'bg-tab-card text-muted',
            )}
          >
            {STARTED_LABEL[r.startedBy] ?? r.startedBy}
          </Text>
          {r.outcome === 'uncertain' ? (
            <Text className="rounded-full bg-orange/15 px-2 py-0.5 text-[11px] text-orange">
              May have run
            </Text>
          ) : null}
        </View>
      </View>
      {logo ? <LogoTile slug={logo} name={SOURCE_NAME[r.source ?? ''] ?? ''} size={26} /> : null}
      {href ? <ChevronRight size={16} color="#A3A3A3" style={{ marginTop: 2 }} /> : null}
    </Pressable>
  );
}

function byDay(rows: ActivityRow[]): [string, ActivityRow[]][] {
  const out = new Map<string, ActivityRow[]>();
  const today = new Date().toDateString();
  const yesterday = new Date(Date.now() - 86_400_000).toDateString();
  for (const r of rows) {
    const d = new Date(r.at);
    const label =
      d.toDateString() === today
        ? 'Today'
        : d.toDateString() === yesterday
          ? 'Yesterday'
          : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
    out.set(label, [...(out.get(label) ?? []), r]);
  }
  return [...out];
}

/** Wakes per hour as a dot grid (Fly Sprites sleep when idle: each dot is the agent waking). */
function Heatmap({ days, onDays }: { days: 7 | 30; onDays: (d: 7 | 30) => void }) {
  const h = useHeatmap(days);
  const cells = new Map((h.data?.cells ?? []).map((c) => [`${c.day}|${c.hour}`, c]));
  // Every day of the range, empty ones too, on the owner's calendar.
  const tz = h.data?.timezone;
  const dayKeys = Array.from({ length: days }, (_, i) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(
      Date.now() - (days - 1 - i) * 86_400_000,
    ),
  );
  const max = Math.max(1, ...(h.data?.cells ?? []).map((c) => c.wakes));
  const totalWakes = (h.data?.cells ?? []).reduce((n, c) => n + c.wakes, 0);
  const rowsShown = days === 7 ? dayKeys : dayKeys.slice(-14);
  return (
    <Card
      title="When your agent woke"
      right={
        <Segmented
          options={[
            { value: '7', label: '7 days' },
            { value: '30', label: '30 days' },
          ]}
          value={String(days)}
          onChange={(v) => onDays(v === '30' ? 30 : 7)}
        />
      }
    >
      <Text className="text-[13px] leading-5 text-muted">
        {h.data
          ? `${totalWakes} wakes in ${days} days. It sleeps between them and costs nothing while asleep.`
          : '…'}
      </Text>
      <View className="gap-1.5">
        {rowsShown.map((day) => (
          <View key={day} className="flex-row items-center gap-2">
            <Text className="w-[44px] text-[11px] text-muted">
              {new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
                weekday: 'short',
                day: 'numeric',
              })}
            </Text>
            <View className="flex-1 flex-row justify-between">
              {Array.from({ length: 24 }, (_, hour) => {
                const c = cells.get(`${day}|${hour}`);
                const size = c?.wakes ? 4 + Math.round((c.wakes / max) * 7) : 3;
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the 24 hours of a day are fixed
                  <View key={hour} className="h-[11px] w-[11px] items-center justify-center">
                    <View
                      className={cn('rounded-full', c?.wakes ? 'bg-primary' : 'bg-line')}
                      style={{
                        width: size,
                        height: size,
                        opacity: c?.actions ? 1 : c?.wakes ? 0.55 : 1,
                      }}
                    />
                  </View>
                );
              })}
            </View>
          </View>
        ))}
        <View className="flex-row items-center gap-2">
          <View className="w-[44px]" />
          <View className="flex-1 flex-row justify-between">
            {['0', '6', '12', '18', '23'].map((t) => (
              <Text key={t} className="text-[10px] text-muted">
                {t}
              </Text>
            ))}
          </View>
        </View>
      </View>
    </Card>
  );
}
