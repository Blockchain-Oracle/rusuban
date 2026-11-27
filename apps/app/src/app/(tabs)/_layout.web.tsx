import { type Href, Redirect, router } from 'expo-router';
import { TabList, TabSlot, Tabs, TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui';
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Brain,
  Briefcase,
  CheckCircle2,
  Home,
  Inbox,
  MessageSquare,
  Plus,
  Repeat,
  Search,
  ShieldCheck,
  UserRound,
} from 'lucide-react-native';
import { useEffect } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { AgentPill } from '@/components/agent-pill';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { DesktopBridge } from '@/components/desktop-bridge';
import { GetAppNudge } from '@/components/get-app';
import { LogoTile } from '@/components/logo-tile';
import { TrialGate, TrialPill } from '@/components/trial';
import { Text } from '@/components/ui/text';
import { usePendingApprovals } from '@/lib/approvals';
import { useApps } from '@/lib/apps';
import { cn } from '@/lib/cn';
import { today } from '@/lib/format';
import { useNeedsYou } from '@/lib/items';
import { useMoney } from '@/lib/money';
import { useSession } from '@/lib/session';
import { openSite } from '@/lib/site';
import { useConnections } from '@/lib/you';

const YOU_LINKS: { href: Href; label: string; icon: typeof Home }[] = [
  { href: '/you/activity', label: 'Activity', icon: Activity },
  { href: '/you/routines', label: 'Routines', icon: Repeat },
  { href: '/you/memory', label: 'Memory', icon: Brain },
  { href: '/you/rules', label: 'Rules', icon: ShieldCheck },
];

/**
 * The web app layout: left sidebar with the mark and GENERAL
 * nav with counts, a top bar with the date and the agent pill, content on the dotted canvas.
 */
export default function WebTabsLayout() {
  const { status, role } = useSession();
  if (status === 'loading') return <View className="flex-1 bg-canvas" />;
  if (status === 'unpaired') return <Redirect href="/welcome" />;
  // A watch-only device reads only the live view; the owner screens would answer 403.
  if (role === 'viewer') return <Redirect href="/viewer" />;
  return (
    <TrialGate>
      <DesktopBridge />
      <Shell />
    </TrialGate>
  );
}

/** Below this width (a phone browser) the sidebar gives way to a top bar and bottom tabs. */
const NARROW = 820;

function Shell() {
  const { width } = useWindowDimensions();
  const pending = usePendingApprovals().data?.items.length ?? 0;
  const openCases = useMoney().data?.openCount ?? 0;
  const needs = useNeedsYou().data?.items.length ?? 0;
  const accounts = (useConnections().data?.items ?? []).filter((c) => c.group === 'accounts');
  // Apps connected from the catalogue sit beside the built-in accounts.
  const linked = (useApps().data?.items ?? []).filter((a) => a.status !== 'removed');
  // ⌘K / Ctrl+K opens search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        router.push('/search');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const narrow = width < NARROW;
  return (
    // expo-router/ui components are not NativeWind-registered: layout goes through style.
    // One tree for every width (two trees would remount the navigator): on a phone browser the
    // sidebar's container becomes the bottom tab bar, drawn last by column-reverse.
    <Tabs style={{ flex: 1, flexDirection: narrow ? 'column-reverse' : 'row' }}>
      {narrow ? (
        <View
          className="border-t border-line bg-surface px-2 pt-1.5"
          style={{ paddingBottom: 'max(8px, env(safe-area-inset-bottom))' as never }}
        >
          <TabList style={{ flexDirection: 'row' }}>
            <TabTrigger name="index" href="/" asChild>
              <BottomItem icon={Home} label="Home" />
            </TabTrigger>
            <TabTrigger name="inbox" href="/inbox" asChild>
              <BottomItem icon={Inbox} label="Inbox" count={needs} />
            </TabTrigger>
            <TabTrigger name="approvals" href="/approvals" asChild>
              <BottomItem icon={CheckCircle2} label="Approvals" count={pending} />
            </TabTrigger>
            <TabTrigger name="jobs" href="/jobs" asChild>
              <BottomItem icon={Briefcase} label="Work" />
            </TabTrigger>
            <TabTrigger name="you" href="/you" asChild>
              <BottomItem icon={UserRound} label="You" />
            </TabTrigger>
          </TabList>
        </View>
      ) : (
        <View className="w-[248px] gap-6 border-r border-line bg-surface px-4 py-6">
          <View className="flex-row items-center gap-3 px-2">
            <Mark size={32} />
            <Text className="font-sans-semibold text-[18px] text-ink">Rusuban</Text>
          </View>
          <Text className="px-3 text-[11px] uppercase tracking-[1.5px] text-muted">General</Text>
          <TabList className="gap-1" style={{ flexDirection: 'column' }}>
            <TabTrigger name="index" href="/" asChild>
              <NavItem icon={Home} label="Home" />
            </TabTrigger>
            <TabTrigger name="inbox" href="/inbox" asChild>
              <NavItem icon={Inbox} label="Inbox" count={needs} />
            </TabTrigger>
            <TabTrigger name="approvals" href="/approvals" asChild>
              <NavItem icon={CheckCircle2} label="Approvals" count={pending} />
            </TabTrigger>
            <TabTrigger name="jobs" href="/jobs" asChild>
              <NavItem icon={Briefcase} label="Work" count={openCases} />
            </TabTrigger>
            <TabTrigger name="you" href="/you" asChild>
              <NavItem icon={UserRound} label="You" />
            </TabTrigger>
          </TabList>
          <Pressable
            onPress={() => router.push('/threads')}
            className="-mt-4 flex-row items-center gap-3 rounded-xl px-3 py-2.5 web:hover:bg-tab-card"
          >
            <MessageSquare size={18} color="#A3A3A3" />
            <Text className="flex-1 text-[15px] text-muted">Threads</Text>
          </Pressable>
          <Text className="px-3 text-[11px] uppercase tracking-[1.5px] text-muted">You</Text>
          <View className="gap-1">
            {YOU_LINKS.map((l) => (
              <Pressable
                key={l.label}
                onPress={() => router.push(l.href)}
                className="flex-row items-center gap-3 rounded-xl px-3 py-2 web:hover:bg-tab-card"
              >
                <l.icon size={16} color="#A3A3A3" />
                <Text className="text-[14px] text-muted">{l.label}</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => openSite('/docs')}
              accessibilityRole="link"
              className="flex-row items-center gap-3 rounded-xl px-3 py-2 web:hover:bg-tab-card"
            >
              <BookOpen size={16} color="#A3A3A3" />
              <Text className="flex-1 text-[14px] text-muted">Docs</Text>
              <ArrowUpRight size={13} color="#A3A3A3" />
            </Pressable>
          </View>
          {accounts.length ? (
            <>
              <Text className="px-3 text-[11px] uppercase tracking-[1.5px] text-muted">
                Your apps
              </Text>
              <View className="gap-1">
                {accounts.map((a) => (
                  <Pressable
                    key={a.id}
                    onPress={() => router.push('/you/connections')}
                    className="flex-row items-center gap-3 rounded-xl px-3 py-1.5 web:hover:bg-tab-card"
                    accessibilityLabel={`${a.name}: ${a.state}`}
                  >
                    <LogoTile slug={a.logo} name={a.name} size={22} />
                    <Text className="flex-1 text-[13px] text-ink" numberOfLines={1}>
                      {a.name}
                    </Text>
                    <View
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        a.state === 'connected'
                          ? 'bg-success'
                          : a.state === 'error'
                            ? 'bg-orange'
                            : 'bg-line',
                      )}
                    />
                  </Pressable>
                ))}
                {linked.map((a) => (
                  <Pressable
                    key={a.slug}
                    onPress={() => router.push('/you/apps')}
                    className="flex-row items-center gap-3 rounded-xl px-3 py-1.5 web:hover:bg-tab-card"
                    accessibilityLabel={`${a.name}: ${a.status}`}
                  >
                    <LogoTile slug={a.slug} name={a.name} uri={a.logo} size={22} />
                    <Text className="flex-1 text-[13px] text-ink" numberOfLines={1}>
                      {a.name}
                    </Text>
                    <View
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        a.status === 'active' ? 'bg-success' : 'bg-orange',
                      )}
                    />
                  </Pressable>
                ))}
                <Pressable
                  onPress={() => router.push('/you/apps')}
                  className="flex-row items-center gap-3 rounded-xl px-3 py-1.5 web:hover:bg-tab-card"
                  accessibilityRole="link"
                  accessibilityLabel="Add an app"
                >
                  <View className="h-[22px] w-[22px] items-center justify-center rounded-tile border border-dashed border-line">
                    <Plus size={13} color="#A3A3A3" />
                  </View>
                  <Text className="flex-1 text-[13px] text-muted">Add an app</Text>
                </Pressable>
              </View>
            </>
          ) : null}
        </View>
      )}
      <View className="flex-1 bg-canvas">
        {narrow ? <GetAppNudge narrow /> : null}
        {narrow ? (
          <View className="h-14 flex-row items-center justify-between border-b border-line bg-surface px-4">
            <View className="flex-row items-center gap-2.5">
              <Mark size={28} />
              <Text className="font-sans-semibold text-[17px] text-ink">Rusuban</Text>
            </View>
            <View className="flex-row items-center gap-2">
              <Pressable
                onPress={() => router.push('/threads')}
                accessibilityLabel="Threads"
                className="h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas"
              >
                <MessageSquare size={16} color="#A3A3A3" />
              </Pressable>
              <Pressable
                onPress={() => router.push('/search')}
                accessibilityLabel="Search"
                className="h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas"
              >
                <Search size={16} color="#A3A3A3" />
              </Pressable>
              <TrialPill />
              <AgentPill state="awake" />
            </View>
          </View>
        ) : (
          <View className="h-16 flex-row items-center justify-between border-b border-line bg-surface px-8">
            <Text className="text-[14px] text-muted">{today()}</Text>
            <View className="flex-row items-center gap-3">
              <Pressable
                onPress={() => router.push('/search')}
                accessibilityLabel="Search"
                className="w-[280px] flex-row items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2 web:hover:border-muted"
              >
                <Search size={15} color="#A3A3A3" />
                <Text className="flex-1 text-[13px] text-muted">Search</Text>
                <Text className="rounded-md bg-tab-card px-1.5 py-0.5 text-[11px] text-muted">
                  ⌘K
                </Text>
              </Pressable>
              <TrialPill />
              <AgentPill state="awake" />
            </View>
          </View>
        )}
        <DottedCanvas>
          <TabSlot style={{ flex: 1 }} />
        </DottedCanvas>
        {narrow ? null : <GetAppNudge narrow={false} />}
      </View>
    </Tabs>
  );
}

type NavItemProps = TabTriggerSlotProps & { icon: typeof Home; label: string; count?: number };

/** React 19: the ref TabTrigger passes (asChild) arrives as an ordinary prop and is spread on. */
function NavItem({ icon: Icon, label, count, isFocused, ref, ...props }: NavItemProps) {
  return (
    // expo-router types the slot ref against the older View type; the element is the same.
    <Pressable
      ref={ref as never}
      {...props}
      className={cn(
        'flex-row items-center gap-3 rounded-xl px-3 py-2.5',
        isFocused && 'bg-tab-card',
      )}
    >
      <Icon size={18} color={isFocused ? '#097BFF' : '#A3A3A3'} />
      <Text
        className={cn('flex-1 text-[15px]', isFocused ? 'font-sans-medium text-ink' : 'text-muted')}
      >
        {label}
      </Text>
      {count ? (
        <View className="min-w-[22px] items-center rounded-md bg-primary px-1.5 py-0.5">
          <Text className="font-sans-medium text-[12px] text-primary-ink">{count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** A bottom tab on a phone browser: icon over label, with the waiting count as a badge. */
function BottomItem({ icon: Icon, label, count, isFocused, ref, ...props }: NavItemProps) {
  return (
    <Pressable
      ref={ref as never}
      {...props}
      // The trigger passes a row style of its own; each tab is a column (icon over label).
      style={[
        props.style as never,
        { flex: 1, flexDirection: 'column', alignItems: 'center', gap: 2, paddingVertical: 6 },
      ]}
    >
      <View>
        <Icon size={21} color={isFocused ? '#097BFF' : '#A3A3A3'} />
        {count ? (
          <View className="absolute -right-2.5 -top-1.5 min-w-[17px] items-center rounded-full bg-primary px-1">
            <Text className="font-sans-medium text-[10px] text-primary-ink">{count}</Text>
          </View>
        ) : null}
      </View>
      <Text
        className={cn('text-[11px]', isFocused ? 'font-sans-medium text-primary' : 'text-muted')}
      >
        {label}
      </Text>
    </Pressable>
  );
}
