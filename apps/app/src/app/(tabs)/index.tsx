import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowRight, Sparkles } from 'lucide-react-native';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AgentPill } from '@/components/agent-pill';
import { DottedCanvas } from '@/components/canvas';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { usePendingApprovals, verbOf } from '@/lib/approvals';
import { greeting, timeAgo } from '@/lib/format';
import { useAgent } from '@/lib/session';

interface ActivityRow {
  id: number;
  at: number;
  kind: string;
  title: string;
  outcome: string;
}

const startOfDay = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime();

/** Home (surfaces §2): greeting, what needs you, what your agent did, recent activity. */
export default function Home() {
  const agent = useAgent();
  const pending = usePendingApprovals();
  const activity = useQuery({
    queryKey: ['home', 'activity'],
    queryFn: () => api<{ items: ActivityRow[] }>(agent, '/api/activity?limit=60'),
  });
  const items = activity.data?.items ?? [];
  const todayItems = items.filter((r) => r.at >= startOfDay());
  const stats = [
    { label: 'Check-ins', value: todayItems.filter((r) => r.kind === 'tick').length },
    {
      label: 'Actions done',
      value: todayItems.filter((r) => r.kind === 'action' && r.outcome === 'done').length,
    },
    { label: 'Decisions', value: todayItems.filter((r) => r.kind === 'approval_decided').length },
  ];
  const waiting = pending.data?.items ?? [];
  const next = waiting[0];
  const recent = items.filter((r) => r.kind !== 'tick').slice(0, 6);

  return (
    <DottedCanvas>
      <SafeAreaView edges={['top']} className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[1100px] gap-5 px-5 pb-10 pt-6">
          <View className="gap-3">
            <AgentPill state={activity.isError ? 'offline' : 'awake'} />
            <Text className="font-sans-medium text-[32px] leading-10 text-muted">
              {greeting()},{'\n'}
              <Text className="font-sans-medium text-[32px] leading-10 text-ink">
                here's what needs you
              </Text>
            </Text>
          </View>

          <Pressable
            onPress={() => router.push('/approvals')}
            className="gap-3 rounded-card border border-line bg-surface p-5 active:opacity-80"
          >
            <View className="flex-row items-center justify-between">
              <Text className="font-sans-medium text-[15px] text-ink">Needs your OK</Text>
              <ArrowRight size={18} color="#A3A3A3" />
            </View>
            {next ? (
              <>
                <Text className="font-sans-medium text-[40px] text-ink">{waiting.length}</Text>
                <Text className="text-[15px] text-muted" numberOfLines={1}>
                  Next: {verbOf(next)} · {next.preview.fields[0]?.value}
                </Text>
              </>
            ) : (
              <Text className="text-[15px] text-muted">
                Nothing waiting. Your agent asks here before it acts.
              </Text>
            )}
          </Pressable>

          <View className="gap-5 rounded-card bg-night p-5">
            <Text className="font-sans-medium text-[15px] text-white">
              What your agent did today
            </Text>
            <View className="flex-row justify-between">
              {stats.map((s, i) => (
                <View key={s.label} className="flex-1 gap-1">
                  <Text className="font-sans-medium text-[30px] text-white">{s.value}</Text>
                  <View className="flex-row items-center gap-1.5">
                    <View
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: ['#1EC7FA', '#FC9C06', '#097BFF'][i] }}
                    />
                    <Text className="text-[13px] text-white/60">{s.label}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>

          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            <Text className="px-3 pb-1 pt-3 font-sans-medium text-[15px] text-ink">
              Recent activity
            </Text>
            {recent.map((r) => (
              <View key={r.id} className="flex-row items-center gap-3 px-3 py-3">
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
              </View>
            ))}
            {!recent.length ? (
              <Text className="px-3 py-4 text-[14px] text-muted">Nothing yet today.</Text>
            ) : null}
          </View>

          <Pressable
            onPress={() => router.push(`/chat/${crypto.randomUUID()}`)}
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
