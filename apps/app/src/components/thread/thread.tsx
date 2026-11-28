import { useChat } from '@ai-sdk/react';
import { useQuery } from '@tanstack/react-query';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { router } from 'expo-router';
import {
  ArrowUp,
  ArrowUpRight,
  Brain,
  Check,
  Coins,
  Copy,
  Eye,
  FileText,
  GitPullRequest,
  Globe,
  Hash,
  Inbox,
  LayoutGrid,
  Library,
  Mail,
  MessageCircleQuestion,
  Paperclip,
  Phone,
  Plus,
  Repeat,
  Search,
  Square,
  UserRound,
  X,
} from 'lucide-react-native';
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type Condition, ConditionCard } from '@/components/conditions';
import { InlineApproval } from '@/components/inline-approval';
import { ItemChip } from '@/components/item-chip';
import { LivePageCard } from '@/components/live-page-card';
import { LogoTile } from '@/components/logo-tile';
import { Markdown } from '@/components/markdown';
import { TableCard } from '@/components/table-card';
import { NoteCard, noteOf } from '@/components/thread/note-card';
import { StepsSection } from '@/components/thread/steps-section';
import { Suggestions } from '@/components/thread/suggestions';
import { Text } from '@/components/ui/text';
import { VoiceBar, VoiceButton } from '@/components/voice';
import { ApiError, api } from '@/lib/api';
import { APP_NAMES } from '@/lib/app-logos';
import { CALL_STATUS, callIsLive, useCall } from '@/lib/calls';
import { workspaceIdOf } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { onAgentAsk } from '@/lib/compose';
import { ATTACH_ERROR, AttachError, type Attached, canAttach, pickAndUpload } from '@/lib/files';
import { useFirstRun } from '@/lib/first-run';
import { clockTime } from '@/lib/format';
import { streamingFetch } from '@/lib/net';
import { useFolders } from '@/lib/papers';
import { useAgent, useSession } from '@/lib/session';
import { play } from '@/lib/sounds';
import type { TableCardData } from '@/lib/tables';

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

/** Rusuban Cloud has no workshop and no phone number: these need an agent of your own. */
const OWN_AGENT_ONLY = new Set(['code', 'page']);

/** The starters this agent can actually do. */
export function useStarters() {
  const { agent } = useSession();
  return workspaceIdOf(agent) ? STARTERS.filter((s) => !OWN_AGENT_ONLY.has(s.key)) : STARTERS;
}

/** A starter's words by key (a URL carries only the key, never free text). */
export const starterText = (key: string | undefined) => STARTERS.find((s) => s.key === key)?.text;

const READ_LABEL: Record<string, string> = {
  gmail_search: 'Searched Gmail',
  gmail_read_thread: 'Read an email thread',
  find_contact: 'Looked up a contact',
  calendar_events: 'Checked your calendar',
  drive_search: 'Searched Drive',
  money_cases: 'Checked money owed to you',
  payments: 'Checked your payments',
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
  find_app_tool: 'Looked for the right tool',
  read_app: 'Read from an app',
  start_research: 'Started research',
  browse: 'Started looking at the site',
  read_file: 'Read the file',
  start_thread: 'Opened a thread',
  waiting_cards: 'Checked what’s waiting for you',
  save_to_drive: 'Saved it to your Google Drive',
  ask_owner: 'Asked you',
  show_table: 'Made a table',
  list_folders: 'Looked at your Papers',
  create_folder: 'Made a folder',
  add_paper: 'Added a paper',
  search_papers: 'Read the folder’s papers',
  read_paper: 'Read a paper',
  read_table: 'Read the table',
  list_tables: 'Looked at your tables',
  list_jobs: 'Checked what it’s doing',
  stop_job: 'Stopped it',
  retry_job: 'Tried it again',
  forget: 'Forgot that',
};

/** A step whose tool answered "didn't start" says so, never "Started…". */
const FAILED_LABEL: Record<string, string> = {
  start_code_task: 'Couldn’t start the code task',
  build_mini_app: 'Couldn’t start a live page',
  create_watcher: 'Couldn’t set up the watcher',
  schedule_routine: 'Couldn’t set up the routine',
  start_research: 'Couldn’t start the research',
  browse: 'Couldn’t open the site',
  show_table: 'Couldn’t make the table',
};

/** A connected app's name from its slug (the Apps list knows it; otherwise the slug, capitalised). */
const appName = (i: Record<string, unknown>) => {
  const slug = typeof i.app === 'string' ? i.app : '';
  return APP_NAMES.get(slug) ?? (slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : 'An app');
};

interface ToolStep {
  name: string;
  done: boolean;
  /** The tool answered that it didn't do it (started: false, or an error). */
  failed?: boolean;
  input?: Record<string, unknown>;
}

/**
 * A search as plain words: Gmail operators (newer_than:90d, from:x), OR/AND, quotes and
 * brackets dropped, repeats folded ("(VTpass OR vtpass) sandbox" → "VTpass sandbox").
 */
const plainQuery = (q: string) => {
  const seen = new Set<string>();
  return q
    .replace(/\b[a-z_]+:\S+/gi, ' ')
    .replace(/["()]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(OR|AND|NOT|-)$/.test(w))
    .filter((w) => (seen.has(w.toLowerCase()) ? false : seen.add(w.toLowerCase()) && true))
    .join(' ');
};
const quoted = (v: unknown, max = 44) => {
  const t = typeof v === 'string' ? plainQuery(v.trim()) : '';
  return t ? `“${t.length > max ? `${t.slice(0, max - 1)}…` : t}”` : '';
};
const hostOf = (u: unknown) => {
  try {
    return typeof u === 'string' ? new URL(u).hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
};

/** Each read tool's service (its logo and name) and what it did, from its input. */
const TOOL_LOOK: Record<
  string,
  {
    service: string;
    slug?: string;
    icon?: typeof Search;
    title: (i: Record<string, unknown>) => string;
  }
> = {
  gmail_search: {
    service: 'Gmail',
    slug: 'gmail',
    title: (i) => (quoted(i.query) ? `Searched for ${quoted(i.query)}` : 'Searched your mail'),
  },
  gmail_read_thread: { service: 'Gmail', slug: 'gmail', title: () => 'Read an email thread' },
  find_contact: {
    service: 'Contacts',
    icon: UserRound,
    title: (i) => (typeof i.name === 'string' ? `Looked up ${i.name}` : 'Looked up a contact'),
  },
  calendar_events: {
    service: 'Google Calendar',
    slug: 'google-calendar',
    title: () => 'Checked your calendar',
  },
  drive_search: {
    service: 'Google Drive',
    slug: 'google-drive',
    title: (i) => (quoted(i.words) ? `Searched for ${quoted(i.words)}` : 'Searched your files'),
  },
  money_cases: { service: 'Money', icon: Coins, title: () => 'Checked money owed to you' },
  payments: {
    service: 'Money',
    icon: Coins,
    title: (i) =>
      i.subscriptionsOnly
        ? 'Checked your subscriptions'
        : typeof i.merchant === 'string' && i.merchant
          ? `Checked payments to ${i.merchant}`
          : 'Checked your payments',
  },
  inbox_items: { service: 'Inbox', icon: Inbox, title: () => 'Looked through what came in' },
  web_search: {
    service: 'The web',
    icon: Globe,
    title: (i) => (quoted(i.query) ? `Searched for ${quoted(i.query)}` : 'Searched the web'),
  },
  web_read: {
    service: 'The web',
    icon: Globe,
    title: (i) => (hostOf(i.url) ? `Read ${hostOf(i.url)}` : 'Read a page'),
  },
  memory_search: {
    service: 'Memory',
    icon: Brain,
    title: (i) => (quoted(i.query) ? `Recalled ${quoted(i.query)}` : 'Checked what it remembers'),
  },
  remember: { service: 'Memory', icon: Brain, title: () => 'Remembered that' },
  create_watcher: { service: 'Watchers', icon: Eye, title: () => 'Set up a watcher' },
  schedule_routine: { service: 'Routines', icon: Repeat, title: () => 'Set up a routine' },
  code_repos: { service: 'GitHub', slug: 'github', title: () => 'Checked your repos' },
  start_code_task: { service: 'GitHub', slug: 'github', title: () => 'Started a code task' },
  build_mini_app: {
    service: 'Live pages',
    icon: LayoutGrid,
    title: () => 'Started building a live page',
  },
};

/** Tools on a connected app take that app's logo and name from their input. */
function lookOf(name: string, input: Record<string, unknown> = {}) {
  if (name === 'find_app_tool' || name === 'read_app')
    return {
      service: appName(input),
      slug: typeof input.app === 'string' ? input.app : undefined,
      icon: undefined,
      title: () =>
        name === 'read_app'
          ? `Read from ${appName(input)}`
          : `Looked for how to ${quoted(input.request) ?? 'do it'} in ${appName(input)}`,
    };
  return TOOL_LOOK[name];
}

function ToolIcon({
  name,
  size,
  input,
}: {
  name: string;
  size: number;
  input?: Record<string, unknown>;
}) {
  const look = lookOf(name, input);
  if (look?.slug) return <LogoTile slug={look.slug} name={look.service} size={size} />;
  const Icon = look?.icon ?? Search;
  return (
    <View
      className="items-center justify-center rounded-tile border border-line bg-surface"
      style={{ width: size, height: size }}
    >
      <Icon size={size * 0.5} color="#097BFF" strokeWidth={2.2} />
    </View>
  );
}

/**
 * What the agent looked at on its way to an answer, folded into one line with the services'
 * logos ("Checked 8 things"); the live step while it works; each step, logo and service a tap away.
 */
function ToolSteps({ steps }: { steps: ToolStep[] }) {
  const live = steps.find((s) => !s.done);
  const titleOf = (s: ToolStep) =>
    (s.failed ? FAILED_LABEL[s.name] : undefined) ??
    lookOf(s.name, s.input)?.title(s.input ?? {}) ??
    READ_LABEL[s.name] ??
    'Working';
  const label = live
    ? `${READ_LABEL[live.name] ?? 'Working'}…`
    : steps.length === 1
      ? titleOf(steps[0] as ToolStep)
      : `Checked ${steps.length} things`;
  return (
    <StepsSection
      label={label}
      rows={steps.map((s, i) => ({
        key: `${s.name}-${i}`,
        group: lookOf(s.name, s.input)?.service ?? s.name,
        icon: (size) => <ToolIcon name={s.name} size={size} input={s.input} />,
        title: titleOf(s),
        subtitle: lookOf(s.name, s.input)?.service,
        live: !s.done,
      }))}
    />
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
  folderId,
  header,
  empty,
  starters = false,
  width = 820,
  aboveTabBar = false,
  underHeader = false,
  autoSend = false,
}: {
  id: string;
  initial: UIMessage[];
  /** Server timestamps by message id (live messages count as now). */
  times: Record<string, number>;
  prompt?: string;
  /** Changes each time the same prompt should refill the composer again. */
  promptKey?: string;
  itemId?: string;
  /** A Papers folder to ask about (from the folder's page): its chip starts in the composer. */
  folderId?: string;
  header?: ReactNode;
  empty?: ReactNode;
  starters?: boolean;
  width?: number;
  /**
   * The thread sits in a tab screen: on iOS the tab bar floats over the content, so the composer
   * keeps clear of it (until the keyboard is up and the tab bar is hidden behind it).
   */
  aboveTabBar?: boolean;
  /** A screen with the system header (a thread on iPhone): content starts below its glass. */
  underHeader?: boolean;
  /** Send `prompt` (with the item attached) as soon as the thread opens: an item's next step. */
  autoSend?: boolean;
}) {
  const agent = useAgent();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardUp();
  const tabBarRoom =
    Platform.OS === 'ios' && aboveTabBar && !keyboard ? insets.bottom + TAB_BAR_HEIGHT : 0;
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
  // The latest words, read at send time: Enter right after a paste can arrive before React has
  // re-rendered with them, and the closure's `text` would still be the old (empty) value.
  const latest = useRef(text);
  latest.current = text;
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
  // A Papers folder the question is about (`@` in the box, or opened from the folder).
  const folders = useFolders();
  const [folder, setFolder] = useState<{ id: string; name: string } | null>(null);
  const seededFolder = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!folderId || seededFolder.current === folderId) return;
    const f = folders.data?.items.find((x) => x.id === folderId);
    if (!f) return;
    seededFolder.current = folderId;
    setFolder({ id: f.id, name: f.name });
  }, [folderId, folders.data]);
  // "@par" being typed at the end of the box: the folders that match, to pick one.
  const mention = /(?:^|\s)@([\p{L}\p{N} _-]{0,40})$/u.exec(text);
  const picks = mention
    ? (folders.data?.items ?? [])
        .filter((f) => f.name.toLowerCase().includes((mention[1] ?? '').trim().toLowerCase()))
        .slice(0, 5)
    : [];
  const pickFolder = (f: { id: string; name: string }) => {
    setFolder({ id: f.id, name: f.name });
    const rest = text.replace(/(?:^|\s)@[\p{L}\p{N} _-]{0,40}$/u, '').trimEnd();
    latest.current = rest ? `${rest} ` : '';
    setText(latest.current);
    setTimeout(() => input.current?.focus(), 50);
  };
  // A file the owner attached (uploaded already; only its text lives on the agent).
  const [file, setFile] = useState<Attached | null>(null);
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // Talking with the agent: the voice bar takes the ask box's place until it ends.
  const [talking, setTalking] = useState(false);
  const attachOk = canAttach();
  const attach = async () => {
    setMenu(false);
    setFileError(null);
    try {
      const f = await pickAndUpload(agent, () => setUploading(true));
      if (f) setFile(f);
    } catch (err) {
      setFileError(ATTACH_ERROR[err instanceof AttachError ? err.code : 'failed'] ?? null);
    } finally {
      setUploading(false);
    }
  };
  // Starters fill an empty conversation (or the agent thread's lone welcome); once there is
  // anything else, they live behind the + button in the composer.
  const talked = chat.messages.length > 1;
  const [menu, setMenu] = useState(false);
  const starterList = useStarters();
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
    // A file on its own still sends: the agent reads it and says what it is.
    const t = latest.current.trim() || (file ? 'Read this file.' : '');
    if (!t || busy || uploading) return;
    setText('');
    play('send');
    const metadata = {
      ...(attached ? { itemId: attached } : {}),
      ...(file ? { fileId: file.id, fileName: file.name } : {}),
      ...(folder ? { folderId: folder.id, folderName: folder.name } : {}),
    };
    void chat.sendMessage({ text: t, ...(attached || file || folder ? { metadata } : {}) });
    setAttached(undefined);
    setFile(null);
    setFolder(null);
  };
  /**
   * A suggested task runs as written, the way the owner would have typed it. One that arrives
   * while an answer is still coming (a task added from the Tasks panel) waits its turn instead
   * of being dropped.
   */
  const queued = useRef<string[]>([]);
  const sendNow = (t: string) => {
    if (busy) {
      queued.current.push(t);
      return;
    }
    play('send');
    void chat.sendMessage({ text: t });
  };
  useEffect(() => {
    if (busy || !queued.current.length) return;
    const t = queued.current.shift() as string;
    play('send');
    void chat.sendMessage({ text: t });
  }, [busy, chat]);
  // An item's suggested step ("Write a reply") arrives already asked, once.
  const autoSent = useRef(false);
  useEffect(() => {
    if (!autoSend || !prompt || autoSent.current || busy) return;
    autoSent.current = true;
    play('send');
    setText('');
    const f = folderId ? folders.data?.items.find((x) => x.id === folderId) : undefined;
    // A question about a folder waits for the folder's name, so it goes with it.
    if (folderId && !f) {
      autoSent.current = false;
      return;
    }
    const metadata = {
      ...(itemId ? { itemId } : {}),
      ...(f ? { folderId: f.id, folderName: f.name } : {}),
    };
    void chat.sendMessage({ text: prompt, ...(itemId || f ? { metadata } : {}) });
    setAttached(undefined);
    setFolder(null);
  }, [autoSend, prompt, itemId, folderId, folders.data, busy, chat]);
  // The answer finished arriving: one soft chime.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy && !chat.error) play('receive');
    wasBusy.current = busy;
  }, [busy, chat.error]);
  // The Tasks panel's "Add a task…" lands in your agent's own thread (Home) and runs.
  const sendRef = useRef(sendNow);
  sendRef.current = sendNow;
  useEffect(() => (starters ? onAgentAsk((t) => sendRef.current(t)) : undefined), [starters]);
  const { prefs } = useFirstRun();
  const suggest = starters && !talked && !prefs.suggestionsHidden;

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
        contentInsetAdjustmentBehavior={underHeader ? 'automatic' : 'never'}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
        contentContainerClassName="mx-auto w-full gap-5 px-5 pb-6"
        contentContainerStyle={{ maxWidth: width }}
      >
        {header}
        {visible.length === 0 && !suggest ? empty : null}
        <ThreadSend.Provider
          value={{ send: sendNow, lastId: chat.messages.at(-1)?.id ?? null, busy }}
        >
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
                {noteOf(m) ? (
                  <NoteCard message={m} at={at} onAsk={ask} />
                ) : (
                  <Message message={m} at={at} />
                )}
              </View>
            );
          })}
        </ThreadSend.Provider>
        {suggest ? <Suggestions onSend={sendNow} onFill={(t) => ask(t)} /> : null}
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
      <View
        className="mx-auto w-full gap-2 px-5 pb-4"
        style={{ maxWidth: width, paddingBottom: 16 + tabBarRoom }}
      >
        {menu ? (
          <View className="gap-0.5 self-start rounded-[18px] border border-line bg-surface p-1.5 shadow-sm">
            {attachOk ? (
              <Pressable
                onPress={() => void attach()}
                className="flex-row items-center gap-2.5 rounded-xl px-3 py-2 active:bg-tab-card web:hover:bg-tab-card"
              >
                <Paperclip size={15} color="#097BFF" strokeWidth={2.2} />
                <Text className="text-[14px] text-ink">Attach a file</Text>
                <Text className="text-[12px] text-muted">PDF, text, CSV</Text>
              </Pressable>
            ) : null}
            {(starters && talked ? starterList : []).map((s) => {
              const Icon = s.icon;
              return (
                <Pressable
                  key={s.label}
                  onPress={() => {
                    setMenu(false);
                    ask(s.text);
                  }}
                  className="flex-row items-center gap-2.5 rounded-xl px-3 py-2 active:bg-tab-card web:hover:bg-tab-card"
                >
                  <Icon size={15} color="#097BFF" strokeWidth={2.2} />
                  <Text className="text-[14px] text-ink">{s.label}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {starters && !talked && !text && !suggest ? (
          <ScrollView
            horizontal={!roomy}
            scrollEnabled={!roomy}
            showsHorizontalScrollIndicator={false}
            contentContainerClassName={roomy ? 'flex-row flex-wrap gap-2' : 'gap-2'}
          >
            {starterList.map((s) => {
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
        {picks.length ? (
          <View className="gap-1 self-start rounded-2xl border border-line bg-surface p-1.5">
            {picks.map((f) => (
              <Pressable
                key={f.id}
                onPress={() => pickFolder(f)}
                accessibilityRole="button"
                accessibilityLabel={`Ask about the folder ${f.name}`}
                className="flex-row items-center gap-2 rounded-xl px-2.5 py-2 active:bg-tab-card web:hover:bg-tab-card"
              >
                <Library size={14} color="#097BFF" />
                <Text className="text-[14px] text-ink" numberOfLines={1}>
                  {f.name}
                </Text>
                <Text className="text-[12px] text-muted">{f.count}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {folder ? <FolderChip name={folder.name} onRemove={() => setFolder(null)} /> : null}
        {attached ? <ItemChip itemId={attached} onRemove={() => setAttached(undefined)} /> : null}
        {file || uploading ? (
          <FileChip
            name={file?.name ?? 'Reading the file…'}
            pages={file?.pages ?? null}
            onRemove={file ? () => setFile(null) : undefined}
          />
        ) : null}
        {fileError ? <Text className="px-1 text-[13px] text-danger">{fileError}</Text> : null}
        {talking ? <VoiceBar threadId={id} onEnd={() => setTalking(false)} /> : null}
        <View
          style={talking ? { display: 'none' } : undefined}
          className={cn(
            'flex-row items-end gap-2 rounded-[22px] border bg-surface p-2',
            // The whole box shows focus; the field inside draws no box of its own.
            focused ? 'border-primary/50' : 'border-line',
            (starters && talked) || attachOk ? 'pl-2' : 'pl-4',
          )}
        >
          {(starters && talked) || attachOk ? (
            <Pressable
              onPress={() => setMenu((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel={
                menu
                  ? 'Close the menu'
                  : starters && talked
                    ? 'Attach a file, or start something: research, watch, call…'
                    : 'Attach a file'
              }
              className="h-10 w-10 items-center justify-center rounded-[14px] active:bg-tab-card web:hover:bg-tab-card"
            >
              {menu ? <X size={18} color="#A3A3A3" /> : <Plus size={19} color="#097BFF" />}
            </Pressable>
          ) : null}
          <TextInput
            ref={input}
            value={text}
            onChangeText={(v) => {
              latest.current = v;
              setText(v);
            }}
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
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className="max-h-36 flex-1 py-2 font-sans text-[16px] text-ink web:outline-none"
          />
          <VoiceButton onPress={() => setTalking(true)} />
          <Pressable
            onPress={busy ? () => void chat.stop() : send}
            accessibilityRole="button"
            accessibilityLabel={busy ? 'Stop' : 'Send'}
            className={cn(
              'h-10 w-10 items-center justify-center rounded-[14px]',
              text.trim() || file || busy ? 'bg-primary' : 'bg-tab-card',
            )}
          >
            {busy ? (
              <Square size={16} color="#FFFFFF" />
            ) : (
              <ArrowUp size={18} color={text.trim() || file ? '#FFFFFF' : '#A3A3A3'} />
            )}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/** A file attached to a message, or waiting above the composer. The name is plain text. */
function FileChip({
  name,
  pages,
  onRemove,
  tone = 'surface',
}: {
  name: string;
  pages: number | null;
  onRemove?: () => void;
  tone?: 'surface' | 'onPrimary';
}) {
  const on = tone === 'onPrimary';
  return (
    <View
      className={cn(
        'flex-row items-center gap-2 self-start rounded-lg py-1 pl-1.5 pr-2',
        on ? 'bg-white/15' : 'bg-tab-card',
      )}
    >
      <View
        className={cn(
          'h-6 w-6 items-center justify-center rounded-md',
          on ? 'bg-white/20' : 'bg-primary/10',
        )}
      >
        <FileText size={13} color={on ? '#FFFFFF' : '#097BFF'} />
      </View>
      <Text
        className={cn('max-w-[240px] text-[13px]', on ? 'text-primary-ink' : 'text-ink')}
        numberOfLines={1}
      >
        {name}
      </Text>
      {pages ? (
        <Text className={cn('text-[12px]', on ? 'text-primary-ink/75' : 'text-muted')}>
          {pages} page{pages === 1 ? '' : 's'}
        </Text>
      ) : null}
      {onRemove ? (
        <Pressable onPress={onRemove} hitSlop={8} accessibilityLabel="Remove the file">
          <X size={13} color="#A3A3A3" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** The Papers folder a question is about: in the box before sending, and on the message. */
function FolderChip({
  name,
  onRemove,
  tone = 'surface',
}: {
  name: string;
  onRemove?: () => void;
  tone?: 'surface' | 'onPrimary';
}) {
  const on = tone === 'onPrimary';
  return (
    <View
      className={cn(
        'flex-row items-center gap-2 self-start rounded-lg py-1 pl-1.5 pr-2',
        on ? 'bg-white/15' : 'bg-tab-card',
      )}
    >
      <View
        className={cn(
          'h-6 w-6 items-center justify-center rounded-md',
          on ? 'bg-white/20' : 'bg-primary/10',
        )}
      >
        <Library size={13} color={on ? '#FFFFFF' : '#097BFF'} />
      </View>
      <Text
        className={cn('max-w-[240px] text-[13px]', on ? 'text-primary-ink' : 'text-ink')}
        numberOfLines={1}
      >
        {name}
      </Text>
      {onRemove ? (
        <Pressable onPress={onRemove} hitSlop={8} accessibilityLabel="Remove the folder">
          <X size={13} color="#A3A3A3" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** The floating iOS tab bar's height above the home indicator (iOS 26). */
const TAB_BAR_HEIGHT = 52;

/** Whether the keyboard is showing (native only; the web has none to clear). */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const show = Keyboard.addListener('keyboardWillShow', () => setUp(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return up;
}

function Message({ message: m, at }: { message: UIMessage; at: number }) {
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
  if (metaKind(m) === 'task') {
    // The job this thread was started for, written by the agent from what the owner asked.
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
    return (
      <View className="w-full gap-1.5 rounded-tile border border-line bg-surface p-4">
        <View className="flex-row items-center gap-1.5">
          <Hash size={13} color="#097BFF" />
          <Text className="font-sans-medium text-[12px] uppercase tracking-[1px] text-muted">
            The job
          </Text>
        </View>
        <Text selectable className="text-[15px] leading-6 text-ink">
          {text}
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
    // The file it carried: a data part from the agent, or the send metadata before that arrives.
    const filePart = m.parts.find((p) => p.type === 'data-file') as
      | { data?: { name?: string | null } }
      | undefined;
    const fileName =
      filePart?.data?.name ?? (m.metadata as { fileName?: string } | undefined)?.fileName;
    const folderPart = m.parts.find((p) => p.type === 'data-folder') as
      | { data?: { name?: string | null } }
      | undefined;
    const folderName =
      folderPart?.data?.name ?? (m.metadata as { folderName?: string } | undefined)?.folderName;
    return (
      <View className="max-w-[85%] gap-1 self-end">
        <View className="gap-2 rounded-[20px] rounded-br-[6px] bg-primary px-4 py-3">
          {about ? <ItemChip itemId={about} tone="onPrimary" /> : null}
          {filePart || fileName ? (
            <FileChip name={fileName ?? 'A file'} pages={null} tone="onPrimary" />
          ) : null}
          {folderPart || folderName ? (
            <FolderChip name={folderName ?? 'A folder'} tone="onPrimary" />
          ) : null}
          <Text selectable className="text-[15px] leading-6 text-primary-ink">
            {text}
          </Text>
        </View>
        <Text className="self-end pr-1 text-[11px] text-muted">
          {metaKind(m) === 'voice' ? 'Said · ' : ''}
          {clockTime(at)}
        </Text>
      </View>
    );
  }
  // Plain reads in a row fold into one Steps line; text, cards and links stay where they are.
  const blocks: ReactNode[] = [];
  let steps: ToolStep[] = [];
  const flush = (key: string) => {
    if (steps.length) blocks.push(<ToolSteps key={`${key}-steps`} steps={steps} />);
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
    const part = p as {
      state?: string;
      output?: { approvalId?: string; callId?: string; status?: string };
    };
    // A card made by a tool (a propose_ tool, or trying a call or errand again): decided here.
    if (
      part.output?.approvalId &&
      (name.startsWith('propose_') || part.output.status === 'pending_approval')
    ) {
      flush(key);
      blocks.push(
        <View key={key} className="gap-2">
          <InlineApproval id={part.output.approvalId} />
          {part.output.callId ? <CallChip id={part.output.callId} /> : null}
        </View>,
      );
      return;
    }
    // A table the agent showed: its card (opens full screen, saves to Drive).
    if (name === 'show_table' && (part.output as { shown?: boolean } | undefined)?.shown) {
      flush(key);
      blocks.push(<TableCard key={key} t={part.output as unknown as TableCardData} />);
      return;
    }
    // A tool stopped on a condition (an app not connected or signed out): its words and its fix.
    const condition = (part.output as { condition?: Condition } | undefined)?.condition;
    if (condition && typeof condition.copy === 'string') {
      flush(key);
      blocks.push(
        <View key={key} className="max-w-[560px]">
          <ConditionCard c={condition} />
        </View>,
      );
      return;
    }
    const connect = (part.output as { connect?: { slug?: unknown } } | undefined)?.connect?.slug;
    if (typeof connect === 'string' && /^[a-z0-9_]{2,60}$/.test(connect)) {
      flush(key);
      blocks.push(<ConnectChip key={key} slug={connect} />);
      return;
    }
    // A thread the agent started: its own card with live status, one tap to follow it.
    if (name === 'start_thread' && (part.output as { started?: unknown } | undefined)?.started) {
      const o = part.output as { title?: string; threadId?: string };
      if (o.threadId) {
        flush(key);
        blocks.push(<ThreadStartedCard key={key} id={o.threadId} title={o.title ?? 'A thread'} />);
        return;
      }
    }
    // A question back to the owner, with answers to tap.
    if (name === 'ask_owner' && part.output) {
      const o = part.output as { question?: string; choices?: string[] };
      flush(key);
      blocks.push(
        <QuestionCard
          key={key}
          messageId={m.id}
          question={o.question ?? ''}
          choices={o.choices ?? []}
        />,
      );
      return;
    }
    const link = (part.output as { link?: unknown } | undefined)?.link;
    // A live page shows itself in the thread: building, then the page, then Full screen.
    const page = typeof link === 'string' ? /^\/mini-app\/([\w-]{1,80})$/.exec(link)?.[1] : null;
    if (page) {
      flush(key);
      blocks.push(<LivePageCard key={key} id={page} />);
      return;
    }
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
    // A call the model got wrong and then made again right is its own slip, not a step to show.
    if (part.state === 'output-error' && retried(m.parts, i, name)) return;
    const out = part.output as { started?: unknown; error?: unknown } | undefined;
    steps.push({
      name,
      done: part.state === 'output-available' || part.state === 'output-error',
      failed:
        part.state === 'output-error' || out?.started === false || typeof out?.error === 'string',
      input: (p as { input?: Record<string, unknown> }).input,
    });
  });
  flush(`${m.id}-end`);
  const answer = m.parts
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join('\n')
    .trim();
  return (
    <AnswerFrame text={answer} at={at}>
      <View className="max-w-[92%] gap-2 self-start">{blocks}</View>
    </AnswerFrame>
  );
}

/** The same tool ran again later in this answer and worked. */
function retried(parts: { type: string; state?: string }[], from: number, name: string): boolean {
  return parts
    .slice(from + 1)
    .some((q) => q.type === `tool-${name}` && q.state === 'output-available');
}

/**
 * An answer with its actions: on the web they appear while the pointer is over it (Copy), the
 * way chat apps do; on a phone the text is selectable and a long press copies.
 */
function AnswerFrame({ text, at, children }: { text: string; at: number; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const [copied, setCopied] = useState(false);
  // Every answer says when it came; on a phone the time sits under it (no hover there).
  if (Platform.OS !== 'web' || !text)
    return (
      <View className="gap-1">
        {children}
        {text ? <Text className="pl-1 text-[11px] text-muted">{clockTime(at)}</Text> : null}
      </View>
    );
  const copy = () => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => {});
  };
  return (
    <Pressable
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      // The answer itself stays selectable: this only reports the pointer.
      style={{ cursor: 'auto' } as never}
      className="gap-1"
    >
      {children}
      <View className="h-7 flex-row items-center gap-1">
        <Text className="pl-1 pr-1 text-[11px] text-muted">{clockTime(at)}</Text>
        <Pressable
          style={{ opacity: hover || copied ? 1 : 0 }}
          onPress={copy}
          accessibilityRole="button"
          accessibilityLabel="Copy the answer"
          className="flex-row items-center gap-1.5 rounded-lg px-2 py-1 web:hover:bg-tab-card"
        >
          {copied ? <Check size={13} color="#2BB673" /> : <Copy size={13} color="#A3A3A3" />}
          <Text className="text-[12px] text-muted">{copied ? 'Copied' : 'Copy'}</Text>
        </Pressable>
      </View>
    </Pressable>
  );
}

/** Only the app's own screens: a tool output is never allowed to send the owner elsewhere. */
const LINK = /^\/(code|mini-app|watcher|errand|call|case|research)\/[\w-]{1,80}$/;
const LINK_LABEL: Record<string, string> = {
  start_code_task: 'Open the code task',
  build_mini_app: 'Open the live page',
  create_watcher: 'Open the watcher',
  start_research: 'Open the research',
  browse: 'Watch it browse',
};

/** What a message needs from the thread it sits in: sending an answer, and whether it's the last. */
const ThreadSend = createContext<{
  send: (text: string) => void;
  lastId: string | null;
  busy: boolean;
} | null>(null);

/** A thread the agent opened for one job, with whether it is still working. */
function ThreadStartedCard({ id, title }: { id: string; title: string }) {
  const agent = useAgent();
  const q = useQuery({
    queryKey: ['conversations'],
    queryFn: () =>
      api<{ items: { id: string; title: string | null; working?: boolean }[] }>(
        agent,
        '/api/conversations',
      ),
  });
  const row = q.data?.items.find((c) => c.id === id);
  const working = row?.working ?? true;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/chat/[id]', params: { id } })}
      accessibilityRole="link"
      className="w-[360px] max-w-full flex-row items-center gap-3 rounded-tile border border-line bg-surface p-3 active:opacity-80 web:hover:bg-tab-card"
    >
      <View className="h-9 w-9 items-center justify-center rounded-xl bg-primary">
        <Hash size={16} color="#FFFFFF" strokeWidth={2.4} />
      </View>
      <View className="flex-1">
        <Text className="font-sans-medium text-[14px] text-ink" numberOfLines={1}>
          {title}
        </Text>
        <View className="flex-row items-center gap-1.5">
          <View className={cn('h-1.5 w-1.5 rounded-full', working ? 'bg-cyan' : 'bg-success')} />
          <Text className="text-[12.5px] text-muted">
            {working ? 'Working in its own thread' : 'Done · open to read'}
          </Text>
        </View>
      </View>
      <ArrowUpRight size={15} color="#097BFF" />
    </Pressable>
  );
}

/** The agent's question back, with its ready answers; anything else can be typed below. */
function QuestionCard({
  messageId,
  question,
  choices,
}: {
  messageId: string;
  question: string;
  choices: string[];
}) {
  const ctx = useContext(ThreadSend);
  const open = ctx?.lastId === messageId && !ctx.busy;
  return (
    <View className="w-[420px] max-w-full gap-3 rounded-tile border border-primary/30 bg-surface p-4">
      <View className="flex-row items-start gap-2.5">
        <MessageCircleQuestion size={17} color="#097BFF" />
        <Text className="flex-1 font-sans-medium text-[15px] leading-[21px] text-ink">
          {question}
        </Text>
      </View>
      {choices.length ? (
        <View className="flex-row flex-wrap gap-2">
          {choices.map((c) => (
            <Pressable
              key={c}
              disabled={!open}
              onPress={() => ctx?.send(c)}
              className={cn(
                'rounded-full border px-3.5 py-1.5',
                open
                  ? 'border-primary bg-primary/10 active:opacity-70 web:hover:bg-primary/20'
                  : 'border-line bg-tab-card',
              )}
            >
              <Text className={cn('text-[13.5px]', open ? 'text-primary' : 'text-muted')}>{c}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {open ? <Text className="text-[12px] text-muted">Or type your own answer below.</Text> : null}
    </View>
  );
}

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

/** The agent needs an app that isn't connected: one tap to Apps, already searched for it. */
function ConnectChip({ slug }: { slug: string }) {
  const name = APP_NAMES.get(slug) ?? slug.charAt(0).toUpperCase() + slug.slice(1);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/you/apps', params: { q: slug } })}
      accessibilityRole="link"
      className="flex-row items-center gap-2.5 self-start rounded-full border border-line bg-surface py-1.5 pl-1.5 pr-3.5 active:opacity-80"
    >
      <LogoTile slug={slug} name={name} size={24} />
      <Text className="text-[13px] text-ink">
        Connect <Text className="font-sans-medium text-[13px] text-primary">{name}</Text>
      </Text>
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
