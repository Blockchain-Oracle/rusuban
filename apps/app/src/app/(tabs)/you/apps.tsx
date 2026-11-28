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
import { ConnectSheet, type ConnectTarget } from '@/components/connect-sheet';
import { ConnectionRow } from '@/components/connection-row';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { Loading, Note, Page, Pill } from '@/components/you-ui';
import { ApiError } from '@/lib/api';
import { APP_NAMES } from '@/lib/app-logos';
import {
  type CatalogApp,
  type LinkedApp,
  REFUSED,
  signInOpener,
  useAppAction,
  useApps,
  useCatalog,
} from '@/lib/apps';
import { useWorkspace } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { accountApps, useConnections } from '@/lib/you';

/**
 * You → Apps: connect any app from Composio's catalogue in one tap. A connected app is three
 * things: your agent can read it, it can propose changes there (each waits for your OK), and
 * what's new in it shows up like mail does. Disconnecting deletes the account and forgets.
 */
export default function AppsScreen() {
  const mine = useApps();
  // Opened from a "Connect Notion" chip in chat: already searched for it. From a condition's fix
  // ("Google Drive needs signing in again · Reconnect"): that app's sheet opens straight away.
  const { q, connect, reconnect } = useLocalSearchParams<{
    q?: string;
    connect?: string;
    reconnect?: string;
  }>();
  const [query, setQuery] = useState(typeof q === 'string' ? q : '');
  const search = useDebounced(query.trim(), 300);
  const [category, setCategory] = useState<string | null>(null);
  const catalog = useCatalog(search, search ? null : category);
  // The app being connected: a sheet explains it, opens its sign-in and waits for it.
  const [target, setTarget] = useState<ConnectTarget | null>(null);
  const { width } = useWindowDimensions();
  const cols = width >= 760 ? 2 : 1;
  const ws = useWorkspace().data;

  // Your accounts (Gmail, Calendar, Drive, Slack, Box, GitHub) and catalogue apps are one list:
  // every account once, whichever way it was connected; accounts not connected are suggestions.
  const accounts = (useConnections().data?.items ?? []).filter((c) => c.group === 'accounts');
  const asAccount = accountApps(accounts);
  const connectedAccounts = accounts.filter((c) => c.state !== 'missing');
  const suggested = accounts.filter((c) => c.state === 'missing');
  const [openAccount, setOpenAccount] = useState<string | null>(null);
  const allLinked = (mine.data?.items ?? []).filter((a) => a.status !== 'removed');
  const linked = allLinked.filter((a) => !asAccount.has(a.slug));
  const active = allLinked.filter((a) => a.status === 'active').length;
  const limit = mine.data?.limit ?? 0;
  // Every account once: Gmail, Calendar, Drive… already have their row above (connected or
  // suggested), so the catalogue below doesn't list them again.
  const rows = useMemo(
    () => (catalog.data?.pages.flatMap((p) => p.items) ?? []).filter((r) => !asAccount.has(r.slug)),
    [catalog.data, asAccount],
  );

  const asked =
    typeof reconnect === 'string' ? reconnect : typeof connect === 'string' ? connect : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: open once per link
  useEffect(() => {
    if (!asked || !/^[a-z0-9_]{2,60}$/.test(asked)) return;
    setTarget({
      slug: asked,
      name: APP_NAMES.get(asked) ?? asked.charAt(0).toUpperCase() + asked.slice(1),
      reconnect: asked === reconnect,
    });
  }, [asked]);

  const start = (app: CatalogApp | LinkedApp) =>
    setTarget({
      slug: app.slug,
      name: app.name,
      logo: app.logo,
      auth: 'auth' in app ? app.auth : undefined,
    });

  return (
    <Page muted="Apps," title="one tap to connect" width={1000}>
      <Note>
        Connect an app and your agent can read it, propose changes there (each one waits for your
        OK), and tell you what's new in it, the way it does with your mail.
      </Note>

      {connectedAccounts.length || linked.length ? (
        <View className="gap-2">
          <View className="flex-row items-baseline justify-between px-1">
            <Text className="text-[12px] uppercase tracking-[1.2px] text-muted">Your apps</Text>
            <Text className="text-[12px] text-muted">
              {active} of {limit}
              {ws?.kind === 'trial' ? ' on a trial' : ''}
            </Text>
          </View>
          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            {connectedAccounts.map((c) => (
              <ConnectionRow
                key={c.id}
                c={c}
                open={openAccount === c.id}
                onPress={() => setOpenAccount(openAccount === c.id ? null : c.id)}
                onConnect={(slug) => setTarget({ slug, name: c.name })}
              />
            ))}
            {linked.map((a) => (
              <MineRow key={a.slug} app={a} onRetry={() => start(a)} />
            ))}
          </View>
        </View>
      ) : null}

      {suggested.length ? (
        <View className="gap-2">
          <Text className="px-1 text-[12px] uppercase tracking-[1.2px] text-muted">
            Suggested for you
          </Text>
          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            {suggested.map((c) => (
              <ConnectionRow
                key={c.id}
                c={c}
                open={openAccount === c.id}
                onPress={() => setOpenAccount(openAccount === c.id ? null : c.id)}
                onConnect={(slug) => setTarget({ slug, name: c.name })}
              />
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
            <AppCard app={app} onConnect={() => start(app)} />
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
      <ConnectSheet target={target} onClose={() => setTarget(null)} />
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
function AppCard({ app, onConnect }: { app: CatalogApp; onConnect: () => void }) {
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
        <CardAction app={app} onConnect={onConnect} />
      </View>
      {app.description ? (
        <Text className="text-[13px] leading-5 text-muted" numberOfLines={2}>
          {app.description}
        </Text>
      ) : null}
    </View>
  );
}

function CardAction({ app, onConnect }: { app: CatalogApp; onConnect: () => void }) {
  if (app.state === 'connected' || app.state === 'built_in' || app.state === 'via_sprites')
    return (
      <View className="flex-row items-center gap-1 rounded-full bg-success/15 px-2.5 py-1">
        <Check size={12} color="#2BB673" />
        <Text className="text-[12px] text-success">
          {app.state === 'via_sprites' ? 'Via Sprites' : 'Connected'}
        </Text>
      </View>
    );
  if (app.state === 'linking')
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
      accessibilityRole="button"
      accessibilityLabel={`Connect ${app.name}`}
      className={cn(
        'flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-80',
        app.state === 'failed' ? 'bg-orange/15' : 'bg-primary web:hover:bg-primary/90',
      )}
    >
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
