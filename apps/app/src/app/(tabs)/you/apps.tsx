import { useLocalSearchParams } from 'expo-router';
import {
  Check,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Search,
  TriangleAlert,
  Unplug,
  X,
} from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, useWindowDimensions, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { Loading, Note, Page, Pill } from '@/components/you-ui';
import { ApiError } from '@/lib/api';
import {
  type CatalogApp,
  type LinkedApp,
  REFUSED,
  signInOpener,
  useAppAction,
  useAppStatus,
  useApps,
  useCatalog,
  useConnectApp,
} from '@/lib/apps';
import { useWorkspace } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';

/**
 * You → Apps: connect any app from Composio's catalogue in one tap. A connected app is three
 * things: your agent can read it, it can propose changes there (each waits for your OK), and
 * what's new in it shows up like mail does. Disconnecting deletes the account and forgets.
 */
export default function AppsScreen() {
  const mine = useApps();
  // Opened from a "Connect Notion" chip in chat: already searched for it.
  const { q } = useLocalSearchParams<{ q?: string }>();
  const [query, setQuery] = useState(typeof q === 'string' ? q : '');
  const search = useDebounced(query.trim(), 300);
  const [category, setCategory] = useState<string | null>(null);
  const catalog = useCatalog(search, search ? null : category);
  const connect = useConnectApp();
  const [problem, setProblem] = useState<{ slug: string; text: string } | null>(null);
  const [watching, setWatching] = useState<string | null>(null);
  const status = useAppStatus(watching);
  const { width } = useWindowDimensions();
  const cols = width >= 760 ? 2 : 1;
  const ws = useWorkspace().data;

  const linked = (mine.data?.items ?? []).filter((a) => a.status !== 'removed');
  const active = linked.filter((a) => a.status === 'active').length;
  const limit = mine.data?.limit ?? 0;
  const rows = useMemo(() => catalog.data?.pages.flatMap((p) => p.items) ?? [], [catalog.data]);

  // Stop watching once the sign-in finished (or failed); the list refreshes on its own.
  useEffect(() => {
    if (status.data && status.data.status !== 'linking') setWatching(null);
  }, [status.data]);

  const start = (app: CatalogApp | LinkedApp) => {
    setProblem(null);
    const opener = signInOpener();
    connect.mutate(app.slug, {
      onSuccess: (r) => {
        if (r.app.status === 'linking' && r.app.redirectUrl) {
          opener.go(r.app.redirectUrl);
          setWatching(app.slug);
        } else opener.close();
      },
      onError: (e) => {
        opener.close();
        const code = e instanceof ApiError ? e.code : 'error';
        setProblem({
          slug: app.slug,
          text: REFUSED[code] ?? 'Couldn’t start connecting. Try again.',
        });
      },
    });
  };

  return (
    <Page muted="Apps," title="one tap to connect" width={1000}>
      <Note>
        Connect an app and your agent can read it, propose changes there (each one waits for your
        OK), and tell you what's new in it, the way it does with your mail.
      </Note>

      {linked.length ? (
        <View className="gap-2">
          <View className="flex-row items-baseline justify-between px-1">
            <Text className="text-[12px] uppercase tracking-[1.2px] text-muted">Your apps</Text>
            <Text className="text-[12px] text-muted">
              {active} of {limit}
              {ws?.kind === 'trial' ? ' on a trial' : ''}
            </Text>
          </View>
          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            {linked.map((a) => (
              <MineRow key={a.slug} app={a} onRetry={() => start(a)} />
            ))}
          </View>
        </View>
      ) : null}

      <View className="gap-3">
        <View className="flex-row items-center gap-2.5 rounded-full border border-line bg-surface px-4">
          <Search size={16} color="#A3A3A3" />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search 1,000+ apps"
            placeholderTextColor="#A3A3A3"
            accessibilityLabel="Search apps"
            autoCapitalize="none"
            autoCorrect={false}
            className="flex-1 py-3 text-[15px] text-ink"
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} accessibilityLabel="Clear search" hitSlop={8}>
              <X size={16} color="#A3A3A3" />
            </Pressable>
          ) : null}
        </View>
        {!search ? (
          <View className="flex-row flex-wrap gap-2">
            <Pill label="Popular" active={category === null} onPress={() => setCategory(null)} />
            {(mine.data?.categories ?? []).map((c) => (
              <Pill
                key={c.id}
                label={c.name}
                active={category === c.id}
                onPress={() => setCategory(category === c.id ? null : c.id)}
              />
            ))}
          </View>
        ) : null}
      </View>

      {catalog.isLoading ? <Loading /> : null}
      {catalog.isError ? (
        <Note>
          {catalog.error instanceof ApiError && REFUSED[catalog.error.code]
            ? REFUSED[catalog.error.code]
            : 'The catalogue didn’t load. Try again in a moment.'}
        </Note>
      ) : null}
      {!catalog.isLoading && !catalog.isError && rows.length === 0 ? (
        <Note>Nothing matches “{search}”. Try the app’s plain name.</Note>
      ) : null}

      <View className="flex-row flex-wrap gap-3">
        {rows.map((app) => (
          <View
            key={app.slug}
            style={{ width: cols === 2 ? '48.8%' : '100%', flexGrow: cols === 2 ? 0 : 1 }}
          >
            <AppCard
              app={app}
              busy={connect.isPending && connect.variables === app.slug}
              blocked={connect.isPending}
              waiting={watching === app.slug}
              problem={problem?.slug === app.slug ? problem.text : null}
              onConnect={() => start(app)}
            />
          </View>
        ))}
      </View>

      {catalog.hasNextPage ? (
        <Pressable
          onPress={() => void catalog.fetchNextPage()}
          disabled={catalog.isFetchingNextPage}
          className="items-center rounded-full border border-line bg-surface py-3 active:opacity-80"
          accessibilityRole="button"
        >
          <Text className="text-[14px] text-primary">
            {catalog.isFetchingNextPage ? 'Loading…' : 'Show more apps'}
          </Text>
        </Pressable>
      ) : null}
    </Page>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** One catalogue card: logo, name, what it is, and the one thing you can do with it now. */
function AppCard({
  app,
  busy,
  blocked,
  waiting,
  problem,
  onConnect,
}: {
  app: CatalogApp;
  busy: boolean;
  /** Another app is starting its sign-in: one at a time, so each tab gets its own page. */
  blocked: boolean;
  waiting: boolean;
  problem: string | null;
  onConnect: () => void;
}) {
  return (
    <View className="min-h-[118px] gap-2.5 rounded-card border border-line bg-surface p-4">
      <View className="flex-row items-center gap-3">
        <LogoTile slug={app.slug} name={app.name} uri={app.logo} size={40} />
        <View className="flex-1">
          <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
            {app.name}
          </Text>
          <Text className="text-[12px] text-muted" numberOfLines={1}>
            {app.categories
              .slice(0, 2)
              .map((c) =>
                /^(crm|ai|hr|seo|sms)$/i.test(c)
                  ? c.toUpperCase()
                  : c.charAt(0).toUpperCase() + c.slice(1),
              )
              .join(' · ') || `${app.tools} tools`}
          </Text>
        </View>
        <CardAction
          app={app}
          busy={busy}
          blocked={blocked}
          waiting={waiting}
          onConnect={onConnect}
        />
      </View>
      {app.description ? (
        <Text className="text-[13px] leading-5 text-muted" numberOfLines={2}>
          {app.description}
        </Text>
      ) : null}
      {problem ? <Text className="text-[13px] leading-5 text-orange">{problem}</Text> : null}
    </View>
  );
}

function CardAction({
  app,
  busy,
  blocked,
  waiting,
  onConnect,
}: {
  app: CatalogApp;
  busy: boolean;
  blocked: boolean;
  waiting: boolean;
  onConnect: () => void;
}) {
  if (app.state === 'connected' || app.state === 'built_in' || app.state === 'via_sprites')
    return (
      <View className="flex-row items-center gap-1 rounded-full bg-success/15 px-2.5 py-1">
        <Check size={12} color="#2BB673" />
        <Text className="text-[12px] text-success">
          {app.state === 'via_sprites' ? 'Via Sprites' : 'Connected'}
        </Text>
      </View>
    );
  if (app.state === 'linking' || waiting)
    return (
      <View className="flex-row items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1">
        <ActivityIndicator size="small" color="#097BFF" />
        <Text className="text-[12px] text-primary">Signing in…</Text>
      </View>
    );
  if (app.state === 'needs_key' || app.state === 'needs_own_app')
    return (
      <Text className="max-w-[110px] text-right text-[12px] leading-4 text-muted">
        {app.state === 'needs_key' ? 'Needs its own key' : 'Needs its own setup'}
      </Text>
    );
  return (
    <Pressable
      onPress={onConnect}
      disabled={busy || blocked}
      accessibilityRole="button"
      accessibilityLabel={`Connect ${app.name}`}
      className={cn(
        'flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-80',
        app.state === 'failed' ? 'bg-orange/15' : 'bg-primary',
        (busy || blocked) && 'opacity-60',
      )}
    >
      {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
      <Text
        className={cn(
          'font-sans-medium text-[13px]',
          app.state === 'failed' ? 'text-orange' : 'text-white',
        )}
      >
        {app.state === 'failed' ? 'Try again' : 'Connect'}
      </Text>
    </Pressable>
  );
}

/** A connected (or connecting) app: what it's doing for you, and Check now / Disconnect. */
function MineRow({ app, onRetry }: { app: LinkedApp; onRetry: () => void }) {
  const act = useAppAction();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const busy = (a: string) => act.isPending && act.variables?.action === a;

  const line =
    app.status === 'active'
      ? app.feed?.none
        ? 'Ready to read and act · nothing to watch in this app'
        : app.feed?.error
          ? 'Couldn’t check it last time'
          : `${app.feed?.watches ? `Watching: ${app.feed.watches.toLowerCase()}` : 'Ready'}${
              app.feed?.lastAt ? ` · checked ${timeAgo(app.feed.lastAt)}` : ''
            }${app.items ? ` · ${app.items} item${app.items === 1 ? '' : 's'}` : ''}`
      : app.status === 'linking'
        ? 'Waiting for you to finish signing in'
        : (app.statusReason ?? 'The sign-in didn’t finish');

  return (
    <View className="rounded-tile">
      <Pressable
        onPress={() => setOpen(!open)}
        className="flex-row items-center gap-3 rounded-tile px-2 py-2.5 active:bg-tab-card"
        accessibilityRole="button"
        accessibilityLabel={`${app.name}: ${line}`}
      >
        <LogoTile slug={app.slug} name={app.name} uri={app.logo} size={38} />
        <View className="flex-1 gap-0.5">
          <Text className="font-sans-medium text-[15px] text-ink">{app.name}</Text>
          <Text
            className={cn(
              'text-[13px] leading-5',
              app.status === 'active' && !app.feed?.error ? 'text-muted' : 'text-orange',
            )}
            numberOfLines={2}
          >
            {line}
          </Text>
        </View>
        {app.status === 'active' ? (
          <View className="flex-row items-center gap-1 rounded-full bg-success/15 px-2.5 py-1">
            <View className="h-1.5 w-1.5 rounded-full bg-success" />
            <Text className="text-[12px] text-success">Connected</Text>
          </View>
        ) : app.status === 'linking' ? (
          <LoaderCircle size={18} color="#097BFF" />
        ) : (
          <TriangleAlert size={18} color="#FC9C06" />
        )}
      </Pressable>

      {open || app.status !== 'active' ? (
        <View className="flex-row flex-wrap gap-2 px-2 pb-3 pl-[58px]">
          {app.status === 'linking' && app.redirectUrl ? (
            <Pill
              label="Open the sign-in again"
              icon={ExternalLink}
              onPress={() => signInOpener().go(app.redirectUrl as string)}
            />
          ) : null}
          {app.status === 'failed' || app.status === 'expired' ? (
            <Pill label="Try again" tone="primary" onPress={onRetry} />
          ) : null}
          {app.status === 'active' ? (
            <Pill
              label={busy('check') ? 'Checking…' : 'Check now'}
              icon={RefreshCw}
              onPress={() => act.mutate({ slug: app.slug, action: 'check' })}
            />
          ) : null}
          {app.status === 'active' ? (
            <Pill
              label={
                busy('disconnect')
                  ? 'Disconnecting…'
                  : confirm
                    ? `Tap again: delete the account and forget ${app.items} item${app.items === 1 ? '' : 's'}`
                    : 'Disconnect and forget'
              }
              icon={Unplug}
              tone="danger"
              onPress={() => {
                if (!confirm) return setConfirm(true);
                act.mutate({ slug: app.slug, action: 'disconnect' });
              }}
            />
          ) : (
            <Pill
              label={busy('cancel') ? 'Removing…' : 'Remove'}
              icon={X}
              onPress={() => act.mutate({ slug: app.slug, action: 'cancel' })}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}
