import { useQuery } from '@tanstack/react-query';
import { type Href, router } from 'expo-router';
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Brain,
  ChevronRight,
  Gauge,
  LayoutGrid,
  Plug,
  Repeat,
  Search,
  Server,
  Settings2,
  ShieldCheck,
  Smartphone,
} from 'lucide-react-native';
import type { ComponentType } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { Mark } from '@/components/brand/mark';
import { useAllowancePaused } from '@/components/conditions';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { Page, Pill, untilText } from '@/components/you-ui';
import { api } from '@/lib/api';
import { useApps } from '@/lib/apps';
import { useWorkspace } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { useInboxAddress } from '@/lib/items';
import { useAgent, useSession } from '@/lib/session';
import { openSite } from '@/lib/site';
import { usd } from '@/lib/you';

interface Summary {
  activity: { today: number; last: { title: string; at: number } | null };
  usage: { spentMicros: number; limitUsd: number | null };
  routines: { on: number; total: number; next: { title: string; at: number } | null };
  memory: { facts: number; sources: string[] };
  connections: { id: string; logo: string; name: string; state: string; group?: string }[];
  rules: { yours: number; allowances: number; pending: number; floor: number };
  devices: number;
  agent: { version: string; url: string | null };
  settings: { name: string | null; timezone: string };
}

/** You: one hub, a live line per screen, every screen one tap away. */
export default function YouHub() {
  const agent = useAgent();
  const { device } = useSession();
  const { width } = useWindowDimensions();
  const cols = width >= 1100 ? 3 : 2;
  const phone = width < 560;
  const s = useQuery({
    queryKey: ['you', 'summary'],
    queryFn: () => api<Summary>(agent, '/api/you'),
  }).data;
  const inbox = useInboxAddress().data?.inbox;
  const apps = useApps().data;
  const appsOn = (apps?.items ?? []).filter((a) => a.status === 'active');
  // Under the hood counts what the agent runs on; the owner's accounts are on the Apps tile.
  const engine = s?.connections.filter((c) => c.group !== 'accounts') ?? [];
  const attention = engine.filter((c) => c.state === 'error').length;
  const live = engine.filter((c) => c.state === 'connected');

  const ws = useWorkspace().data;
  const paused = useAllowancePaused();
  const tiles: {
    href: Href;
    icon: ComponentType<{ size?: number; color?: string }>;
    title: string;
    line: string;
    extra?: React.ReactNode;
  }[] = [
    {
      href: '/you/activity',
      icon: Activity,
      title: 'Activity',
      line: s
        ? `${s.activity.today} today${s.activity.last ? ` · latest ${timeAgo(s.activity.last.at)}` : ''}`
        : '…',
    },
    {
      href: '/you/usage',
      icon: Gauge,
      title: 'Usage',
      line: s
        ? `${usd(s.usage.spentMicros)} this month${s.usage.limitUsd ? ` of $${s.usage.limitUsd}` : ''}`
        : '…',
    },
    {
      href: '/you/routines',
      icon: Repeat,
      title: 'Routines',
      line: s
        ? paused
          ? `${s.routines.on} on · paused until the allowance is raised`
          : s.routines.next
            ? `${s.routines.on} on · ${s.routines.next.title} ${untilText(s.routines.next.at)}`
            : `${s.routines.on} on`
        : '…',
    },
    {
      href: '/you/memory',
      icon: Brain,
      title: 'Memory',
      line: s ? `${s.memory.facts} fact${s.memory.facts === 1 ? '' : 's'} kept` : '…',
    },
    {
      href: '/you/connections',
      icon: Plug,
      title: 'Under the hood',
      line: s
        ? attention
          ? `${attention} need${attention === 1 ? 's' : ''} a look`
          : `${live.length} connected`
        : '…',
      extra: (
        <View className="flex-row">
          {live.slice(0, 6).map((c, i) => (
            <View key={c.id} style={{ marginLeft: i ? -8 : 0 }}>
              <LogoTile slug={c.logo} name={c.name} size={26} />
            </View>
          ))}
        </View>
      ),
    },
    {
      href: '/you/apps',
      icon: LayoutGrid,
      title: 'Apps',
      line: apps
        ? appsOn.length
          ? `${appsOn.length} connected · add Notion, Outlook, Linear…`
          : 'Connect Notion, Outlook, Linear and 1,000+ more'
        : '…',
      extra: appsOn.length ? (
        <View className="flex-row">
          {appsOn.slice(0, 6).map((a, i) => (
            <View key={a.slug} style={{ marginLeft: i ? -8 : 0 }}>
              <LogoTile slug={a.slug} name={a.name} uri={a.logo} size={26} />
            </View>
          ))}
        </View>
      ) : undefined,
    },
    {
      href: '/you/rules',
      icon: ShieldCheck,
      title: 'Rules',
      line: s
        ? `${s.rules.floor} locked · ${s.rules.yours} yours${s.rules.pending ? ` · ${s.rules.pending} to confirm` : ''}`
        : '…',
    },
    {
      href: '/you/devices',
      icon: Smartphone,
      title: 'Devices',
      line: s ? `${s.devices} paired` : '…',
    },
    {
      href: '/you/agent',
      icon: Server,
      title: 'Agent',
      line: s ? `${s.agent.version} · checkpoints and Rewind` : '…',
    },
    {
      href: '/you/settings',
      icon: Settings2,
      title: 'Settings',
      line: s ? `${s.settings.timezone}${s.settings.name ? ` · ${s.settings.name}` : ''}` : '…',
    },
  ];

  return (
    <Page
      muted="You,"
      title="your agent and its rules"
      back={false}
      width={1100}
      right={<Pill label="Search" icon={Search} onPress={() => router.push('/search')} />}
    >
      <View className="flex-row items-center gap-4 rounded-card border border-white/10 bg-night p-5">
        <Mark size={44} />
        <View className="flex-1 gap-0.5">
          <Text className="font-sans-medium text-[17px] text-white">
            {s?.settings.name ? `${s.settings.name}'s Rusuban` : 'Your Rusuban'}
          </Text>
          <Text className="text-[13px] text-white/60" numberOfLines={1}>
            {agent.url.replace('https://', '')} · this device: {device?.name ?? '…'}
          </Text>
        </View>
        <View className="flex-row items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5">
          <View className="h-2 w-2 rounded-full bg-success" />
          <Text className="text-[12px] text-white">{s?.agent.version ?? '…'}</Text>
        </View>
      </View>

      {phone ? (
        // On a phone the tiles are one grouped list (a screen of cards would scroll for ever).
        <View className="rounded-card border border-line bg-surface px-1.5 py-1">
          {tiles.map((t, i) => (
            <Pressable
              key={t.title}
              onPress={() => router.push(t.href)}
              accessibilityRole="link"
              accessibilityLabel={`${t.title}: ${t.line}`}
              className={cn(
                'flex-row items-center gap-3 rounded-tile px-2.5 py-3 active:bg-tab-card',
                i > 0 && 'border-t border-line',
              )}
            >
              <View className="h-9 w-9 items-center justify-center rounded-tile bg-primary/10">
                <t.icon size={17} color="#097BFF" />
              </View>
              <View className="flex-1 gap-0.5">
                <Text className="font-sans-medium text-[15px] text-ink">{t.title}</Text>
                <Text className="text-[13px] leading-[18px] text-muted" numberOfLines={1}>
                  {t.line}
                </Text>
              </View>
              {t.extra}
              <ChevronRight size={16} color="#A3A3A3" />
            </Pressable>
          ))}
        </View>
      ) : (
        <View className="flex-row flex-wrap gap-3">
          {tiles.map((t) => (
            <Pressable
              key={t.title}
              onPress={() => router.push(t.href)}
              accessibilityRole="link"
              accessibilityLabel={`${t.title}: ${t.line}`}
              className="min-h-[124px] justify-between gap-3 rounded-card border border-line bg-surface p-4 active:opacity-80"
              style={{ width: `${(100 - (cols - 1) * 2) / cols}%` as `${number}%`, flexGrow: 1 }}
            >
              <View className="flex-row items-start justify-between">
                <View className="h-10 w-10 items-center justify-center rounded-tile bg-primary/10">
                  <t.icon size={19} color="#097BFF" />
                </View>
                {t.extra}
              </View>
              <View className="gap-0.5">
                <Text className="font-sans-medium text-[16px] text-ink">{t.title}</Text>
                <Text className="text-[13px] leading-5 text-muted" numberOfLines={2}>
                  {t.line}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}

      {ws?.tryInbox ? (
        // On Rusuban Cloud the address is shared: this agent's code in the subject routes it here.
        <View className="gap-1 rounded-card border border-line bg-surface p-5">
          <Text className="text-[13px] text-muted">Email your agent</Text>
          <Text selectable className="font-sans-medium text-[17px] text-ink">
            {ws.tryInbox}
          </Text>
          <Text className="text-[13px] leading-5 text-muted">
            Put{' '}
            <Text selectable className="font-sans-semibold text-[13px] text-ink">
              {ws.tryCode}
            </Text>{' '}
            in the subject so it reaches this agent. Forward a bill, a booking or anything you’d
            hand to an assistant; it shows up in your Inbox within 5 minutes.
          </Text>
        </View>
      ) : inbox ? (
        <View className="gap-1 rounded-card border border-line bg-surface p-5">
          <Text className="text-[13px] text-muted">Rusuban's own email address</Text>
          <Text selectable className="font-sans-medium text-[17px] text-ink">
            {inbox.email}
          </Text>
          <Text className="text-[13px] leading-5 text-muted">
            Forward anything to it; it shows up in your Inbox within 5 minutes.
          </Text>
        </View>
      ) : null}

      <Pressable
        onPress={() => openSite('/docs')}
        accessibilityRole="link"
        className="flex-row items-center gap-3 rounded-card border border-line bg-surface p-5 active:opacity-80 web:hover:bg-tab-card"
      >
        <BookOpen size={18} color="#097BFF" />
        <View className="flex-1 gap-0.5">
          <Text className="font-sans-medium text-[15px] text-ink">Docs and help</Text>
          <Text className="text-[13px] leading-5 text-muted">
            Every screen, how approvals keep you safe, and how to set up your own.
          </Text>
        </View>
        <ArrowUpRight size={16} color="#A3A3A3" />
      </Pressable>
    </Page>
  );
}
