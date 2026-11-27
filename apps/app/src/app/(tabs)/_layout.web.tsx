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
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { AgentPill } from '@/components/agent-pill';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { DesktopBridge } from '@/components/desktop-bridge';
import { GetAppNudge } from '@/components/get-app';
import { LogoTile } from '@/components/logo-tile';
import { TrialGate, TrialPill } from '@/components/trial';
import { Text } from '@/components/ui/text';
import { SidebarExtras, TopBar } from '@/components/web-shell';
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
      {/*
        The navigator only registers tabs declared directly under it. The visible triggers sit
        inside the sidebar's layout, so without this list no tab is declared and no click moves.
      */}
      <TabList style={{ display: 'none' }}>
        <TabTrigger name="index" href="/" />
        <TabTrigger name="inbox" href="/inbox" />
        <TabTrigger name="approvals" href="/approvals" />
        <TabTrigger name="jobs" href="/jobs" />
        <TabTrigger name="you" href="/you" />
      </TabList>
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
        <View className="w-[248px] border-r border-line bg-surface">
          <ScrollView
            className="flex-1"
            contentContainerClassName="gap-6 px-4 py-6"
            showsVerticalScrollIndicator={false}
          >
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
            <SidebarExtras />
          </ScrollView>
          {/* Docked under the sidebar, so it never covers the page (a composer's send button). */}
          <GetAppNudge narrow={false} />
        </View>
      )}
      <View className="flex-1 bg-canvas">
        {narrow ? <GetAppNudge narrow /> : null}
        <TopBar narrow={narrow} />
        <DottedCanvas>
          <TabSlot style={{ flex: 1 }} />
        </DottedCanvas>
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
        'flex-row items-center gap-3 rounded-xl px-3 py-2.5 web:transition-colors web:hover:bg-nav-hover',
        isFocused && 'bg-primary/10 web:hover:bg-primary/15',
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
