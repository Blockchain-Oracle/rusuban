import { useQuery } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DottedCanvas } from '@/components/canvas';
import { DeleteThreadButton, DeleteThreadSheet } from '@/components/delete-thread';
import { Thread, toUi, useHistory } from '@/components/thread/thread';
import { Text } from '@/components/ui/text';
import { WebFrame } from '@/components/web-shell';
import { api } from '@/lib/api';
import { CHAT_STEP, type ChatKey, startPrompt, useItem } from '@/lib/items';
import { RequirePaired, useAgent } from '@/lib/session';

/** Fixed openers a screen can ask for by key (the URL never carries free text). */
const STARTERS = { off: "Something's off in today's brief: " } as const;

/** One conversation. History lives on the agent; the stream resumes on reopen. */
export default function ChatThreadScreen() {
  return (
    <RequirePaired>
      <ChatThread />
    </RequirePaired>
  );
}

function ChatThread() {
  // Opened from an item: only its id travels in the URL, never the sender or subject.
  const { id, item, starter, step } = useLocalSearchParams<{
    id: string;
    item?: string;
    starter?: string;
    /** An item's suggested step (reply, schedule…): a key, never free text. */
    step?: string;
  }>();
  const source = useItem(item);
  const chosen = step && step in CHAT_STEP ? CHAT_STEP[step as ChatKey] : null;
  const prompt = source.data
    ? chosen
      ? chosen.text(source.data)
      : startPrompt(source.data)
    : starter && starter in STARTERS
      ? STARTERS[starter as keyof typeof STARTERS]
      : undefined;
  const history = useHistory(id);
  const rows = history.data?.items ?? [];
  const agent = useAgent();
  // The thread's title for the Delete question (the list is already cached from Threads).
  const title =
    useQuery({
      queryKey: ['conversations'],
      queryFn: () =>
        api<{ items: { id: string; title: string | null }[] }>(agent, '/api/conversations'),
    }).data?.items.find((c) => c.id === id)?.title ?? null;
  const [deleting, setDeleting] = useState(false);
  // A thread with nothing in it yet has nothing to delete.
  const canDelete = id !== 'agent' && rows.length > 0;
  const action = canDelete ? <DeleteThreadButton onPress={() => setDeleting(true)} /> : null;
  const sheet = (
    <DeleteThreadSheet
      thread={deleting ? { id, title } : null}
      onClose={() => setDeleting(false)}
      onDeleted={() => (router.canGoBack() ? router.back() : router.replace('/threads'))}
    />
  );
  const thread = (
    <SafeAreaView edges={['bottom']} className="flex-1">
      {history.data ? (
        <Thread
          id={id}
          initial={toUi(rows)}
          times={Object.fromEntries(rows.map((r) => [r.id, r.createdAt ?? Date.now()]))}
          prompt={prompt}
          itemId={item}
          autoSend={Boolean(chosen?.send && source.data)}
          underHeader={Platform.OS !== 'web'}
          empty={
            <Text className="py-10 text-center text-[15px] text-muted">
              Ask anything. It reads your apps and the web, and asks before it sends or changes
              anything.
            </Text>
          }
        />
      ) : null}
    </SafeAreaView>
  );
  // On the web and in the Mac app the chat keeps the sidebar, with Back to Threads on top.
  if (Platform.OS === 'web')
    return (
      <WebFrame back={{ label: 'Threads', href: '/threads' }} action={action}>
        {thread}
        {sheet}
      </WebFrame>
    );
  return (
    <DottedCanvas>
      <Stack.Screen options={{ headerRight: action ? () => action : undefined }} />
      {thread}
      {sheet}
    </DottedCanvas>
  );
}
