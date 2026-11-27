import { useChat } from '@ai-sdk/react';
import { useQuery } from '@tanstack/react-query';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { router } from 'expo-router';
import {
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  Eye,
  GitPullRequest,
  Globe,
  LayoutGrid,
  Mail,
  Phone,
  Search,
  Square,
} from 'lucide-react-native';
import { type ComponentRef, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { ItemChip } from '@/components/item-chip';
import { Markdown } from '@/components/markdown';
import { NoteCard, noteOf } from '@/components/thread/note-card';
import { Text } from '@/components/ui/text';
import { ApiError, api } from '@/lib/api';
import { useApproval } from '@/lib/approvals';
import { CALL_STATUS, callIsLive, useCall } from '@/lib/calls';
import { cn } from '@/lib/cn';
import { streamingFetch } from '@/lib/net';
import { useAgent } from '@/lib/session';

export interface Row {
  id: string;
  role: 'user' | 'assistant';
  parts: UIMessage['parts'];
  metadata?: Record<string, unknown> | null;
  createdAt?: number;
}

export const toUi = (rows: Row[]): UIMessage[] =>
  rows.map((m) => ({
    id: m.id,
    role: m.role,
    parts: m.parts,
    ...(m.metadata ? { metadata: m.metadata } : {}),
  }));

/** Server-side history for one conversation (404 = not created yet). */
export function useHistory(id: string) {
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

/** Ways to start: each fills the composer with the start of a request, never sends it. */
export const STARTERS: { key: string; label: string; text: string; icon: typeof Search }[] = [
  { key: 'research', label: 'Research', text: 'Research ', icon: Search },
  {
    key: 'watch',
    label: 'Watch a price',
    text: 'Watch this page and tell me when the price drops: ',
    icon: Eye,
  },
  { key: 'browse', label: 'Browse & do', text: 'Go to ', icon: Globe },
  { key: 'call', label: 'Call a business', text: 'Call ', icon: Phone },
  { key: 'code', label: 'Fix in my repo', text: 'In my repo, ', icon: GitPullRequest },
  { key: 'page', label: 'Make a live page', text: 'Make me a live page of ', icon: LayoutGrid },
  { key: 'email', label: 'Draft an email', text: 'Draft an email to ', icon: Mail },
];

/** A starter's words by key (a URL carries only the key, never free text). */
export const starterText = (key: string | undefined) => STARTERS.find((s) => s.key === key)?.text;

const READ_LABEL: Record<string, string> = {
  gmail_search: 'Searched Gmail',
  gmail_read_thread: 'Read an email thread',
  find_contact: 'Looked up a contact',
  calendar_events: 'Checked your calendar',
  drive_search: 'Searched Drive',
  money_cases: 'Checked money owed to you',
  inbox_items: 'Looked through what came in',
  web_search: 'Searched the web',
  web_read: 'Read a page',
  create_watcher: 'Set up a watcher',
  schedule_routine: 'Set up a routine',
  code_repos: 'Checked your code repos',
  start_code_task: 'Started a code task',
  build_mini_app: 'Started building a live page',
  memory_search: 'Checked what it remembers',
  remember: 'Remembered that',
};

/** Where each read looked, for the one-line summary of a run's steps. */
const READ_WHERE: Record<string, string> = {
  gmail_search: 'Gmail',
  gmail_read_thread: 'Gmail',
  find_contact: 'contacts',
  calendar_events: 'Calendar',
  drive_search: 'Drive',
  money_cases: 'money owed',
  inbox_items: 'your inbox',
  web_search: 'the web',
  web_read: 'the web',
  code_repos: 'GitHub',
  memory_search: 'memory',
};

const listWords = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;

/**
 * What the agent read on its way to an answer: one quiet line ("Checked 8 things in Gmail,
 * Drive and memory"), the live step while it works, the full list a tap away.
 */
function Steps({ steps }: { steps: { name: string; done: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const label = (s: { name: string; done: boolean }) =>
    `${READ_LABEL[s.name] ?? 'Working'}${s.done ? '' : '…'}`;
  if (steps.length <= 2)
    return (
      <View className="gap-1.5">
        {steps.map((s, i) => (
          <Text key={`${s.name}-${i}`} className="text-[13px] text-muted">
            {label(s)}
          </Text>
        ))}
      </View>
    );
  const live = steps.find((s) => !s.done);
  const where = [...new Set(steps.map((s) => READ_WHERE[s.name]).filter(Boolean))] as string[];
  const summary = live
    ? `${label(live)} (${steps.length} steps)`
    : `Checked ${steps.length} things${where.length ? ` in ${listWords(where)}` : ''}`;
  return (
    <View className="gap-1.5">
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="flex-row items-center gap-1.5 self-start active:opacity-70"
      >
        <Text className="text-[13px] text-muted">{summary}</Text>
        <ChevronDown
          size={13}
          color="#A3A3A3"
          style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}
        />
      </Pressable>
      {open
        ? steps.map((s, i) => (
            <Text key={`${s.name}-${i}`} className="pl-3 text-[13px] text-muted">
              {label(s)}
            </Text>
          ))
        : null}
    </View>
  );
}

const metaKind = (m: UIMessage) => (m.metadata as { kind?: string } | undefined)?.kind;

const dayLabel = (at: number) => {
  const d = new Date(at);
  const start = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
  if (at >= start) return 'Today';
  if (at >= start - 86_400_000) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
};

/**
 * One conversation: history from the agent, the live run streamed in, notes the agent posted,
 * and a composer. The agent thread (Home) and every other chat use it.
 */
export function Thread({
  id,
  initial,
  times,
  prompt,
  promptKey,
  itemId,
  header,
  empty,
  starters = false,
  width = 820,
}: {
  id: string;
  initial: UIMessage[];
  /** Server timestamps by message id (live messages count as now). */
  times: Record<string, number>;
  prompt?: string;
  /** Changes each time the same prompt should refill the composer again. */
  promptKey?: string;
  itemId?: string;
  header?: ReactNode;
  empty?: ReactNode;
  starters?: boolean;
  width?: number;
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
  // Notes and lines the agent adds outside a run arrive by refetch (the live feed invalidates).
  useEffect(() => {
    if (!busy && history.data && history.data.items.length > chat.messages.length) {
      chat.setMessages(toUi(history.data.items));
    }
  }, [history.data, busy, chat]);
  const [text, setText] = useState(prompt ?? '');
  // A new starter (from Work's New, or a note's chip) refills the composer even if Home is open.
  // `promptKey` changes on every tap, so the same starter twice still refills.
  const seeded = useRef(`${prompt}|${promptKey ?? ''}`);
  useEffect(() => {
    const key = `${prompt}|${promptKey ?? ''}`;
    if (prompt && key !== seeded.current) {
      seeded.current = key;
      setText(prompt);
    }
  }, [prompt, promptKey]);
  const scroll = useRef<{ scrollToEnd: (o?: { animated?: boolean }) => void } | null>(null);
  const input = useRef<ComponentRef<typeof TextInput> | null>(null);
  const [attached, setAttached] = useState(itemId);
  // A notification's Reply opens Home with its item: attach it and put the cursor in the composer.
  const seededItem = useRef(itemId);
  useEffect(() => {
    if (itemId && itemId !== seededItem.current) {
      seededItem.current = itemId;
      setAttached(itemId);
    }
    if (itemId) setTimeout(() => input.current?.focus(), 300);
  }, [itemId]);

  const ask = (words: string, item?: string) => {
    setText(words);
    if (item) setAttached(item);
    setTimeout(() => input.current?.focus(), 50);
  };
  const send = () => {
    const t = text.trim();
    if (!t || busy) return;
    setText('');
    void chat.sendMessage({ text: t, ...(attached ? { metadata: { itemId: attached } } : {}) });
    setAttached(undefined);
  };

  const now = Date.now();
  // Wide enough for the starters to wrap into rows instead of scrolling sideways.
  const roomy = useWindowDimensions().width >= 900;
  const visible = chat.messages.filter((m) => metaKind(m) !== 'prep');
  let lastDay = '';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={90}
      className="flex-1"
    >
      <ScrollView
        ref={scroll as never}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
        contentContainerClassName="mx-auto w-full gap-5 px-5 pb-6"
        contentContainerStyle={{ maxWidth: width }}
      >
        {header}
        {visible.length === 0 ? empty : null}
        {visible.map((m) => {
          const at = times[m.id] ?? now;
          const day = dayLabel(at);
          const sep = day !== lastDay;
          lastDay = day;
          return (
            <View key={m.id} className="gap-5">
              {sep ? (
                <Text className="self-center font-sans-medium text-[12px] uppercase tracking-[1px] text-muted">
                  {day}
                </Text>
              ) : null}
              {noteOf(m) ? <NoteCard message={m} at={at} onAsk={ask} /> : <Message message={m} />}
            </View>
          );
        })}
        {busy ? (
          <View className="flex-row items-center gap-2 self-start rounded-full bg-tab-card px-3 py-1.5">
            <View className="h-1.5 w-1.5 rounded-full bg-primary" />
            <Text className="text-[13px] text-muted">Working on it…</Text>
          </View>
        ) : null}
        {chat.error ? (
          <Text className="text-[14px] text-danger">That didn't go through. Try again.</Text>
        ) : null}
      </ScrollView>
      <View className="mx-auto w-full gap-2 px-5 pb-4" style={{ maxWidth: width }}>
        {starters && !text ? (
          <ScrollView
            horizontal={!roomy}
            scrollEnabled={!roomy}
            showsHorizontalScrollIndicator={false}
            contentContainerClassName={roomy ? 'flex-row flex-wrap gap-2' : 'gap-2'}
          >
            {STARTERS.map((s) => {
              const Icon = s.icon;
              return (
                <Pressable
                  key={s.label}
                  onPress={() => ask(s.text)}
                  className="flex-row items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-2 active:bg-tab-card"
                >
                  <Icon size={14} color="#097BFF" strokeWidth={2.2} />
                  <Text className="font-sans-medium text-[13px] text-ink">{s.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        {attached ? <ItemChip itemId={attached} onRemove={() => setAttached(undefined)} /> : null}
        <View className="flex-row items-end gap-2 rounded-[22px] border border-line bg-surface p-2 pl-4">
          <TextInput
            ref={input}
            value={text}
            onChangeText={setText}
            placeholder="Ask your agent anything…"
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
              'h-10 w-10 items-center justify-center rounded-[14px]',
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
  );
}

function Message({ message: m }: { message: UIMessage }) {
  if (metaKind(m) === 'event') {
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
      <View className="max-w-[85%] gap-2 self-end rounded-[20px] rounded-br-[6px] bg-primary px-4 py-3">
        {about ? <ItemChip itemId={about} tone="onPrimary" /> : null}
        <Text selectable className="text-[15px] leading-6 text-primary-ink">
          {text}
        </Text>
      </View>
    );
  }
  // Plain reads in a row fold into one Steps line; text, cards and links stay where they are.
  const blocks: ReactNode[] = [];
  let steps: { name: string; done: boolean }[] = [];
  const flush = (key: string) => {
    if (steps.length) blocks.push(<Steps key={`${key}-steps`} steps={steps} />);
    steps = [];
  };
  m.parts.forEach((p, i) => {
    const key = `${m.id}-${i}`;
    if (p.type === 'text') {
      if (!p.text.trim()) return;
      flush(key);
      blocks.push(<Markdown key={key}>{p.text}</Markdown>);
      return;
    }
    if (!p.type.startsWith('tool-')) return;
    const name = p.type.slice(5);
    const part = p as { state?: string; output?: { approvalId?: string; callId?: string } };
    if (name.startsWith('propose_') && part.output?.approvalId) {
      flush(key);
      blocks.push(
        <View key={key} className="gap-2">
          <InlineApproval id={part.output.approvalId} />
          {part.output.callId ? <CallChip id={part.output.callId} /> : null}
        </View>,
      );
      return;
    }
    const link = (part.output as { link?: unknown } | undefined)?.link;
    if (typeof link === 'string' && LINK.test(link)) {
      flush(key);
      blocks.push(
        <View key={key} className="gap-1.5">
          <Text className="text-[13px] text-muted">{READ_LABEL[name] ?? 'Working'}</Text>
          <LinkChip link={link} name={name} />
        </View>,
      );
      return;
    }
    steps.push({ name, done: part.state === 'output-available' });
  });
  flush(`${m.id}-end`);
  return <View className="max-w-[92%] gap-2 self-start">{blocks}</View>;
}

/** Only the app's own screens: a tool output is never allowed to send the owner elsewhere. */
const LINK = /^\/(code|mini-app|watcher|errand|call|case)\/[\w-]{1,80}$/;
const LINK_LABEL: Record<string, string> = {
  start_code_task: 'Open the code task',
  build_mini_app: 'Open the live page',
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

/** The live call under its card: status and elapsed time, tap for the transcript. */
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
