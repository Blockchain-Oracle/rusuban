import { useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { type Href, router } from 'expo-router';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  ChevronRight,
  Eye,
  EyeOff,
  Search,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AgentPill } from '@/components/agent-pill';
import { DottedCanvas } from '@/components/canvas';
import { ItemRow } from '@/components/item-row';
import { MeetingPrep } from '@/components/meeting-prep';
import { MoneyCard } from '@/components/money-card';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { usePendingApprovals, verbOf } from '@/lib/approvals';
import { cn } from '@/lib/cn';
import { greeting, timeAgo } from '@/lib/format';
import { type CardKey, HOME_CARDS, homeRows, useHomeLayout } from '@/lib/home-layout';
import { groupItems, useBrief, useNeedsYou, useNextEvents } from '@/lib/items';
import { useAgent } from '@/lib/session';
import { type ActivityRow, activityHref } from '@/lib/you';

const startOfDay = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime();
const timeOf = (iso: string) =>
  iso.length <= 10
    ? 'All day'
    : new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Home (surfaces §2): what needs you, what's waiting for your OK, today, and what the agent did. */
export default function Home() {
  const agent = useAgent();
  const pending = usePendingApprovals();
  const needs = useNeedsYou();
  const brief = useBrief();
  const events = useNextEvents();
  const activity = useQuery({
    queryKey: ['home', 'activity'],
    queryFn: () => api<{ items: ActivityRow[] }>(agent, '/api/activity?limit=60'),
  });

  const acts = activity.data?.items ?? [];
  const todays = acts.filter((r) => r.at >= startOfDay());
  const stats = [
    { label: 'Check-ins', value: todays.filter((r) => r.kind === 'tick').length, color: '#1EC7FA' },
    {
      label: 'Actions done',
      value: todays.filter((r) => r.kind === 'action' && r.outcome === 'done').length,
      color: '#FC9C06',
    },
    {
      label: 'Decisions',
      value: todays.filter((r) => r.kind === 'approval_decided').length,
      color: '#097BFF',
    },
  ];
  const waiting = pending.data?.items ?? [];
  const next = waiting[0];
  const items = needs.data?.items ?? [];
  const groups = groupItems(items);
  const couldnt = brief.data?.live.couldntCheck ?? [];
  const upcoming = (events.data?.items ?? []).slice(0, 3);
  const recent = acts.filter((r) => r.kind !== 'tick').slice(0, 5);
  const home = useHomeLayout();
  const [customizing, setCustomizing] = useState(false);

  const cards: Record<CardKey, ReactNode> = {
    money: <MoneyCard />,
    needs: (
      <View className="gap-1 rounded-card border border-line bg-surface p-2">
        <Text className="px-3 pb-1 pt-3 font-sans-medium text-[15px] text-ink">Needs you</Text>
        {couldnt.map((c) => (
          <View
            key={c.source}
            className="mx-3 flex-row items-center gap-2 rounded-tile bg-orange/10 px-3 py-2"
          >
            <AlertTriangle size={14} color="#FC9C06" />
            <Text className="flex-1 text-[13px] text-ink">
              Couldn't check {c.source}: {c.reason}.
            </Text>
          </View>
        ))}
        {groups.map((g) => (
          <ItemRow key={g[0]?.id} group={g} />
        ))}
        {needs.data && !items.length ? (
          <Text className="px-3 py-4 text-[14px] text-muted">
            Nothing needs you right now. Rusuban checks Gmail, Calendar and Drive for you.
          </Text>
        ) : null}
      </View>
    ),
    did: (
      <View className="flex-1 gap-5 rounded-card bg-night p-5">
        <Text className="font-sans-medium text-[15px] text-white">What your agent did today</Text>
        <View className="flex-row justify-between">
          {stats.map((s) => (
            <View key={s.label} className="flex-1 gap-1">
              <Text className="font-sans-medium text-[30px] text-white">{s.value}</Text>
              <View className="flex-row items-center gap-1.5">
                <View className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                <Text className="text-[13px] text-white/60">{s.label}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>
    ),
    calendar: (
      <View className="flex-1 gap-3 rounded-card border border-line bg-surface p-5">
        <View className="flex-row items-center gap-2">
          <CalendarDays size={16} color="#097BFF" />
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
    ),
    activity: (
      <View className="gap-1 rounded-card border border-line bg-surface p-2">
        <Text className="px-3 pb-1 pt-3 font-sans-medium text-[15px] text-ink">
          Recent activity
        </Text>
        {recent.map((r) => {
          const href = activityHref(r);
          return (
            <Pressable
              key={r.id}
              disabled={!href}
              onPress={() => href && router.push(href as Href)}
              accessibilityRole={href ? 'link' : undefined}
              className={cn(
                'flex-row items-center gap-3 rounded-tile px-3 py-3',
                href && 'active:bg-tab-card web:hover:bg-tab-card',
              )}
            >
              <View
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor:
                    r.outcome === 'done'
                      ? '#2BB673'
                      : r.outcome === 'not_run'
                        ? '#FF4A2A'
                        : '#A3A3A3',
                }}
              />
              <Text className="flex-1 text-[15px] text-ink" numberOfLines={1}>
                {r.title}
              </Text>
              <Text className="text-[13px] text-muted">{timeAgo(r.at)}</Text>
              {href ? <ChevronRight size={15} color="#A3A3A3" /> : null}
            </Pressable>
          );
        })}
      </View>
    ),
  };

  return (
    <DottedCanvas>
      <SafeAreaView edges={['top']} className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[1100px] gap-5 px-5 pb-10 pt-6">
          <View className="gap-3">
            <View className="flex-row items-center justify-between">
              {/* On web the top bar already carries the agent pill. */}
              {Platform.OS !== 'web' ? (
                <AgentPill state={activity.isError ? 'offline' : 'awake'} />
              ) : (
                <View />
              )}
              <View className="flex-row items-center gap-2">
                {/* On the web search is ⌘K and the top bar; phones get it here. */}
                {Platform.OS !== 'web' ? (
                  <Pressable
                    onPress={() => router.push('/search')}
                    accessibilityRole="button"
                    accessibilityLabel="Search"
                    className="h-[30px] w-[30px] items-center justify-center rounded-full border border-line bg-surface active:opacity-70"
                  >
                    <Search size={14} color="#A3A3A3" />
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => setCustomizing((v) => !v)}
                  accessibilityRole="button"
                  className="flex-row items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 active:opacity-70"
                >
                  <SlidersHorizontal size={13} color="#A3A3A3" />
                  <Text className="text-[13px] text-muted">
                    {customizing ? 'Done' : 'Customize'}
                  </Text>
                </Pressable>
              </View>
            </View>
            <Text className="font-sans-medium text-[32px] leading-10 text-muted">
              {greeting()},{'\n'}
              <Text className="font-sans-medium text-[32px] leading-10 text-ink">
                {groups.length
                  ? `${groups.length} thing${groups.length === 1 ? '' : 's'} need you`
                  : 'nothing needs you'}
              </Text>
            </Text>
            {brief.data ? (
              <Text className="text-[13px] text-muted">
                Brief every day at {brief.data.time} · {brief.data.timezone.replace('_', ' ')}
              </Text>
            ) : null}
          </View>

          {next ? (
            <Pressable
              onPress={() => router.push('/approvals')}
              className="flex-row items-center gap-4 rounded-card bg-primary p-5 active:opacity-90"
            >
              <Text className="font-sans-medium text-[34px] text-primary-ink">
                {waiting.length}
              </Text>
              <View className="flex-1">
                <Text className="font-sans-medium text-[15px] text-primary-ink">
                  Waiting for your OK
                </Text>
                <Text className="text-[14px] text-primary-ink/80" numberOfLines={1}>
                  {verbOf(next)} · {next.preview.fields[0]?.value}
                </Text>
              </View>
              <ArrowRight size={20} color="#FFFFFF" />
            </Pressable>
          ) : null}

          {customizing ? <CustomizePanel home={home} /> : null}

          {homeRows(home.layout).map((row) =>
            row.length === 2 ? (
              <View key={row.join('+')} className="flex-col gap-5 md:flex-row">
                {row.map((k) => (
                  <View key={k} className="flex-1">
                    {cards[k]}
                  </View>
                ))}
              </View>
            ) : (
              <View key={row[0]}>{cards[row[0] as CardKey]}</View>
            ),
          )}

          <Pressable
            onPress={() => router.push(`/chat/${randomUUID()}`)}
            className="flex-row items-center gap-3 rounded-card border border-line bg-surface px-5 py-4 active:opacity-80"
          >
            <Sparkles size={18} color="#097BFF" />
            <Text className="flex-1 text-[16px] text-muted">Ask your agent…</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </DottedCanvas>
  );
}

/** Show, hide and reorder Home's cards; kept on this device. */
function CustomizePanel({ home }: { home: ReturnType<typeof useHomeLayout> }) {
  const { layout } = home;
  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <View className="flex-row items-center justify-between px-3 pb-1 pt-3">
        <Text className="font-sans-medium text-[15px] text-ink">Home cards</Text>
        <Pressable onPress={home.reset} hitSlop={8}>
          <Text className="text-[13px] text-primary">Reset</Text>
        </Pressable>
      </View>
      {layout.order.map((k, n) => {
        const hidden = layout.hidden.includes(k);
        return (
          <View key={k} className="flex-row items-center gap-3 px-3 py-2.5">
            <Pressable
              onPress={() => home.toggle(k)}
              accessibilityLabel={
                hidden ? `Show ${HOME_CARDS[k].label}` : `Hide ${HOME_CARDS[k].label}`
              }
              className="h-8 w-8 items-center justify-center rounded-lg bg-tab-card"
            >
              {hidden ? <EyeOff size={15} color="#A3A3A3" /> : <Eye size={15} color="#097BFF" />}
            </Pressable>
            <Text
              className={hidden ? 'flex-1 text-[15px] text-muted' : 'flex-1 text-[15px] text-ink'}
            >
              {HOME_CARDS[k].label}
            </Text>
            <Pressable
              onPress={() => home.move(k, -1)}
              disabled={n === 0}
              accessibilityLabel={`Move ${HOME_CARDS[k].label} up`}
              className={`h-8 w-8 items-center justify-center rounded-lg bg-tab-card ${n === 0 ? 'opacity-30' : ''}`}
            >
              <ArrowUp size={15} color="#A3A3A3" />
            </Pressable>
            <Pressable
              onPress={() => home.move(k, 1)}
              disabled={n === layout.order.length - 1}
              accessibilityLabel={`Move ${HOME_CARDS[k].label} down`}
              className={`h-8 w-8 items-center justify-center rounded-lg bg-tab-card ${n === layout.order.length - 1 ? 'opacity-30' : ''}`}
            >
              <ArrowDown size={15} color="#A3A3A3" />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}
