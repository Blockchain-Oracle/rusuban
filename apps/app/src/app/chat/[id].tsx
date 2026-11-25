import { useChat } from '@ai-sdk/react';
import { useQuery } from '@tanstack/react-query';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowUp, ArrowUpRight, ChevronLeft, Phone, Square } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApprovalCard } from '@/components/approval-card';
import { DottedCanvas } from '@/components/canvas';
import { ItemChip } from '@/components/item-chip';
import { Text } from '@/components/ui/text';
import { ApiError, api } from '@/lib/api';
import { useApproval } from '@/lib/approvals';
import { CALL_STATUS, callIsLive, useCall } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { startPrompt, useItem } from '@/lib/items';
import { streamingFetch } from '@/lib/net';
import { RequirePaired, useAgent } from '@/lib/session';

interface Row {
  id: string;
  role: 'user' | 'assistant';
  parts: UIMessage['parts'];
  metadata?: Record<string, unknown> | null;
}

const toUi = (rows: Row[]): UIMessage[] =>
  rows.map((m) => ({
    id: m.id,
    role: m.role,
    parts: m.parts,
    ...(m.metadata ? { metadata: m.metadata } : {}),
  }));

/** Fixed openers a screen can ask for by key (the URL never carries free text). */
const STARTERS = { off: "Something's off in today's brief: " } as const;

const READ_LABEL: Record<string, string> = {
  gmail_search: 'Searched Gmail',
  gmail_read_thread: 'Read an email thread',
  find_contact: 'Looked up a contact',
  calendar_events: 'Checked your calendar',
  drive_search: 'Searched Drive',
  money_cases: 'Checked money owed to you',
  web_search: 'Searched the web',
  web_read: 'Read a page',
  create_watcher: 'Set up a watcher',
  code_repos: 'Checked your code repos',
  start_code_task: 'Started a code task',
  build_mini_app: 'Started building a mini-app',
  memory_search: 'Checked what it remembers',
  remember: 'Remembered that',
};

/** One conversation (surfaces §3). History lives on the agent; the stream resumes on reopen. */
export default function ChatThreadScreen() {
  return (
    <RequirePaired>
      <ChatThread />
    </RequirePaired>
  );
}

/** Server-side history for one conversation (404 = not created yet). */
function useHistory(id: string) {
  const agent = useAgent();
  return useQuery({
    queryKey: ['messages', id],
    queryFn: async () => {
      try {
        return await api<{ items: Row[] }>(agent, `/api/conversations/${id}/messages`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return { items: [] as Row[] };
        throw err;
      }
    },
  });
}

function ChatThread() {
  // Opened from a needs-you item: only its id travels in the URL, never the sender or subject.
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
  if (!history.data) return <DottedCanvas />;
  return <Thread id={id} initial={toUi(history.data.items)} prompt={prompt} itemId={item} />;
}

function Thread({
  id,
  initial,
  prompt,
  itemId,
}: {
  id: string;
  initial: UIMessage[];
  prompt?: string;
  itemId?: string;
}) {
  const agent = useAgent();
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: `${agent.url}/api/chat`,
        headers: { authorization: `Bearer ${agent.token}` },
        fetch: streamingFetch,
      }),
    [agent],
  );
  const chat = useChat({ id, transport, messages: initial, resume: true });
  const history = useHistory(id);
  const busy = chat.status === 'submitted' || chat.status === 'streaming';
  // Lines the agent adds outside a run (an outcome: "Done: Send an email.") arrive by refetch.
  useEffect(() => {
    if (!busy && history.data && history.data.items.length > chat.messages.length) {
      chat.setMessages(toUi(history.data.items));
    }
  }, [history.data, busy, chat]);
  // "Reply / Start" on a needs-you item opens here with the request written out, ready to send.
  const [text, setText] = useState(prompt ?? '');
  const seeded = useRef(Boolean(prompt));
  useEffect(() => {
    if (prompt && !seeded.current) {
      seeded.current = true;
      setText(prompt);
    }
  }, [prompt]);
  const scroll = useRef<{ scrollToEnd: (o?: { animated?: boolean }) => void } | null>(null);
  // The item this chat was opened from rides on the first message by id only.
  const [attached, setAttached] = useState(itemId);

  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    void chat.sendMessage({ text: t, ...(attached ? { metadata: { itemId: attached } } : {}) });
    setAttached(undefined);
  };

  return (
    <DottedCanvas>
      <SafeAreaView
        edges={Platform.OS === 'web' ? ['top', 'bottom'] : ['bottom']}
        className="flex-1"
      >
        {Platform.OS === 'web' ? (
          <Pressable
            onPress={() => router.back()}
            className="flex-row items-center gap-1 px-5 pt-4"
          >
            <ChevronLeft size={18} color="#A3A3A3" />
            <Text className="text-[14px] text-muted">Chats</Text>
          </Pressable>
        ) : null}
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={90}
          className="flex-1"
        >
          <ScrollView
            ref={scroll as never}
            onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
            contentContainerClassName="mx-auto w-full max-w-[820px] gap-4 px-5 py-6"
          >
            {chat.messages.length === 0 ? (
              <Text className="py-10 text-center text-[15px] text-muted">
                Ask anything. It reads your Gmail and Calendar, and asks before it sends or changes
                anything.
              </Text>
            ) : null}
            {chat.messages.map((m) => (
              <Message key={m.id} message={m} />
            ))}
            {busy ? <Text className="text-[14px] text-muted">Working…</Text> : null}
            {chat.error ? (
              <Text className="text-[14px] text-danger">That didn't go through. Try again.</Text>
            ) : null}
          </ScrollView>
          <View className="mx-auto w-full max-w-[820px] gap-2 px-5 pb-4">
            {attached ? (
              <ItemChip itemId={attached} onRemove={() => setAttached(undefined)} />
            ) : null}
            <View className="flex-row items-end gap-2 rounded-card border border-line bg-surface p-2 pl-4">
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="Ask your agent…"
                placeholderTextColor="#A3A3A3"
                multiline
                submitBehavior="submit"
                onSubmitEditing={send}
                // Web: Enter sends, Shift+Enter adds a line (RN Web ignores submitBehavior on multiline).
                onKeyPress={(e) => {
                  const ev = e.nativeEvent as unknown as { key: string; shiftKey?: boolean };
                  if (Platform.OS === 'web' && ev.key === 'Enter' && !ev.shiftKey) {
                    (e as unknown as { preventDefault: () => void }).preventDefault();
                    send();
                  }
                }}
                className="max-h-36 flex-1 py-2 font-sans text-[16px] text-ink"
              />
              <Pressable
                onPress={busy ? () => void chat.stop() : send}
                className={cn(
                  'h-10 w-10 items-center justify-center rounded-xl',
                  text.trim() || busy ? 'bg-primary' : 'bg-tab-card',
                )}
              >
                {busy ? (
                  <Square size={16} color="#FFFFFF" />
                ) : (
                  <ArrowUp size={18} color={text.trim() ? '#FFFFFF' : '#A3A3A3'} />
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </DottedCanvas>
  );
}

function Message({ message: m }: { message: UIMessage }) {
  const meta = (m.metadata ?? {}) as { kind?: string };
  if (meta.kind === 'event') {
    const data = (m.parts[0] as { data?: { title?: string; status?: string } } | undefined)?.data;
    return (
      <View className="self-center rounded-full bg-tab-card px-3 py-1">
        <Text className="text-[12px] text-muted">
          {data?.title ?? 'Update'} · {data?.status?.replace('_', ' ')}
        </Text>
      </View>
    );
  }
  if (m.role === 'user') {
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
    // The item a message is about: on the server it is a data part, locally the send metadata.
    const itemPart = m.parts.find((p) => p.type === 'data-item') as
      | { data?: { itemId?: string } }
      | undefined;
    const about = itemPart?.data?.itemId ?? (m.metadata as { itemId?: string } | undefined)?.itemId;
    return (
      <View className="max-w-[85%] gap-2 self-end rounded-card rounded-br-md bg-primary px-4 py-3">
        {about ? <ItemChip itemId={about} tone="onPrimary" /> : null}
        <Text selectable className="text-[15px] leading-6 text-primary-ink">
          {text}
        </Text>
      </View>
    );
  }
  return (
    <View className="max-w-[92%] gap-2 self-start">
      {m.parts.map((p, i) => {
        const key = `${m.id}-${i}`;
        if (p.type === 'text') {
          return p.text.trim() ? (
            <Text key={key} selectable className="text-[15px] leading-6 text-ink">
              {p.text}
            </Text>
          ) : null;
        }
        if (p.type.startsWith('tool-')) {
          const name = p.type.slice(5);
          const part = p as { state?: string; output?: { approvalId?: string; callId?: string } };
          if (name.startsWith('propose_') && part.output?.approvalId) {
            return (
              <View key={key} className="gap-2">
                <InlineApproval id={part.output.approvalId} />
                {part.output.callId ? <CallChip id={part.output.callId} /> : null}
              </View>
            );
          }
          const link = (part.output as { link?: unknown } | undefined)?.link;
          return (
            <View key={key} className="gap-1.5">
              <Text className="text-[13px] text-muted">
                {READ_LABEL[name] ?? 'Working'}
                {part.state === 'output-available' ? '' : '…'}
              </Text>
              {typeof link === 'string' && LINK.test(link) ? (
                <LinkChip link={link} name={name} />
              ) : null}
            </View>
          );
        }
        return null;
      })}
    </View>
  );
}

/** Only the app's own screens: a tool output is never allowed to send the owner elsewhere. */
const LINK = /^\/(code|mini-app|watcher)\/[\w-]{1,80}$/;
const LINK_LABEL: Record<string, string> = {
  start_code_task: 'Open the code task',
  build_mini_app: 'Open the mini-app',
  create_watcher: 'Open the watcher',
};

function LinkChip({ link, name }: { link: string; name: string }) {
  return (
    <Pressable
      onPress={() => router.push(link as never)}
      className="flex-row items-center gap-2 self-start rounded-full bg-tab-card px-3 py-1.5 active:opacity-80"
    >
      <ArrowUpRight size={13} color="#097BFF" />
      <Text className="text-[13px] text-ink">{LINK_LABEL[name] ?? 'Open'}</Text>
    </Pressable>
  );
}

/** The live call under its card (C7): status and elapsed time, tap for the transcript. */
function CallChip({ id }: { id: string }) {
  const q = useCall(id);
  const c = q.data?.call;
  const [now, setNow] = useState(Date.now());
  const live = c ? callIsLive(c) : false;
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  if (!c || c.status === 'awaiting_ok') return null;
  const s = c.startedAt ? Math.max(0, Math.round((now - c.startedAt) / 1000)) : 0;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/call/[id]', params: { id } })}
      className={cn(
        'flex-row items-center gap-2 self-start rounded-full px-3 py-1.5 active:opacity-80',
        live ? 'bg-primary' : 'bg-tab-card',
      )}
    >
      <Phone size={13} color={live ? '#FFFFFF' : '#097BFF'} />
      <Text className={cn('text-[13px]', live ? 'text-primary-ink' : 'text-ink')}>
        {CALL_STATUS[c.status]}
        {live && c.startedAt ? ` · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : ''}
        {!live && c.summary ? ` · ${c.summary.slice(0, 60)}` : ''}
      </Text>
    </Pressable>
  );
}

function InlineApproval({ id }: { id: string }) {
  const q = useApproval(id);
  if (!q.data) return <View className="h-24 rounded-card border border-line bg-surface" />;
  return <ApprovalCard approval={q.data} compact />;
}
