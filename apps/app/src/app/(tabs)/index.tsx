import { type Href, router, useLocalSearchParams } from 'expo-router';
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  MessagesSquare,
  Search,
} from 'lucide-react-native';
import { Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AgentPill } from '@/components/agent-pill';
import { DottedCanvas } from '@/components/canvas';
import { ConditionBanners } from '@/components/conditions';
import { ItemRow } from '@/components/item-row';
import { MeetingPrep } from '@/components/meeting-prep';
import { MoneyCard } from '@/components/money-card';
import { TasksPanel } from '@/components/tasks-panel';
import { starterText, Thread, toUi, useHistory, useStarters } from '@/components/thread/thread';
import { Tour } from '@/components/tour';
import { TrialPill, TryInboxCard } from '@/components/trial';
import { Text } from '@/components/ui/text';
import { usePendingApprovals, verbOf } from '@/lib/approvals';
import { greeting } from '@/lib/format';
import { groupItems, useNeedsYou, useNextEvents } from '@/lib/items';
import { useConnections } from '@/lib/you';

/** The agent's own thread (constant shared with the agent: AGENT_THREAD.id). */
const AGENT_THREAD = 'agent';
/** At this width the thread gets a right rail (needs you, waiting, calendar, money). */
const RAIL_MIN = 1100;

const timeOf = (iso: string) =>
  iso.length <= 10
    ? 'All day'
    : new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Home is the agent's thread: what it noticed, what it prepared on its own, what finished, and
 * where you ask for anything. Needs-you and waiting cards stay pinned on top; on a wide screen
 * a rail keeps the day in view.
 */
export default function Home() {
  const { width } = useWindowDimensions();
  // Work's New menu opens Home with a starter's key; the composer starts with its words.
  // A web notification's Reply opens Home with `item`: the composer starts with it attached.
  const { starter, item, at } = useLocalSearchParams<{
    starter?: string;
    item?: string;
    at?: string;
  }>();
  const history = useHistory(AGENT_THREAD);
  const wide = Platform.OS === 'web' && width >= RAIL_MIN;
  const rows = history.data?.items ?? [];
  const times = Object.fromEntries(rows.map((r) => [r.id, r.createdAt ?? Date.now()]));

  return (
    <DottedCanvas>
      <SafeAreaView edges={['top']} className="flex-1">
        <View className="flex-1 flex-row">
          <View className="flex-1">
            {history.data ? (
              <Thread
                id={AGENT_THREAD}
                initial={toUi(rows)}
                times={times}
                starters
                prompt={starterText(starter)}
                promptKey={at}
                itemId={item}
                width={760}
                aboveTabBar
                header={<HomeHeader />}
                empty={<FirstRun />}
              />
            ) : (
              <ThreadSkeleton />
            )}
          </View>
          {wide ? <Rail /> : null}
        </View>
        {history.data ? <Tour /> : null}
      </SafeAreaView>
    </DottedCanvas>
  );
}

function HomeHeader() {
  const needs = useNeedsYou();
  const pending = usePendingApprovals();
  const groups = groupItems(needs.data?.items ?? []);
  const waiting = pending.data?.items ?? [];
  return (
    <View className="gap-4 pt-6">
      {Platform.OS !== 'web' ? (
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2">
            <AgentPill state={needs.isError ? 'offline' : 'awake'} />
            <TrialPill />
          </View>
          <View className="flex-row items-center gap-2">
            <Pressable
              onPress={() => router.push('/threads')}
              accessibilityRole="button"
              accessibilityLabel="Threads"
              className="h-[30px] w-[30px] items-center justify-center rounded-full border border-line bg-surface active:opacity-70"
            >
              <MessagesSquare size={14} color="#A3A3A3" />
            </Pressable>
            <Pressable
              onPress={() => router.push('/search')}
              accessibilityRole="button"
              accessibilityLabel="Search"
              className="h-[30px] w-[30px] items-center justify-center rounded-full border border-line bg-surface active:opacity-70"
            >
              <Search size={14} color="#A3A3A3" />
            </Pressable>
          </View>
        </View>
      ) : null}
      <Text className="font-sans-medium text-[30px] leading-[38px] text-muted">
        {greeting()},{'\n'}
        <Text className="font-sans-medium text-[30px] leading-[38px] text-ink">
          {groups.length
            ? `${groups.length} thing${groups.length === 1 ? '' : 's'} need${groups.length === 1 ? 's' : ''} you`
            : "here's what I'm on"}
        </Text>
      </Text>
      <ConditionBanners where="home" />
      <TryInboxCard />
      {waiting.length || groups.length ? (
        <View className="flex-row flex-wrap gap-2">
          {waiting.length ? (
            <Pressable
              onPress={() => router.push('/approvals')}
              className="flex-row items-center gap-2 rounded-full bg-primary px-4 py-2 active:opacity-90"
            >
              <Text className="font-sans-semibold text-[14px] text-primary-ink">
                {waiting.length} waiting for your OK
              </Text>
              <ArrowRight size={15} color="#FFFFFF" />
            </Pressable>
          ) : null}
          {groups.length ? (
            <Pressable
              onPress={() => router.push('/inbox' as Href)}
              className="flex-row items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 active:bg-tab-card"
            >
              <View className="h-2 w-2 rounded-full bg-orange" />
              <Text className="font-sans-medium text-[14px] text-ink">
                {groups.length} need{groups.length === 1 ? 's' : ''} you
              </Text>
              <ChevronRight size={15} color="#A3A3A3" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function FirstRun() {
  const starters = useStarters();
  return (
    <View className="gap-2 rounded-[20px] border border-dashed border-line px-5 py-6">
      <Text className="font-sans-medium text-[15px] text-ink">
        I'll post here as things come in.
      </Text>
      <Text className="text-[14px] leading-[21px] text-muted">
        Ask me anything below, or start with one of these:{' '}
        {starters.map((s) => s.label).join(' · ')}.
      </Text>
    </View>
  );
}

function ThreadSkeleton() {
  return (
    <View className="mx-auto w-full max-w-[760px] gap-5 px-5 pt-10">
      <View className="h-16 w-2/3 rounded-[16px] bg-tab-card" />
      {[0, 1, 2].map((n) => (
        <View key={n} className="flex-row gap-3">
          <View className="h-9 w-9 rounded-tile bg-tab-card" />
          <View className="h-20 flex-1 rounded-[20px] bg-tab-card" />
        </View>
      ))}
    </View>
  );
}

/** The day at a glance beside the thread (wide screens only). */
function Rail() {
  const needs = useNeedsYou();
  const pending = usePendingApprovals();
  const events = useNextEvents();
  const groups = groupItems(needs.data?.items ?? []).slice(0, 4);
  const waiting = pending.data?.items ?? [];
  const upcoming = (events.data?.items ?? []).slice(0, 2);
  const gmail = useConnections().data?.items.find((c) => c.id === 'gmail')?.state === 'connected';
  return (
    <ScrollView
      className="w-[360px] flex-none border-l border-line"
      contentContainerClassName="gap-4 p-5 pt-8"
    >
      {waiting.length ? (
        <Pressable
          onPress={() => router.push('/approvals')}
          className="gap-1 rounded-card bg-primary p-4 active:opacity-90"
        >
          <Text className="font-sans-medium text-[13px] text-primary-ink/80">
            Waiting for your OK
          </Text>
          <Text className="font-sans-semibold text-[26px] text-primary-ink">{waiting.length}</Text>
          {waiting[0] ? (
            <Text className="text-[13px] text-primary-ink/90" numberOfLines={1}>
              {verbOf(waiting[0])} · {waiting[0].preview.fields[0]?.value}
            </Text>
          ) : null}
        </Pressable>
      ) : null}
      <View className="gap-1 rounded-card border border-line bg-surface p-2">
        <View className="flex-row items-center justify-between px-3 pb-1 pt-3">
          <Text className="font-sans-medium text-[15px] text-ink">Needs you</Text>
          <Pressable onPress={() => router.push('/inbox' as Href)} hitSlop={8}>
            <Text className="text-[13px] text-primary">Inbox</Text>
          </Pressable>
        </View>
        {groups.map((g) => (
          <ItemRow key={g[0]?.id} group={g} compact />
        ))}
        {needs.data && !groups.length ? (
          <Text className="px-3 py-3 text-[14px] text-muted">Nothing needs you right now.</Text>
        ) : null}
      </View>
      <TasksPanel />
      <View className="gap-3 rounded-card border border-line bg-surface p-4">
        <View className="flex-row items-center gap-2">
          <CalendarDays size={15} color="#097BFF" />
          <Text className="font-sans-medium text-[15px] text-ink">Next on your calendar</Text>
        </View>
        {upcoming.map((e, n) => {
          const d = e.detail as { start?: string };
          return (
            <View key={e.id} className="gap-2">
              <View className="flex-row items-center gap-3">
                <View className="rounded-lg bg-cyan/15 px-2 py-1">
                  <Text className="font-sans-medium text-[12px] text-ink">
                    {timeOf(d.start ?? '')}
                  </Text>
                </View>
                <Text className="flex-1 text-[14px] text-ink" numberOfLines={1}>
                  {e.title}
                </Text>
              </View>
              {n === 0 ? <MeetingPrep event={e} /> : null}
            </View>
          );
        })}
        {events.data && !upcoming.length ? (
          <Text className="text-[14px] text-muted">Nothing in the next day and a half.</Text>
        ) : null}
      </View>
      {/* Money back reads your Gmail: without it the card would offer a scan of nothing. */}
      {gmail ? <MoneyCard /> : null}
    </ScrollView>
  );
}
