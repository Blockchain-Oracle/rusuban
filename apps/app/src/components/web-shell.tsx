import { useQuery } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { type Href, router, usePathname } from 'expo-router';
import {
  ArrowUpRight,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronLeft,
  Hash,
  Home,
  Inbox,
  MessageSquare,
  Plus,
  Search,
  Trash2,
  UserRound,
} from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { AgentPill } from '@/components/agent-pill';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { ConnectSheet, type ConnectTarget } from '@/components/connect-sheet';
import { DeleteThreadSheet } from '@/components/delete-thread';
import { GetAppNudge } from '@/components/get-app';
import { LogoTile } from '@/components/logo-tile';
import { TrialPill } from '@/components/trial';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { usePendingApprovals } from '@/lib/approvals';
import { useApps } from '@/lib/apps';
import { cn } from '@/lib/cn';
import { today } from '@/lib/format';
import { useNeedsYou } from '@/lib/items';
import { useMoney } from '@/lib/money';
import { useAgent } from '@/lib/session';
import { openSite } from '@/lib/site';
import { accountApps, useConnections } from '@/lib/you';

/**
 * The web app's frame, shared by the tab screens and the pages that open on their own (Threads,
 * a chat): the sidebar and the top bar are the same everywhere, so nobody lands on a page with
 * no way around. In the Mac app there is no browser toolbar at all, which is why this matters.
 */

/** Below this width (a phone browser) the sidebar gives way to a top bar and bottom tabs. */
export const NARROW = 820;

/** Under the main nav: Threads, the You shortcuts, Docs, and your apps with their state. */

/** How many recent threads the sidebar lists under Threads (the rest are a click away). */
const SIDEBAR_THREADS = 6;

export function SidebarExtras() {
  const path = usePathname();
  const onThreads = path === '/threads';
  const agent = useAgent();
  const threads = useQuery({
    queryKey: ['conversations'],
    queryFn: () =>
      api<{ items: { id: string; title: string | null; updatedAt: number }[] }>(
        agent,
        '/api/conversations',
      ),
  });
  const [connecting, setConnecting] = useState<ConnectTarget | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [hoveredThread, setHoveredThread] = useState<string | null>(null);
  const [deletingThread, setDeletingThread] = useState<{ id: string; title: string | null } | null>(
    null,
  );
  const recent = (threads.data?.items ?? [])
    .filter((c) => c.id !== 'agent')
    .slice(0, SIDEBAR_THREADS);
  // Your apps: what is connected, each once. Accounts not connected yet are suggestions on the
  // Apps page, not sidebar rows.
  const allAccounts = (useConnections().data?.items ?? []).filter((c) => c.group === 'accounts');
  const accounts = allAccounts.filter((c) => c.state !== 'missing');
  // Apps connected from the catalogue sit beside the built-in accounts, each once: Gmail
  // connected under Apps is the Gmail account above, not a second Gmail.
  const asAccount = accountApps(allAccounts);
  const linked = (useApps().data?.items ?? []).filter(
    (a) => a.status !== 'removed' && !asAccount.has(a.slug),
  );
  return (
    <>
      <Pressable
        onPress={() => router.navigate('/threads')}
        accessibilityRole="link"
        className={cn(
          '-mt-4 flex-row items-center gap-3 rounded-xl px-3 py-2.5 web:transition-colors web:hover:bg-nav-hover',
          onThreads && 'bg-primary/10',
        )}
      >
        <MessageSquare size={18} color={onThreads ? '#097BFF' : '#A3A3A3'} />
        <Text
          className={cn(
            'flex-1 text-[15px]',
            onThreads ? 'font-sans-medium text-ink' : 'text-muted',
          )}
        >
          Threads
        </Text>
        <Pressable
          onPress={() => router.push(`/chat/${randomUUID()}`)}
          accessibilityRole="button"
          accessibilityLabel="New thread"
          hitSlop={6}
          className="h-6 w-6 items-center justify-center rounded-md web:hover:bg-tab-card"
        >
          <Plus size={14} color="#A3A3A3" />
        </Pressable>
      </Pressable>
      {recent.length ? (
        // Each conversation kept apart, one click away, the open one marked.
        <View className="-mt-5 gap-0.5 pl-6">
          {recent.map((c) => {
            const on = path === `/chat/${c.id}`;
            return (
              <Pressable
                key={c.id}
                onPress={() => router.navigate(`/chat/${c.id}`)}
                onHoverIn={() => setHoveredThread(c.id)}
                onHoverOut={() => setHoveredThread(null)}
                accessibilityRole="link"
                className={cn(
                  'flex-row items-center gap-2 rounded-lg px-3 py-1.5 web:transition-colors web:hover:bg-nav-hover',
                  on && 'bg-primary/10',
                )}
              >
                <Hash size={13} color={on ? '#097BFF' : '#A3A3A3'} />
                <Text
                  className={cn('flex-1 text-[13.5px]', on ? 'text-ink' : 'text-muted')}
                  numberOfLines={1}
                >
                  {c.title ?? 'New thread'}
                </Text>
                {hoveredThread === c.id ? (
                  <Pressable
                    onPress={() => setDeletingThread({ id: c.id, title: c.title })}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${c.title ?? 'this thread'}`}
                    hitSlop={6}
                    className="rounded-md p-0.5 web:hover:bg-danger/15"
                  >
                    <Trash2 size={13} color="#FF4A2A" />
                  </Pressable>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <Pressable
        onPress={() => router.push(`/chat/${randomUUID()}`)}
        accessibilityRole="button"
        className="-mt-5 flex-row items-center gap-2 rounded-lg px-3 py-1.5 pl-9 web:transition-colors web:hover:bg-nav-hover"
      >
        <Plus size={13} color="#A3A3A3" />
        <Text className="text-[13.5px] text-muted">New thread</Text>
      </Pressable>
      <View className="gap-1">
        <Pressable
          onPress={() => openSite('/docs')}
          accessibilityRole="link"
          className="flex-row items-center gap-3 rounded-xl px-3 py-2 web:transition-colors web:hover:bg-nav-hover"
        >
          <BookOpen size={16} color="#A3A3A3" />
          <Text className="flex-1 text-[14px] text-muted">Docs</Text>
          <ArrowUpRight size={13} color="#A3A3A3" />
        </Pressable>
      </View>
      {accounts.length || linked.length ? (
        <>
          <Text className="px-3 text-[11px] uppercase tracking-[1.5px] text-muted">Your apps</Text>
          <View className="gap-1">
            {accounts.map((a) => (
              <Pressable
                key={a.id}
                // Not connected yet: the row connects it, right here.
                onPress={() =>
                  a.connectApp
                    ? setConnecting({ slug: a.connectApp, name: a.name })
                    : router.push('/you/apps')
                }
                onHoverIn={() => setHovered(a.id)}
                onHoverOut={() => setHovered(null)}
                className="flex-row items-center gap-3 rounded-xl px-3 py-1.5 web:transition-colors web:hover:bg-nav-hover"
                accessibilityLabel={a.connectApp ? `Connect ${a.name}` : `${a.name}: ${a.state}`}
              >
                <LogoTile slug={a.logo} name={a.name} size={22} />
                <Text className="flex-1 text-[13px] text-ink" numberOfLines={1}>
                  {a.name}
                </Text>
                {a.connectApp && hovered === a.id ? (
                  <Text className="text-[12px] text-primary">Connect</Text>
                ) : null}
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
                className="flex-row items-center gap-3 rounded-xl px-3 py-1.5 web:transition-colors web:hover:bg-nav-hover"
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
              className="flex-row items-center gap-3 rounded-xl px-3 py-1.5 web:transition-colors web:hover:bg-nav-hover"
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
      <ConnectSheet target={connecting} onClose={() => setConnecting(null)} />
      <DeleteThreadSheet
        thread={deletingThread}
        onClose={() => setDeletingThread(null)}
        onDeleted={() => {
          if (deletingThread && path === `/chat/${deletingThread.id}`) router.replace('/');
          setDeletingThread(null);
        }}
      />
    </>
  );
}

/** The bar above the content: date, search and the agent's state (a compact one on phones). */
export function TopBar({
  narrow,
  back,
  action,
}: {
  narrow: boolean;
  /** A page off the tabs (a thread, Threads): its way back, where the date or mark would be. */
  back?: { label: string; href: Href };
  /** This page's own control (a thread's Delete), at the top right. */
  action?: ReactNode;
}) {
  const { width } = useWindowDimensions();
  return (
    <>
      {narrow ? (
        // Everything fits a 360-pt phone: the wordmark gives way first, the pills stay compact.
        <View className="h-14 flex-row items-center justify-between gap-2 border-b border-line bg-surface px-4">
          <View
            className={cn(
              'flex-row items-center gap-2.5',
              back ? 'shrink-0' : 'shrink overflow-hidden',
            )}
          >
            {back ? (
              <BackLink label={back.label} href={back.href} />
            ) : (
              <>
                <Mark size={28} />
                {width >= 420 ? (
                  <Text className="font-sans-semibold text-[17px] text-ink">Rusuban</Text>
                ) : null}
              </>
            )}
          </View>
          <View className="flex-row items-center gap-2">
            {action}
            {/* A page with Back is Threads or a thread: Back already leads there. */}
            {back ? null : (
              <Pressable
                onPress={() => router.push('/threads')}
                accessibilityLabel="Threads"
                className="h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas"
              >
                <MessageSquare size={16} color="#A3A3A3" />
              </Pressable>
            )}
            <Pressable
              onPress={() => router.push('/search')}
              accessibilityLabel="Search"
              className="h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas"
            >
              <Search size={16} color="#A3A3A3" />
            </Pressable>
            <TrialPill compact />
            <AgentPill state="awake" compact />
          </View>
        </View>
      ) : (
        <View className="h-16 flex-row items-center justify-between border-b border-line bg-surface px-8">
          {back ? (
            <BackLink label={back.label} href={back.href} />
          ) : (
            <Text className="text-[14px] text-muted">{today()}</Text>
          )}
          <View className="flex-row items-center gap-3">
            {action}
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
    </>
  );
}

function BackLink({ label, href }: { label: string; href: Href }) {
  return (
    <Pressable
      onPress={() => (router.canGoBack() ? router.back() : router.replace(href))}
      accessibilityRole="link"
      accessibilityLabel={`Back to ${label}`}
      className="-ml-2 flex-row items-center gap-1 rounded-xl py-1.5 pl-1 pr-2.5 active:opacity-60 web:hover:bg-nav-hover"
    >
      <ChevronLeft size={18} color="#A3A3A3" />
      <Text className="text-[14px] text-muted" numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const PRIMARY: { href: Href; match: (p: string) => boolean; label: string; icon: typeof Home }[] = [
  { href: '/', match: (p) => p === '/', label: 'Home', icon: Home },
  { href: '/inbox', match: (p) => p.startsWith('/inbox'), label: 'Inbox', icon: Inbox },
  {
    href: '/approvals',
    match: (p) => p.startsWith('/approvals'),
    label: 'Approvals',
    icon: CheckCircle2,
  },
  { href: '/jobs', match: (p) => p.startsWith('/jobs'), label: 'Work', icon: Briefcase },
  { href: '/you', match: (p) => p.startsWith('/you'), label: 'You', icon: UserRound },
];

/**
 * A page outside the tabs (Threads, a chat) inside the same frame: the full sidebar on a wide
 * screen, and on a phone browser a top bar whose first control goes back.
 */
export function WebFrame({
  children,
  back,
  action,
}: {
  children: ReactNode;
  back: { label: string; href: Href };
  action?: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const path = usePathname();
  const pending = usePendingApprovals().data?.items.length ?? 0;
  const needs = useNeedsYou().data?.items.length ?? 0;
  const openCases = useMoney().data?.openCount ?? 0;
  const counts: Record<string, number> = {
    '/inbox': needs,
    '/approvals': pending,
    '/jobs': openCases,
  };
  const narrow = width < NARROW;
  return (
    <View style={{ flex: 1, flexDirection: 'row' }}>
      {narrow ? null : (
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
            <View className="gap-1">
              {PRIMARY.map((n) => {
                const on = n.match(path);
                const count = counts[n.href as string];
                return (
                  <Pressable
                    key={n.label}
                    // A section opens at its own page: You is the You page, not the last sub-page
                    // (Activity) it was left on.
                    onPress={() =>
                      path !== n.href && path.startsWith(`${n.href as string}/`)
                        ? router.replace(n.href)
                        : router.navigate(n.href)
                    }
                    accessibilityRole="link"
                    className={cn(
                      'flex-row items-center gap-3 rounded-xl px-3 py-2.5 web:transition-colors web:hover:bg-nav-hover',
                      on && 'bg-primary/10',
                    )}
                  >
                    <n.icon size={18} color={on ? '#097BFF' : '#A3A3A3'} />
                    <Text
                      className={cn(
                        'flex-1 text-[15px]',
                        on ? 'font-sans-medium text-ink' : 'text-muted',
                      )}
                    >
                      {n.label}
                    </Text>
                    {count ? (
                      <View className="min-w-[22px] items-center rounded-md bg-primary px-1.5 py-0.5">
                        <Text className="font-sans-medium text-[12px] text-primary-ink">
                          {count}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
            <SidebarExtras />
          </ScrollView>
          {/* Docked under the sidebar, so it never covers the page (a composer's send button). */}
          <GetAppNudge narrow={false} />
        </View>
      )}
      <View className="flex-1 bg-canvas">
        <TopBar narrow={narrow} back={back} action={action} />
        <DottedCanvas>{children}</DottedCanvas>
      </View>
    </View>
  );
}
