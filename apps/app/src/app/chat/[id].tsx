import { router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { Platform, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DottedCanvas } from '@/components/canvas';
import { Thread, toUi, useHistory } from '@/components/thread/thread';
import { Text } from '@/components/ui/text';
import { WebFrame } from '@/components/web-shell';
import { startPrompt, useItem } from '@/lib/items';
import { RequirePaired } from '@/lib/session';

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
  const { id, item, starter } = useLocalSearchParams<{
    id: string;
    item?: string;
    starter?: string;
  }>();
  const source = useItem(item);
  const prompt = source.data
    ? startPrompt(source.data)
    : starter && starter in STARTERS
      ? STARTERS[starter as keyof typeof STARTERS]
      : undefined;
  const history = useHistory(id);
  const rows = history.data?.items ?? [];
  const thread = (
    <SafeAreaView edges={['bottom']} className="flex-1">
      {history.data ? (
        <Thread
          id={id}
          initial={toUi(rows)}
          times={Object.fromEntries(rows.map((r) => [r.id, r.createdAt ?? Date.now()]))}
          prompt={prompt}
          itemId={item}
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
    return <WebFrame back={{ label: 'Threads', href: '/threads' }}>{thread}</WebFrame>;
  return <DottedCanvas>{thread}</DottedCanvas>;
}
