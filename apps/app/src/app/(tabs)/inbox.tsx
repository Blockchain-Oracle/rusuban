import { useQuery } from '@tanstack/react-query';
import { Check, CheckCheck } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BrandLogo } from '@/components/brand-logo';
import { DottedCanvas } from '@/components/canvas';
import { ConditionBanners } from '@/components/conditions';
import { ItemRow } from '@/components/item-row';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { brandOf, brandsIn } from '@/lib/brands';
import { cn } from '@/lib/cn';
import { groupItems, type Item, useBulkItems } from '@/lib/items';
import { useAgent } from '@/lib/session';

type Bucket = 'needs_you' | 'waiting' | 'can_wait' | 'ignore';

/** How long "Undo" stays after Clear all. */
const UNDO_MS = 6_000;
/** Items per tab (the agent's cap), so Clear all covers everything listed. */
const TAB_LIMIT = 500;

const TABS: { bucket: Bucket; label: string; empty: string }[] = [
  {
    bucket: 'needs_you',
    label: 'Needs you',
    empty: 'Nothing needs you right now. New things land here and in your thread.',
  },
  {
    bucket: 'waiting',
    label: 'Waiting',
    empty:
      'Nobody owes you an answer. Mail you sent that asked for something lands here when 3 days pass without a reply.',
  },
  {
    bucket: 'can_wait',
    label: 'Later',
    empty: 'Nothing for later. News from people, with nothing to answer, lands here.',
  },
  {
    bucket: 'ignore',
    label: 'Filed',
    empty:
      'Nothing filed. Codes, your own sign-ins and app approvals, service notices, receipts, newsletters and promotions land here.',
  },
];

function useBucket(bucket: Bucket) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['home', 'inbox', bucket],
    queryFn: () => api<{ items: Item[] }>(agent, `/api/items?bucket=${bucket}&limit=${TAB_LIMIT}`),
  });
}

/**
 * Everything the agent read, from every app: Needs you · Waiting · Later · Filed, each row with the one
 * line on why it landed there. Nothing it reads is hidden.
 */
export default function Inbox() {
  const [tab, setTab] = useState<Bucket>('needs_you');
  /** The service filter (Google, Slack, Box…): only services with something in this tab show. */
  const [source, setSource] = useState<string | null>(null);
  const buckets = {
    needs_you: useBucket('needs_you'),
    waiting: useBucket('waiting'),
    can_wait: useBucket('can_wait'),
    ignore: useBucket('ignore'),
  };
  const items = buckets[tab].data?.items ?? [];
  const brands = brandsIn(items);
  // Wide enough for the service chips to wrap instead of scrolling sideways.
  const roomy = useWindowDimensions().width >= 900;
  const shown = source ? items.filter((i) => brandOf(i).key === source) : items;
  const groups = groupItems(shown);
  const meta = TABS.find((t) => t.bucket === tab) ?? TABS[0];
  const bulk = useBulkItems();
  // The last "Clear all", kept for a few seconds so it can be undone.
  const [cleared, setCleared] = useState<string[] | null>(null);
  useEffect(() => {
    if (!cleared) return;
    const t = setTimeout(() => setCleared(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [cleared]);
  // Undo runs only after the clear it undoes has landed.
  const clearing = useRef<Promise<unknown>>(Promise.resolve());
  const clearAll = () => {
    const ids = shown.map((i) => i.id);
    if (!ids.length) return;
    clearing.current = bulk.mutateAsync({ ids, action: 'done' }).catch(() => undefined);
    setCleared(ids);
    setSource(null);
  };
  const undo = () => {
    const ids = cleared;
    setCleared(null);
    if (ids) void clearing.current.then(() => bulk.mutate({ ids, action: 'undo' }));
  };

  return (
    <DottedCanvas>
      <SafeAreaView edges={['top']} className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[820px] gap-5 px-5 pb-10 pt-6">
          <View className="gap-1">
            <Text className="font-sans-medium text-[28px] text-ink">Inbox</Text>
            <Text className="text-[14px] text-muted">
              Everything your agent read from your apps, sorted by Jev (TypeSafe's model that judges
              what needs you).
            </Text>
          </View>
          <ConditionBanners where="inbox" />
          <View className="flex-row gap-1 self-start rounded-full border border-line bg-surface p-1">
            {TABS.map((t) => {
              const n = buckets[t.bucket].data?.items.length;
              const on = t.bucket === tab;
              return (
                <Pressable
                  key={t.bucket}
                  onPress={() => {
                    setTab(t.bucket);
                    setSource(null);
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  className={cn(
                    'flex-row items-center gap-1.5 rounded-full px-4 py-2',
                    on ? 'bg-primary' : 'active:bg-tab-card',
                  )}
                >
                  <Text
                    className={cn(
                      'font-sans-medium text-[14px]',
                      on ? 'text-primary-ink' : 'text-ink',
                    )}
                  >
                    {t.label}
                  </Text>
                  {n !== undefined ? (
                    <Text className={cn('text-[13px]', on ? 'text-primary-ink/80' : 'text-muted')}>
                      {n}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          {brands.length > 1 ? (
            <ScrollView
              horizontal={!roomy}
              scrollEnabled={!roomy}
              showsHorizontalScrollIndicator={false}
              contentContainerClassName={roomy ? 'flex-row flex-wrap gap-2' : 'gap-2'}
            >
              <Pressable
                onPress={() => setSource(null)}
                className={cn(
                  'rounded-full border px-3 py-1.5',
                  source === null ? 'border-primary bg-primary/10' : 'border-line bg-surface',
                )}
              >
                <Text className="font-sans-medium text-[13px] text-ink">
                  All apps <Text className="text-[13px] text-muted">{items.length}</Text>
                </Text>
              </Pressable>
              {brands.map((b) => (
                <Pressable
                  key={b.key}
                  onPress={() => setSource(b.key)}
                  className={cn(
                    'flex-row items-center gap-2 rounded-full border py-1 pl-1 pr-3',
                    source === b.key ? 'border-primary bg-primary/10' : 'border-line bg-surface',
                  )}
                >
                  <BrandLogo brand={b} size={24} />
                  <Text className="font-sans-medium text-[13px] text-ink">
                    {b.name} <Text className="text-[13px] text-muted">{b.count}</Text>
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          {groups.length ? (
            <View className="flex-row items-center justify-between">
              <Text className="text-[13px] text-muted">
                {shown.length} item{shown.length === 1 ? '' : 's'}
                {source ? ` from ${brands.find((b) => b.key === source)?.name ?? 'this app'}` : ''}
              </Text>
              <Pressable
                onPress={clearAll}
                accessibilityRole="button"
                className="flex-row items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 active:bg-tab-card"
              >
                <CheckCheck size={14} color="#097BFF" />
                <Text className="font-sans-medium text-[13px] text-ink">Clear all</Text>
              </Pressable>
            </View>
          ) : null}
          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            {groups.map((g) => (
              <ItemRow key={g[0]?.id} group={g} />
            ))}
            {buckets[tab].data && !groups.length ? (
              <View className="items-center gap-2 px-6 py-10">
                <View className="h-12 w-12 items-center justify-center rounded-full bg-success/15">
                  <Check size={22} color="#2BB673" strokeWidth={2.4} />
                </View>
                <Text className="font-sans-semibold text-[17px] text-ink">All clear</Text>
                <Text className="text-center text-[14px] text-muted">{meta.empty}</Text>
              </View>
            ) : null}
            {!buckets[tab].data ? (
              <View className="gap-3 p-3">
                {[0, 1, 2].map((n) => (
                  <View key={n} className="h-14 rounded-tile bg-tab-card" />
                ))}
              </View>
            ) : null}
          </View>
        </ScrollView>
        {cleared ? (
          <View className="absolute inset-x-0 bottom-6 items-center px-5" pointerEvents="box-none">
            <View className="flex-row items-center gap-4 rounded-full bg-night px-5 py-3">
              <Text className="text-[14px] text-white">
                Cleared {cleared.length} item{cleared.length === 1 ? '' : 's'}
              </Text>
              <Pressable onPress={undo} hitSlop={8}>
                <Text className="font-sans-semibold text-[14px] text-cyan">Undo</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </SafeAreaView>
    </DottedCanvas>
  );
}
