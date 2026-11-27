import type { UIMessage } from 'ai';
import { type Href, router } from 'expo-router';
import {
  AlarmClock,
  ArrowUpRight,
  CalendarPlus,
  Check,
  ChevronDown,
  Coins,
  Eye,
  GitPullRequest,
  Globe,
  LayoutGrid,
  Link2,
  MessageCircle,
  Phone,
  Repeat,
  Reply,
  Search,
  Sparkles,
  Sun,
} from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Mark } from '@/components/brand/mark';
import { BrandLogo } from '@/components/brand-logo';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { brandFromDomain, brandOf } from '@/lib/brands';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { SOURCE_LOGO, useItem, useItemAction, usePreparing } from '@/lib/items';

/** What the agent offers next on a note (the agent's fixed words, see NOTE_ACTIONS). */
export type NoteAction =
  | 'open'
  | 'reply'
  | 'ask'
  | 'remind'
  | 'research'
  | 'watch'
  | 'call'
  | 'schedule'
  | 'done';

export interface NoteData {
  kind: string;
  source?: string;
  title?: string;
  itemId?: string;
  href?: string;
  actions?: NoteAction[];
  tone?: 'info' | 'needs' | 'good' | 'bad';
  related?: string[];
  /** When the thing itself happened (an email's arrival). */
  at?: number;
  /** Who it's from, as a domain (for the service's own logo). */
  domain?: string;
}

export const noteOf = (m: UIMessage): NoteData | null =>
  ((m.parts.find((p) => p.type === 'data-note') as { data?: NoteData } | undefined)?.data ??
    null) as NoteData | null;

const ACTION_LOOK: Record<NoteAction, { label: string; icon: typeof Check }> = {
  open: { label: 'Open', icon: ArrowUpRight },
  reply: { label: 'Reply', icon: Reply },
  ask: { label: 'Ask about it', icon: MessageCircle },
  remind: { label: 'Remind me tomorrow', icon: AlarmClock },
  research: { label: 'Look into it', icon: Search },
  watch: { label: 'Watch it', icon: Eye },
  call: { label: 'Call them', icon: Phone },
  schedule: { label: 'Add to calendar', icon: CalendarPlus },
  done: { label: 'Done', icon: Check },
};

/** Icons for notes that don't come from an account (jobs the agent ran itself). */
const KIND_LOOK: Record<string, { icon: typeof Check; bg: string; fg: string; name: string }> = {
  welcome: { icon: Sparkles, bg: 'bg-primary', fg: '#FFFFFF', name: 'Rusuban' },
  brief: { icon: Sun, bg: 'bg-orange', fg: '#FFFFFF', name: 'Morning brief' },
  money: { icon: Coins, bg: 'bg-orange', fg: '#FFFFFF', name: 'Money back' },
  watcher: { icon: Eye, bg: 'bg-cyan', fg: '#FFFFFF', name: 'Watcher' },
  errand: { icon: Globe, bg: 'bg-primary', fg: '#FFFFFF', name: 'Web errand' },
  call: { icon: Phone, bg: 'bg-success', fg: '#FFFFFF', name: 'Phone call' },
  code: { icon: GitPullRequest, bg: 'bg-night', fg: '#FFFFFF', name: 'Code task' },
  app: { icon: LayoutGrid, bg: 'bg-primary', fg: '#FFFFFF', name: 'Live page' },
  routine: { icon: Repeat, bg: 'bg-night', fg: '#FFFFFF', name: 'Routine' },
  research: { icon: Search, bg: 'bg-cyan', fg: '#FFFFFF', name: 'Research' },
};

const TONE: Record<NonNullable<NoteData['tone']>, { dot: string; word: string } | null> = {
  needs: { dot: 'bg-orange', word: 'Needs you' },
  good: { dot: 'bg-success', word: 'Done' },
  bad: { dot: 'bg-danger', word: "Didn't work" },
  info: null,
};

/** The time it happened; older than today it carries the day too ("Wed 14:43"). */
const clock = (at: number) => {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return at >= new Date().setHours(0, 0, 0, 0)
    ? time
    : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
};

function NoteIcon({ note }: { note: NoteData }) {
  if (note.kind === 'item' && note.domain)
    return <BrandLogo brand={brandFromDomain(note.domain, note.title)} size={36} />;
  const src = note.source ? SOURCE_LOGO[note.source as keyof typeof SOURCE_LOGO] : undefined;
  if (note.kind === 'item' && src) return <LogoTile slug={src.slug} name={src.name} size={36} />;
  if (note.kind === 'welcome')
    return (
      <View className="h-9 w-9 items-center justify-center overflow-hidden rounded-tile">
        <Mark size={36} />
      </View>
    );
  const look = KIND_LOOK[note.kind] ?? KIND_LOOK.welcome;
  const Icon = look.icon;
  return (
    <View className={cn('h-9 w-9 items-center justify-center rounded-tile', look.bg)}>
      <Icon size={17} color={look.fg} strokeWidth={2.2} />
    </View>
  );
}

/**
 * One note from the agent: who it's about, the line it wrote, and the next steps it offers.
 * Tapping the bubble opens what it's about; the chips act right here.
 */
export function NoteCard({
  message,
  at,
  onAsk,
}: {
  message: UIMessage;
  at: number;
  /** Puts words in the composer, with the note's item attached when it has one. */
  onAsk: (text: string, itemId?: string) => void;
}) {
  const note = noteOf(message);
  const act = useItemAction();
  const preparing = usePreparing();
  const [settled, setSettled] = useState<string | null>(null);
  if (!note) return null;
  const text = message.parts
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text)
    .join(' ');
  const src = note.source ? SOURCE_LOGO[note.source as keyof typeof SOURCE_LOGO] : undefined;
  const origin =
    note.kind === 'item' ? (src?.name ?? note.source) : (KIND_LOOK[note.kind]?.name ?? null);
  const tone = TONE[note.tone ?? 'info'];
  // Older item notes lost their link (item ids carry a colon); the item itself is the target.
  const href = note.href ?? (note.itemId ? `/item/${encodeURIComponent(note.itemId)}` : undefined);
  const open = () => href && router.push(href as Href);
  const who = note.title ?? 'them';

  const run = (a: NoteAction) => {
    switch (a) {
      case 'open':
        return open();
      case 'reply':
        return onAsk(`Draft a reply to ${who}: `, note.itemId);
      case 'ask':
        return onAsk('', note.itemId);
      case 'research':
        return onAsk('Look into this and tell me what matters: ', note.itemId);
      case 'watch':
        return onAsk('Watch this and tell me when it changes: ', note.itemId);
      case 'call':
        return onAsk(`Call ${who} about this: `, note.itemId);
      case 'schedule':
        return onAsk('Put this on my calendar: ', note.itemId);
      case 'remind':
        if (!note.itemId) return;
        act.mutate({ ids: [note.itemId], action: 'snooze', hours: 20 });
        return setSettled("I'll bring this back tomorrow.");
      case 'done':
        if (!note.itemId) return setSettled('Noted.');
        act.mutate({ ids: [note.itemId], action: 'done' });
        return setSettled('Marked done.');
    }
  };
  const actions = (note.actions ?? []).filter((a) => a !== 'open' || href);

  return (
    <View className="w-full max-w-[640px] flex-row gap-3 self-start">
      <NoteIcon note={note} />
      <View className="flex-1 gap-2">
        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5">
          <Text className="font-sans-semibold text-[14px] text-ink" numberOfLines={1}>
            {note.kind === 'item' ? who : (KIND_LOOK[note.kind]?.name ?? 'Rusuban')}
          </Text>
          <Text className="text-[12.5px] text-muted">
            {[
              note.kind === 'item' ? origin : note.kind === 'welcome' ? null : note.title,
              clock(note.at ?? at),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {tone ? (
            <View className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-2 py-0.5">
              <View className={cn('h-1.5 w-1.5 rounded-full', tone.dot)} />
              <Text className="font-sans-medium text-[11.5px] text-ink">{tone.word}</Text>
            </View>
          ) : null}
        </View>
        <Pressable
          onPress={href ? open : undefined}
          className={cn(
            'rounded-[20px] rounded-tl-[6px] border border-line bg-surface px-4 py-3',
            href ? 'active:opacity-80' : '',
          )}
        >
          <Text selectable className="text-[15.5px] leading-[23px] text-ink">
            {text}
          </Text>
        </Pressable>
        {note.related?.length ? <Related ids={note.related} /> : null}
        {note.itemId && preparing.data?.has(note.itemId) ? (
          <View className="flex-row items-center gap-2 pl-1">
            <ActivityIndicator size="small" color="#097BFF" />
            <Text className="text-[13px] text-muted">Preparing the next step…</Text>
          </View>
        ) : null}
        {settled ? (
          <Text className="pl-1 text-[13px] text-muted">{settled}</Text>
        ) : actions.length ? (
          <View className="flex-row flex-wrap gap-2">
            {actions.map((a) => {
              const look = ACTION_LOOK[a];
              const Icon = look.icon;
              return (
                <Pressable
                  key={a}
                  onPress={() => run(a)}
                  className="flex-row items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 active:bg-tab-card"
                >
                  <Icon size={13} color="#097BFF" strokeWidth={2.2} />
                  <Text className="font-sans-medium text-[13px] text-ink">{look.label}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** The earlier emails a note connects to: a chip that opens them in place. */
function Related({ ids }: { ids: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-1.5">
      <Pressable
        onPress={() => setOpen((v) => !v)}
        className="flex-row items-center gap-1.5 self-start rounded-full bg-tab-card px-3 py-1.5 active:opacity-80"
      >
        <Link2 size={13} color="#097BFF" />
        <Text className="font-sans-medium text-[13px] text-ink">
          {ids.length} related {ids.length === 1 ? 'email' : 'emails'}
        </Text>
        <ChevronDown
          size={13}
          color="#A3A3A3"
          style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}
        />
      </Pressable>
      {open ? (
        <View className="gap-1 rounded-[16px] border border-line bg-surface p-1.5">
          {ids.map((id) => (
            <RelatedRow key={id} id={id} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function RelatedRow({ id }: { id: string }) {
  const q = useItem(id);
  const item = q.data;
  if (!item) return <View className="h-12 rounded-tile bg-tab-card" />;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/item/[id]', params: { id } })}
      className="flex-row items-center gap-2.5 rounded-tile px-2 py-2 active:bg-tab-card"
    >
      <BrandLogo brand={brandOf(item)} size={28} />
      <View className="flex-1">
        <Text className="text-[13.5px] text-ink" numberOfLines={1}>
          {item.title}
        </Text>
        <Text className="text-[12px] text-muted" numberOfLines={1}>
          {item.sender ?? item.source} · {timeAgo(item.occurredAt)}
        </Text>
      </View>
    </Pressable>
  );
}
