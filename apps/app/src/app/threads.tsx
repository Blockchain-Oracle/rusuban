import { useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DottedCanvas } from '@/components/canvas';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { WebFrame } from '@/components/web-shell';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { RequirePaired, useAgent } from '@/lib/session';

interface Conversation {
  id: string;
  title: string | null;
  updatedAt: number;
}

/** Threads: the agent's own thread first, then every other conversation. */
export default function ThreadsScreen() {
  return (
    <RequirePaired>
      <Threads />
    </RequirePaired>
  );
}

function Threads() {
  const agent = useAgent();
  const q = useQuery({
    queryKey: ['conversations'],
    queryFn: () => api<{ items: Conversation[] }>(agent, '/api/conversations'),
  });
  const list = (
    <ScrollView contentContainerClassName="mx-auto w-full max-w-[820px] gap-4 px-5 pb-10 pt-6">
      <View className="flex-row items-center justify-between">
        <Text className="font-sans-medium text-[28px] text-ink">Threads</Text>
        <Button size="sm" onPress={() => router.push(`/chat/${randomUUID()}`)}>
          <Plus size={16} color="#FFFFFF" />
          <Text>New thread</Text>
        </Button>
      </View>
      <View className="rounded-card border border-line bg-surface p-2">
        <Pressable
          onPress={() => router.push('/')}
          className="flex-row items-center gap-3 rounded-tile px-3 py-3.5 active:bg-tab-card"
        >
          <Text className="flex-1 font-sans-medium text-[15px] text-ink">
            Rusuban · your agent's thread
          </Text>
          <Text className="text-[13px] text-primary">Home</Text>
        </Pressable>
        {(q.data?.items ?? [])
          .filter((c) => c.id !== 'agent')
          .map((c) => (
            <Pressable
              key={c.id}
              onPress={() => router.push(`/chat/${c.id}`)}
              className="flex-row items-center gap-3 rounded-tile px-3 py-3.5 active:bg-tab-card"
            >
              <Text className="flex-1 text-[15px] text-ink" numberOfLines={1}>
                {c.title ?? 'New thread'}
              </Text>
              <Text className="text-[13px] text-muted">{timeAgo(c.updatedAt)}</Text>
            </Pressable>
          ))}
        {q.data && !q.data.items.some((c) => c.id !== 'agent') ? (
          <Text className="px-3 py-4 text-[14px] text-muted">
            No other threads yet. Start one for a topic you want to keep apart.
          </Text>
        ) : null}
      </View>
    </ScrollView>
  );
  // On the web and in the Mac app the page keeps the sidebar; the phone app has its own header.
  if (Platform.OS === 'web') return <WebFrame back={{ label: 'Home', href: '/' }}>{list}</WebFrame>;
  return (
    <DottedCanvas>
      <SafeAreaView edges={['top', 'bottom']} className="flex-1">
        {list}
      </SafeAreaView>
    </DottedCanvas>
  );
}
