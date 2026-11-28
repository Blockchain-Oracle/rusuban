import { useQuery } from '@tanstack/react-query';
import { type Href, router } from 'expo-router';
import {
  Briefcase,
  Code2,
  Eye,
  Globe,
  LayoutGrid,
  Phone,
  Plus,
  Receipt,
  Repeat,
  Search,
} from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Text } from '@/components/ui/text';
import { untilText } from '@/components/you-ui';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { askAgent } from '@/lib/compose';
import { useAgent } from '@/lib/session';

type Status = 'needs_input' | 'ready' | 'working' | 'idle' | 'done' | 'failed' | 'stopped';
interface Task {
  id: string;
  kind: 'code' | 'errand' | 'watcher' | 'call' | 'page' | 'case' | 'research';
  title: string;
  status: Status;
  at: number;
  href: string;
}
interface Scheduled {
  key: string;
  title: string;
  at: number;
  href: string;
}

const ICON = {
  code: Code2,
  errand: Globe,
  watcher: Eye,
  call: Phone,
  page: LayoutGrid,
  case: Receipt,
  research: Search,
} as const;

const STATUS: Record<Status, { word: string; dot: string }> = {
  needs_input: { word: 'Needs your input', dot: 'bg-orange' },
  ready: { word: 'Ready for review', dot: 'bg-primary' },
  working: { word: 'Working', dot: 'bg-cyan' },
  idle: { word: 'Idle', dot: 'bg-muted' },
  stopped: { word: 'Stopped', dot: 'bg-muted' },
  done: { word: 'Done', dot: 'bg-success' },
  failed: { word: 'Didn’t work', dot: 'bg-danger' },
};

type Tab = 'today' | 'all' | 'scheduled';

const dayOf = (at: number) => {
  const d = new Date(at);
  const today = new Date();
  const yest = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
};

/**
 * Tasks: what the agent is working on for you, with one status each (needs your input, ready for
 * review, working…), grouped by day; and what's scheduled next. Each row opens its page.
 */
export function TasksPanel() {
  const agent = useAgent();
  const q = useQuery({
    queryKey: ['tasks'],
    queryFn: () => api<{ items: Task[]; scheduled: Scheduled[] }>(agent, '/api/tasks'),
    refetchInterval: 60_000,
  });
  const [tab, setTab] = useState<Tab>('today');
  const [draft, setDraft] = useState('');
  const items = q.data?.items ?? [];
  const today = new Date().toDateString();
  const shown =
    tab === 'today'
      ? items.filter(
          (t) =>
            new Date(t.at).toDateString() === today ||
            t.status === 'needs_input' ||
            t.status === 'ready' ||
            t.status === 'working',
        )
      : items.slice(0, 40);
  let lastDay = '';

  return (
    <View className="gap-1 rounded-card border border-line bg-surface p-2">
      <View className="flex-row items-center justify-between px-3 pb-1 pt-3">
        <Text className="font-sans-medium text-[15px] text-ink">Tasks</Text>
        <Pressable onPress={() => router.push('/jobs')} hitSlop={8}>
          <Text className="text-[13px] text-primary">Work</Text>
        </Pressable>
      </View>
      <View className="mx-3 mb-1 flex-row gap-1 rounded-full bg-tab-card p-0.5">
        {(['today', 'all', 'scheduled'] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => setTab(t)}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t }}
            className={cn('flex-1 items-center rounded-full py-1', tab === t && 'bg-surface')}
          >
            <Text
              className={cn(
                'text-[12.5px]',
                tab === t ? 'font-sans-medium text-ink' : 'text-muted',
              )}
            >
              {t === 'today' ? 'Today' : t === 'all' ? 'All' : 'Scheduled'}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === 'scheduled'
        ? (q.data?.scheduled ?? []).slice(0, 8).map((s) => (
            <Pressable
              key={s.key}
              onPress={() => router.push(s.href as Href)}
              className="flex-row items-center gap-2.5 rounded-tile px-3 py-2 active:bg-tab-card web:hover:bg-tab-card"
            >
              <Repeat size={14} color="#A3A3A3" />
              <Text className="flex-1 text-[13.5px] text-ink" numberOfLines={1}>
                {s.title}
              </Text>
              <Text className="text-[12px] text-muted">{untilText(s.at)}</Text>
            </Pressable>
          ))
        : shown.map((t) => {
            const day = dayOf(t.at);
            const head = tab === 'all' && day !== lastDay;
            lastDay = day;
            const Icon = ICON[t.kind] ?? Briefcase;
            const st = STATUS[t.status];
            return (
              <View key={`${t.kind}-${t.id}`}>
                {head ? (
                  <Text className="px-3 pb-0.5 pt-2 text-[11px] uppercase tracking-[1px] text-muted">
                    {day}
                  </Text>
                ) : null}
                <Pressable
                  onPress={() => router.push(t.href as Href)}
                  accessibilityRole="link"
                  accessibilityLabel={`${t.title}: ${st.word}`}
                  className="flex-row items-start gap-2.5 rounded-tile px-3 py-2 active:bg-tab-card web:hover:bg-tab-card"
                >
                  <View className="pt-0.5">
                    <Icon size={14} color="#A3A3A3" />
                  </View>
                  <View className="flex-1 gap-0.5">
                    <Text className="text-[13.5px] leading-[18px] text-ink" numberOfLines={2}>
                      {t.title}
                    </Text>
                    <View className="flex-row items-center gap-1.5">
                      <View className={cn('h-1.5 w-1.5 rounded-full', st.dot)} />
                      <Text className="text-[12px] text-muted">{st.word}</Text>
                    </View>
                  </View>
                </Pressable>
              </View>
            );
          })}

      {q.data && (tab === 'scheduled' ? !(q.data.scheduled ?? []).length : !shown.length) ? (
        <Text className="px-3 py-3 text-[13.5px] leading-5 text-muted">
          {tab === 'scheduled'
            ? 'Nothing scheduled yet. Ask me to check something every morning, or to watch a price.'
            : tab === 'today'
              ? 'Nothing on today. Ask for something below and it shows up here while I work on it.'
              : 'No tasks yet. Research, errands, watchers, calls and code tasks show up here.'}
        </Text>
      ) : null}
      <View className="mx-1 mb-1 mt-1 flex-row items-center gap-2 rounded-xl border border-line bg-canvas px-3">
        <Plus size={14} color="#A3A3A3" />
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="Add a task…"
          placeholderTextColor="#A3A3A3"
          accessibilityLabel="Add a task for your agent"
          returnKeyType="send"
          onSubmitEditing={() => {
            askAgent(draft);
            setDraft('');
          }}
          className="flex-1 py-2.5 text-[13.5px] text-ink"
        />
      </View>
    </View>
  );
}
