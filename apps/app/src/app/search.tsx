import { type Href, router } from 'expo-router';
import {
  Activity,
  Bot,
  Brain,
  Briefcase,
  CheckCircle2,
  Eye,
  FileText,
  Globe,
  LayoutDashboard,
  Library,
  Mail,
  MessagesSquare,
  Phone,
  Receipt,
  Repeat,
  Search as SearchIcon,
  ShieldCheck,
  Table2,
} from 'lucide-react-native';
import type { ComponentType } from 'react';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { Field, Loading, Note } from '@/components/you-ui';
import { timeAgo } from '@/lib/format';
import { RequirePaired } from '@/lib/session';
import { type SearchHit, useSearch } from '@/lib/you';

const KIND: Record<
  string,
  { label: string; icon: ComponentType<{ size?: number; color?: string }> }
> = {
  thread: { label: 'Threads', icon: MessagesSquare },
  card: { label: 'Waiting for your OK', icon: CheckCircle2 },
  item: { label: 'Needs you', icon: Mail },
  research: { label: 'Research', icon: SearchIcon },
  case: { label: 'Money back', icon: Briefcase },
  call: { label: 'Calls', icon: Phone },
  errand: { label: 'Errands', icon: Globe },
  watcher: { label: 'Watchers', icon: Eye },
  code: { label: 'Code', icon: Bot },
  app: { label: 'Live pages', icon: LayoutDashboard },
  table: { label: 'Tables', icon: Table2 },
  folder: { label: 'Papers folders', icon: Library },
  paper: { label: 'Papers', icon: FileText },
  payment: { label: 'Payments', icon: Receipt },
  routine: { label: 'Routines', icon: Repeat },
  rule: { label: 'Rules', icon: ShieldCheck },
  memory: { label: 'Memory', icon: Brain },
  activity: { label: 'Activity', icon: Activity },
};

/** Search: ⌘K on the web, the search button on phones; everything in one box. */
export default function SearchScreen() {
  return (
    <RequirePaired>
      <SearchBody />
    </RequirePaired>
  );
}

function SearchBody() {
  const [q, setQ] = useState('');
  const s = useSearch(q);
  const hits = s.data?.items ?? [];
  const groups = Object.keys(KIND)
    .map((k) => [k, hits.filter((h) => h.kind === k)] as const)
    .filter(([, list]) => list.length);

  return (
    <Sheet label="Search" width={720}>
      <View className="flex-row items-center gap-2">
        <SearchIcon size={18} color="#A3A3A3" />
        <Field
          value={q}
          onChangeText={setQ}
          placeholder="Mail, cases, calls, memory, activity…"
          autoFocus
          className="flex-1"
        />
      </View>
      {q.trim().length < 2 ? (
        <Note>
          Type two letters or more. Everything Rusuban keeps is searched: items, jobs, routines,
          memory and activity.
        </Note>
      ) : null}
      {s.isFetching && !hits.length ? <Loading /> : null}
      {q.trim().length >= 2 && !s.isFetching && !hits.length ? (
        <Note>Nothing matches “{q.trim()}”.</Note>
      ) : null}
      {groups.map(([kind, list]) => (
        <View key={kind} className="gap-1.5">
          <Text className="px-1 text-[12px] uppercase tracking-[1.2px] text-muted">
            {KIND[kind]?.label}
          </Text>
          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            {list.map((h) => (
              <Hit key={`${h.kind}:${h.id}`} h={h} />
            ))}
          </View>
        </View>
      ))}
    </Sheet>
  );
}

function Hit({ h }: { h: SearchHit }) {
  const Icon = KIND[h.kind]?.icon ?? SearchIcon;
  return (
    <Pressable
      onPress={() => {
        router.back();
        // Let the search panel close before the result opens.
        setTimeout(() => router.push(h.href as Href), 50);
      }}
      accessibilityRole="link"
      className="flex-row items-center gap-3 rounded-tile px-3 py-2.5 active:bg-tab-card"
    >
      {h.logo ? (
        <LogoTile slug={h.logo} name={h.title} size={30} />
      ) : (
        <View className="h-[30px] w-[30px] items-center justify-center rounded-tile bg-primary/10">
          <Icon size={15} color="#097BFF" />
        </View>
      )}
      <View className="flex-1">
        <Text className="text-[14px] text-ink" numberOfLines={1}>
          {h.title}
        </Text>
        {h.sub ? (
          <Text className="text-[12px] text-muted" numberOfLines={1}>
            {h.sub}
          </Text>
        ) : null}
      </View>
      <Text className="text-[12px] text-muted">{timeAgo(h.at)}</Text>
    </Pressable>
  );
}
