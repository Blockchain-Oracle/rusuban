import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AgentPill } from '@/components/agent-pill';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { useScreenFocused } from '@/lib/focus';
import { timeAgo } from '@/lib/format';

interface PublicState {
  agent: { name: string; state: string; version: string; awakeSince: number };
  stats: { activity24h: number; pairedDevices: number };
  recent: { kind: string; at: number; title: string; outcome?: string }[];
  pollMs: number;
}

const LIVE_URL = Constants.expoConfig?.extra?.liveAgentUrl as string;
const POLL_MS = 20_000;

/**
 * Viewer mode (C17, surfaces §7): Abu's real agent, read-only and redacted by the agent's
 * allowlist. Polled every 20 s only while visible, never a held-open stream.
 */
export default function Viewer() {
  const focused = useScreenFocused();
  const q = useQuery({
    queryKey: ['public', LIVE_URL],
    queryFn: () => api<PublicState>({ url: LIVE_URL, token: null }, '/public/state'),
    refetchInterval: focused ? POLL_MS : false,
    enabled: focused,
  });
  const s = q.data;
  return (
    <DottedCanvas>
      <SafeAreaView className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[720px] gap-6 px-5 py-8">
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center gap-3">
              <Mark size={40} />
              <Text className="font-sans-medium text-[17px] text-ink">Rusuban · live</Text>
            </View>
            <AgentPill
              state={q.isError ? 'offline' : s ? 'awake' : 'waking'}
              detail={s?.agent.version}
            />
          </View>
          <Text className="font-sans-medium text-[32px] leading-10 text-muted">
            Watching{' '}
            <Text className="font-sans-medium text-[32px] leading-10 text-ink">Abu's agent</Text>
          </Text>
          <Text className="text-[15px] leading-6 text-muted">
            What his agent is doing right now, with names and messages hidden. Anything it wants to
            send waits for Abu's OK.
          </Text>
          <View className="flex-row gap-3">
            <Stat label="Things done today" value={s ? String(s.stats.activity24h) : '–'} />
            <Stat label="Paired devices" value={s ? String(s.stats.pairedDevices) : '–'} dark />
          </View>
          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            <Text className="px-3 pb-1 pt-3 font-sans-medium text-[15px] text-ink">
              Live activity
            </Text>
            {(s?.recent ?? []).map((r) => (
              <View
                key={`${r.kind}-${r.at}`}
                className="flex-row items-center gap-3 rounded-tile px-3 py-3"
              >
                <View className="h-2 w-2 rounded-full bg-cyan" />
                <Text className="flex-1 text-[15px] text-ink">{r.title}</Text>
                <Text className="text-[13px] text-muted">{timeAgo(r.at)}</Text>
              </View>
            ))}
            {s && s.recent.length === 0 ? (
              <Text className="px-3 py-4 text-[14px] text-muted">Quiet right now.</Text>
            ) : null}
            {q.isError ? (
              <Text className="px-3 py-4 text-[14px] text-danger">
                The agent is unreachable. Try again soon.
              </Text>
            ) : null}
          </View>
          <Button variant="outline" size="lg" onPress={() => router.push('/connect')}>
            <Text>Connect my own agent</Text>
          </Button>
        </ScrollView>
      </SafeAreaView>
    </DottedCanvas>
  );
}

function Stat({ label, value, dark }: { label: string; value: string; dark?: boolean }) {
  return (
    <View
      className={
        dark
          ? 'flex-1 gap-2 rounded-card bg-night p-5'
          : 'flex-1 gap-2 rounded-card border border-line bg-surface p-5'
      }
    >
      <Text
        className={
          dark ? 'font-sans-medium text-[34px] text-white' : 'font-sans-medium text-[34px] text-ink'
        }
      >
        {value}
      </Text>
      <Text className={dark ? 'text-[13px] text-white/60' : 'text-[13px] text-muted'}>{label}</Text>
    </View>
  );
}
