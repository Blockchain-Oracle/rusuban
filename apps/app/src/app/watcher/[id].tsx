import { openURL } from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { ExternalLink, Eye, X } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { DeleteJobButton } from '@/components/delete-job';
import { Text } from '@/components/ui/text';
import { Loading } from '@/components/you-ui';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { money } from '@/lib/money';
import { RequirePaired } from '@/lib/session';
import { useWatcher, useWatcherAction, WATCH_KIND, type Watcher } from '@/lib/web';

/** A watcher: what it watches, its last reading, and every hit. */
export default function WatcherScreen() {
  return (
    <RequirePaired>
      <WatcherDetail />
    </RequirePaired>
  );
}

function WatcherDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useWatcher(id);
  const body = (
    <ScrollView contentContainerClassName="gap-5 p-5 pb-10">
      <View className="flex-row items-center justify-between">
        <Text className="text-[13px] text-muted">Watcher</Text>
        <View className="flex-row items-center gap-1">
          <DeleteJobButton kind="watcher" id={id} />
          <Pressable
            onPress={() => router.back()}
            hitSlop={12}
            accessibilityLabel="Close"
            className="h-9 w-9 items-center justify-center rounded-xl bg-tab-card"
          >
            <X size={18} color="#A3A3A3" />
          </Pressable>
        </View>
      </View>
      {q.data ? <Detail w={q.data.watcher} hits={q.data.hits} /> : null}
      {q.isLoading ? <Loading /> : null}
      {q.isError ? (
        <Text className="text-[15px] text-danger">Couldn't load this watcher.</Text>
      ) : null}
    </ScrollView>
  );
  if (Platform.OS !== 'web') return <View className="flex-1 bg-canvas">{body}</View>;
  return (
    <View className="flex-1 flex-row">
      <Pressable
        onPress={() => router.back()}
        className="flex-1 bg-black/40"
        accessibilityLabel="Close"
      />
      <View className="w-full max-w-[560px] border-l border-line bg-canvas shadow-2xl">{body}</View>
    </View>
  );
}

function Detail({ w, hits }: { w: Watcher; hits: { id: number; summary: string; at: number }[] }) {
  const act = useWatcherAction();
  const v = w.lastValue;
  const every = w.cadenceMinutes >= 60 ? `${w.cadenceMinutes / 60} h` : `${w.cadenceMinutes} min`;
  return (
    <View className="gap-5">
      <View className="flex-row items-center gap-3">
        <View className="h-12 w-12 items-center justify-center rounded-tile bg-cyan/15">
          <Eye size={22} color="#097BFF" />
        </View>
        <View className="flex-1">
          <Text className="font-sans-medium text-[20px] leading-6 text-ink">
            {w.title ?? w.domain}
          </Text>
          <Text className="text-[13px] text-muted">
            {w.domain} ·{' '}
            {w.status === 'active' ? 'watching' : w.status === 'paused' ? 'paused' : 'stopped'}
          </Text>
        </View>
      </View>

      <View className="gap-3">
        <Row label="Watching for">
          <Text className="text-[14px] leading-5 text-ink">
            {WATCH_KIND[w.kind]}
            {w.kind === 'price_below' && w.targetMinor !== null && w.currency
              ? ` ${money(w.targetMinor, w.currency)}`
              : ''}
          </Text>
        </Row>
        <Row label="You said">
          <Text className="text-[14px] leading-5 text-ink">{w.want}</Text>
        </Row>
        <Row label="Checks">
          <Text className="text-[14px] text-ink">
            Every {every}
            {w.lastCheckedAt ? ` · last ${timeAgo(w.lastCheckedAt)}` : ' · not yet'}
          </Text>
        </Row>
        {v ? (
          <Row label="Now">
            <Text className="text-[14px] leading-5 text-ink">
              {v.price ? `${money(v.price.minor, v.price.currency)} · ` : ''}
              {v.inStock === true ? 'in stock · ' : v.inStock === false ? 'out of stock · ' : ''}
              {v.summary ?? ''}
            </Text>
          </Row>
        ) : null}
        {w.lastError ? (
          <Row label="Last try">
            <Text className="text-[14px] leading-5 text-danger">{w.lastError}</Text>
          </Row>
        ) : null}
        <Row label="Page">
          <Pressable onPress={() => void openURL(w.url)} className="flex-row items-center gap-1.5">
            <ExternalLink size={13} color="#097BFF" />
            <Text className="text-[14px] text-primary" numberOfLines={1}>
              Open the page
            </Text>
          </Pressable>
        </Row>
      </View>

      <View className="flex-row flex-wrap gap-2">
        <Btn label="Check now" primary onPress={() => act.mutate({ id: w.id, action: 'check' })} />
        {w.status === 'active' ? (
          <Btn label="Pause" onPress={() => act.mutate({ id: w.id, action: 'pause' })} />
        ) : w.status === 'paused' ? (
          <Btn label="Resume" onPress={() => act.mutate({ id: w.id, action: 'resume' })} />
        ) : null}
        {w.status !== 'done' ? (
          <Btn label="Stop watching" onPress={() => act.mutate({ id: w.id, action: 'stop' })} />
        ) : null}
      </View>

      <View className="gap-2">
        <Text className="font-sans-medium text-[13px] text-muted">
          Hits{hits.length ? ` (${hits.length})` : ''}
        </Text>
        {hits.length ? (
          <View className="gap-2 rounded-tile bg-surface p-4">
            {hits.map((h) => (
              <View key={h.id} className="flex-row items-start gap-3">
                <View className="mt-1.5 h-2 w-2 rounded-full bg-orange" />
                <View className="flex-1">
                  <Text className="text-[14px] leading-5 text-ink">{h.summary}</Text>
                  <Text className="text-[12px] text-muted">{timeAgo(h.at)}</Text>
                </View>
              </View>
            ))}
          </View>
        ) : (
          <Text className="text-[14px] text-muted">
            Nothing yet. You'll get a push when it happens.
          </Text>
        )}
      </View>
    </View>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="flex-row items-start gap-3">
      <Text className="w-[96px] pt-0.5 text-[13px] text-muted">{label}</Text>
      <View className="flex-1">{children}</View>
    </View>
  );
}

function Btn({
  label,
  onPress,
  primary,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      className={cn(
        'rounded-xl px-4 py-2.5 active:opacity-80',
        primary ? 'bg-primary' : 'bg-tab-card',
      )}
    >
      <Text
        className={cn('font-sans-medium text-[14px]', primary ? 'text-primary-ink' : 'text-ink')}
      >
        {label}
      </Text>
    </Pressable>
  );
}
