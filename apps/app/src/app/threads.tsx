import { useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { router, Stack } from 'expo-router';
import { Plus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DottedCanvas } from '@/components/canvas';
import { DeleteThreadSheet } from '@/components/delete-thread';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { WebFrame } from '@/components/web-shell';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { RequirePaired, useAgent } from '@/lib/session';
import { justSwiped, swipeStarted } from '@/lib/swipe';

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
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const web = Platform.OS === 'web';
  const newThread = () => router.push(`/chat/${randomUUID()}`);
  const list = (
    // On a phone the system header carries the title and New thread; the list starts below it.
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="mx-auto w-full max-w-[820px] gap-4 px-5 pb-10 pt-6"
    >
      {web ? (
        <View className="flex-row items-center justify-between">
          <Text className="font-sans-medium text-[28px] text-ink">Threads</Text>
          <Button size="sm" onPress={newThread}>
            <Plus size={16} color="#FFFFFF" />
            <Text>New thread</Text>
          </Button>
        </View>
      ) : (
        <Stack.Screen
          options={{
            headerRight: () => (
              <Pressable
                onPress={newThread}
                accessibilityRole="button"
                accessibilityLabel="New thread"
                hitSlop={8}
                className="h-9 w-9 items-center justify-center"
              >
                <Plus size={22} color="#097BFF" />
              </Pressable>
            ),
          }}
        />
      )}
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
            <ThreadRow key={c.id} c={c} onDelete={() => setDeleting(c)} />
          ))}
        {q.data && !q.data.items.some((c) => c.id !== 'agent') ? (
          <Text className="px-3 py-4 text-[14px] text-muted">
            No other threads yet. Start one for a topic you want to keep apart.
          </Text>
        ) : null}
      </View>
      <DeleteThreadSheet thread={deleting} onClose={() => setDeleting(null)} />
    </ScrollView>
  );
  // On the web and in the Mac app the page keeps the sidebar; the phone app has its own header.
  if (Platform.OS === 'web') return <WebFrame back={{ label: 'Home', href: '/' }}>{list}</WebFrame>;
  return (
    <DottedCanvas>
      <SafeAreaView edges={['bottom']} className="flex-1">
        {list}
      </SafeAreaView>
    </DottedCanvas>
  );
}

/**
 * One thread. On a phone, swipe it left for Delete (as in Mail); on the web a trash icon shows
 * while the pointer is over it. Either way Delete asks first.
 */
function ThreadRow({ c, onDelete }: { c: Conversation; onDelete: () => void }) {
  const [hover, setHover] = useState(false);
  const row = (
    <Pressable
      onPress={() => (justSwiped() ? undefined : router.push(`/chat/${c.id}`))}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      className="flex-row items-center gap-3 rounded-tile bg-surface px-3 py-3.5 active:bg-tab-card web:hover:bg-tab-card"
    >
      <Text className="flex-1 text-[15px] text-ink" numberOfLines={1}>
        {c.title ?? 'New thread'}
      </Text>
      {Platform.OS === 'web' && hover ? (
        <Pressable
          onPress={onDelete}
          accessibilityRole="button"
          accessibilityLabel={`Delete ${c.title ?? 'this thread'}`}
          hitSlop={6}
          className="h-7 w-7 items-center justify-center rounded-lg web:hover:bg-danger/10"
        >
          <Trash2 size={15} color="#FF4A2A" />
        </Pressable>
      ) : (
        <Text className="text-[13px] text-muted">{timeAgo(c.updatedAt)}</Text>
      )}
    </Pressable>
  );
  if (Platform.OS === 'web') return row;
  return (
    <ReanimatedSwipeable
      friction={2}
      rightThreshold={48}
      overshootRight={false}
      onSwipeableOpenStartDrag={swipeStarted}
      renderRightActions={() => (
        <Pressable
          onPress={onDelete}
          accessibilityRole="button"
          accessibilityLabel={`Delete ${c.title ?? 'this thread'}`}
          className="my-0.5 w-24 items-center justify-center gap-1 rounded-tile bg-danger"
        >
          <Trash2 size={18} color="#FFFFFF" />
          <Text className="font-sans-medium text-[12px] text-white">Delete</Text>
        </Pressable>
      )}
    >
      {row}
    </ReanimatedSwipeable>
  );
}
