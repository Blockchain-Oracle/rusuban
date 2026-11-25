import { router } from 'expo-router';
import { Eye, Globe, Phone, Plus, RefreshCw } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DottedCanvas } from '@/components/canvas';
import { MerchantMark } from '@/components/merchant-mark';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { CALL_STATUS, callIsLive, useCalls } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import {
  type Case,
  caseAmount,
  headline,
  KIND_LABEL,
  money,
  STAGE_LABEL,
  useCases,
  useMoney,
  useScan,
} from '@/lib/money';
import {
  ERRAND_STATUS,
  errandIsLive,
  useErrands,
  useNewWatcher,
  useWatchers,
  WATCH_KIND,
  type WatcherKind,
} from '@/lib/web';

/**
 * Jobs (surfaces §5): every multi-step piece of work the agent runs. Money back is the first
 * kind: totals, open and closed cases, and a scan on demand. Calls, errands, code and mini-apps
 * join here as they are built.
 */
export default function JobsScreen() {
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const m = useMoney();
  const list = useCases(tab);
  const scan = useScan();
  const owed = m.data ? headline(m.data.open) : null;
  const back = m.data ? headline(m.data.recovered) : null;
  const items = list.data?.items ?? [];

  return (
    <DottedCanvas>
      <SafeAreaView edges={['top']} className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[900px] gap-5 px-5 pb-10 pt-6">
          <Text className="font-sans-medium text-[32px] leading-10 text-muted">
            Jobs,{' '}
            <Text className="font-sans-medium text-[32px] leading-10 text-ink">
              money, errands and calls
            </Text>
          </Text>

          <View className="flex-row gap-3">
            <Stat label="Owed to you" value={owed?.main ?? '—'} more={owed?.more} />
            <Stat label="Recovered" value={back?.main ?? '—'} more={back?.more} />
          </View>

          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            <View className="flex-row items-center justify-between px-3 pt-2">
              <View className="flex-row gap-5">
                {(['open', 'closed'] as const).map((t) => (
                  <Pressable key={t} onPress={() => setTab(t)} className="pb-2">
                    <Text
                      className={cn(
                        'text-[15px]',
                        tab === t ? 'font-sans-medium text-ink' : 'text-muted',
                      )}
                    >
                      {t === 'open' ? 'Open' : 'Closed'}
                    </Text>
                    {tab === t ? <View className="mt-1.5 h-0.5 rounded-full bg-primary" /> : null}
                  </Pressable>
                ))}
              </View>
              <Pressable
                onPress={() => scan.mutate()}
                disabled={m.data?.scanning || scan.isPending}
                className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
              >
                <RefreshCw size={13} color="#A3A3A3" />
                <Text className="text-[13px] text-muted">
                  {m.data?.scanning || scan.isPending ? 'Scanning…' : 'Scan my inbox'}
                </Text>
              </Pressable>
            </View>
            {items.map((c) => (
              <CaseRow key={c.id} c={c} />
            ))}
            {list.data && !items.length ? (
              <Text className="px-3 py-5 text-[14px] leading-5 text-muted">
                {tab === 'open'
                  ? m.data?.lastScanAt
                    ? `Nothing owed right now. Last checked ${timeAgo(m.data.lastScanAt)}.`
                    : 'Rusuban looks through 90 days of Gmail for refunds owed, price rises, trials about to bill, double charges and delay claims.'
                  : 'Resolved and dismissed cases show up here.'}
              </Text>
            ) : null}
          </View>
          <ErrandsSection />
          <WatchersSection />
          <CallsSection />
        </ScrollView>
      </SafeAreaView>
    </DottedCanvas>
  );
}

/** Errands (C8): browser runs, live ones first. */
function ErrandsSection() {
  const q = useErrands();
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <Text className="px-3 pb-1 pt-3 font-sans-medium text-[15px] text-ink">Web errands</Text>
      {items.slice(0, 20).map((e) => (
        <Pressable
          key={e.id}
          onPress={() => router.push({ pathname: '/errand/[id]', params: { id: e.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
        >
          <View
            className={cn(
              'h-10 w-10 items-center justify-center rounded-tile',
              errandIsLive(e) ? 'bg-primary' : 'bg-primary/10',
            )}
          >
            <Globe size={17} color={errandIsLive(e) ? '#FFFFFF' : '#097BFF'} />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {e.plan.goal}
            </Text>
            <Text className="text-[14px] text-muted" numberOfLines={1}>
              {e.result ?? e.plan.domains.join(', ')}
            </Text>
          </View>
          <View className="items-end gap-1">
            <Text className="text-[12px] text-muted">{timeAgo(e.createdAt)}</Text>
            <Text className="text-[12px] text-ink">{ERRAND_STATUS[e.status]}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** Watchers (C8): pages checked on a schedule, with a form to add one. */
function WatchersSection() {
  const q = useWatchers();
  const [adding, setAdding] = useState(false);
  const items = (q.data?.items ?? []).filter((w) => w.status !== 'done');
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <View className="flex-row items-center justify-between px-3 pb-1 pt-3">
        <Text className="font-sans-medium text-[15px] text-ink">Watchers</Text>
        <Pressable
          onPress={() => setAdding((v) => !v)}
          className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
        >
          <Plus size={13} color="#A3A3A3" />
          <Text className="text-[13px] text-muted">{adding ? 'Close' : 'New watcher'}</Text>
        </Pressable>
      </View>
      {adding ? <NewWatcher onDone={() => setAdding(false)} /> : null}
      {items.map((w) => (
        <Pressable
          key={w.id}
          onPress={() => router.push({ pathname: '/watcher/[id]', params: { id: w.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
        >
          <View className="h-10 w-10 items-center justify-center rounded-tile bg-cyan/15">
            <Eye size={17} color="#097BFF" />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {w.title ?? w.domain}
            </Text>
            <Text className="text-[14px] text-muted" numberOfLines={1}>
              {w.want}
            </Text>
          </View>
          <View className="items-end gap-1">
            {w.lastValue?.price ? (
              <Text className="font-sans-medium text-[15px] text-ink">
                {money(w.lastValue.price.minor, w.lastValue.price.currency)}
              </Text>
            ) : null}
            <Text className="text-[12px] text-muted">
              {w.status === 'paused'
                ? 'Paused'
                : w.hitCount
                  ? `${w.hitCount} hit${w.hitCount === 1 ? '' : 's'}`
                  : 'Watching'}
            </Text>
          </View>
        </Pressable>
      ))}
      {q.data && !items.length && !adding ? (
        <Text className="px-3 py-4 text-[14px] leading-5 text-muted">
          Watch a page for a lower price, a restock, or any change. Or ask in chat: “tell me when
          this jacket is under $120”.
        </Text>
      ) : null}
    </View>
  );
}

const KINDS: WatcherKind[] = ['price_below', 'in_stock', 'change', 'match'];
const CADENCES = [
  { label: '15 min', min: 15 },
  { label: '1 hour', min: 60 },
  { label: '6 hours', min: 360 },
  { label: 'Daily', min: 1440 },
];

function NewWatcher({ onDone }: { onDone: () => void }) {
  const create = useNewWatcher();
  const [url, setUrl] = useState('');
  const [kind, setKind] = useState<WatcherKind>('price_below');
  const [target, setTarget] = useState('');
  const [want, setWant] = useState('');
  const [cadence, setCadence] = useState(60);
  const field =
    'rounded-xl border border-line bg-canvas px-3 py-2.5 font-sans text-[15px] text-ink';
  return (
    <View className="mx-3 mb-2 gap-3 rounded-tile bg-tab-card p-4">
      <TextInput
        value={url}
        onChangeText={setUrl}
        placeholder="Page link, e.g. https://shop.example.com/jacket"
        placeholderTextColor="#A3A3A3"
        autoCapitalize="none"
        keyboardType="url"
        className={field}
      />
      <View className="flex-row flex-wrap gap-2">
        {KINDS.map((k) => (
          <Pressable
            key={k}
            onPress={() => setKind(k)}
            className={cn('rounded-full px-3 py-1.5', kind === k ? 'bg-primary' : 'bg-surface')}
          >
            <Text className={cn('text-[13px]', kind === k ? 'text-primary-ink' : 'text-ink')}>
              {WATCH_KIND[k]}
            </Text>
          </Pressable>
        ))}
      </View>
      {kind === 'price_below' ? (
        <TextInput
          value={target}
          onChangeText={setTarget}
          placeholder="Target with currency, e.g. $120"
          placeholderTextColor="#A3A3A3"
          className={field}
        />
      ) : null}
      <TextInput
        value={want}
        onChangeText={setWant}
        placeholder={
          kind === 'match'
            ? 'What should it find? e.g. a size M in navy'
            : 'Note for you, e.g. the navy jacket'
        }
        placeholderTextColor="#A3A3A3"
        className={field}
      />
      <View className="flex-row flex-wrap gap-2">
        {CADENCES.map((c) => (
          <Pressable
            key={c.min}
            onPress={() => setCadence(c.min)}
            className={cn('rounded-full px-3 py-1.5', cadence === c.min ? 'bg-ink' : 'bg-surface')}
          >
            <Text className={cn('text-[13px]', cadence === c.min ? 'text-surface' : 'text-ink')}>
              {c.label}
            </Text>
          </Pressable>
        ))}
      </View>
      {create.isError ? (
        <Text className="text-[13px] text-danger">
          {create.error instanceof ApiError && create.error.code === 'bad_target'
            ? 'Write the target with its currency, like $120.'
            : create.error instanceof ApiError && create.error.code === 'bad_url'
              ? 'Use a public page link starting with https://'
              : "Couldn't add it. Check the link and try again."}
        </Text>
      ) : null}
      <Pressable
        disabled={create.isPending || url.length < 8}
        onPress={() =>
          create.mutate(
            {
              url,
              kind,
              want: want || (kind === 'price_below' ? `Under ${target}` : WATCH_KIND[kind]),
              target: kind === 'price_below' ? target : undefined,
              cadenceMinutes: cadence,
            },
            { onSuccess: onDone },
          )
        }
        className="self-start rounded-xl bg-primary px-4 py-2.5 active:opacity-80"
      >
        <Text className="font-sans-medium text-[14px] text-primary-ink">
          {create.isPending ? 'Adding…' : 'Start watching'}
        </Text>
      </Pressable>
    </View>
  );
}

/** Calls (C7): every call the agent placed or proposed, newest first. */
function CallsSection() {
  const q = useCalls();
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <Text className="px-3 pb-1 pt-3 font-sans-medium text-[15px] text-ink">Calls</Text>
      {items.slice(0, 20).map((k) => (
        <Pressable
          key={k.id}
          onPress={() => router.push({ pathname: '/call/[id]', params: { id: k.id } })}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
        >
          <View
            className={cn(
              'h-10 w-10 items-center justify-center rounded-tile',
              callIsLive(k) ? 'bg-primary' : 'bg-primary/10',
            )}
          >
            <Phone size={17} color={callIsLive(k) ? '#FFFFFF' : '#097BFF'} />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {k.business}
            </Text>
            <Text className="text-[14px] text-muted" numberOfLines={1}>
              {k.summary ?? k.goal}
            </Text>
          </View>
          <View className="items-end gap-1">
            <Text className="text-[12px] text-muted">{timeAgo(k.createdAt)}</Text>
            <Text className="text-[12px] text-ink">{CALL_STATUS[k.status]}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

function Stat({ label, value, more }: { label: string; value: string; more?: string[] }) {
  return (
    <View className="flex-1 gap-1 rounded-card border border-line bg-surface p-4">
      <Text className="text-[13px] text-muted">{label}</Text>
      <Text className="font-sans-semibold text-[26px] text-ink">{value}</Text>
      {more?.length ? <Text className="text-[12px] text-muted">+ {more.join(' + ')}</Text> : null}
    </View>
  );
}

const STAGE_TONE: Record<Case['stage'], string> = {
  found: 'bg-orange/15',
  drafted: 'bg-primary/15',
  sent: 'bg-cyan/15',
  replied: 'bg-primary/15',
  resolved: 'bg-[#2BB673]/15',
  dismissed: 'bg-tab-card',
};

function CaseRow({ c }: { c: Case }) {
  const amount = caseAmount(c);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/case/[id]', params: { id: c.id } })}
      className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
    >
      <MerchantMark name={c.merchant} domain={c.merchantDomain} size={40} />
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
            {c.merchant}
          </Text>
          <Text className="text-[12px] text-muted">{KIND_LABEL[c.kind]}</Text>
        </View>
        <Text className="text-[14px] text-muted" numberOfLines={1}>
          {c.summary}
        </Text>
      </View>
      <View className="items-end gap-1">
        <Text className="font-sans-medium text-[15px] text-ink">{amount ?? '—'}</Text>
        <View className={cn('rounded-md px-2 py-0.5', STAGE_TONE[c.stage])}>
          <Text className="text-[11px] text-ink">{STAGE_LABEL[c.stage]}</Text>
        </View>
      </View>
    </Pressable>
  );
}
