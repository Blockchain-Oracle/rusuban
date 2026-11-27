import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  LayoutGrid,
  Plug,
  RefreshCw,
  Unplug,
} from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { ConnectSheet, type ConnectTarget } from '@/components/connect-sheet';
import { LogoTile } from '@/components/logo-tile';
import { MONO } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { Loading, Note, Page, Pill } from '@/components/you-ui';
import { useAppAction } from '@/lib/apps';
import { cn } from '@/lib/cn';
import { timeAgo } from '@/lib/format';
import { queryClient } from '@/lib/query';
import { SITE_URL } from '@/lib/site';
import { type Connection, useConnectionAction, useConnections } from '@/lib/you';

const GROUPS: { id: Connection['group']; title: string }[] = [
  { id: 'accounts', title: 'Your accounts' },
  { id: 'brain', title: 'Brain and memory' },
  { id: 'tools', title: 'Tools' },
];

const STATE: Record<Connection['state'], { label: string; cls: string }> = {
  connected: { label: 'Connected', cls: 'bg-success/15 text-success' },
  error: { label: 'Needs a look', cls: 'bg-orange/15 text-orange' },
  off: { label: 'Turned off', cls: 'bg-tab-card text-muted' },
  missing: { label: 'Not set up', cls: 'bg-tab-card text-muted' },
};

/** How a service is reached, in words. */
function through(c: Connection): string {
  if (c.via === 'app') return 'Composio, connected by you under Apps';
  if (c.via === 'cloud') return 'Rusuban Cloud’s Sprites connector';
  if (c.via === 'composio') return 'Composio, through a Sprites connector';
  return `${c.name}’s Sprites connector`;
}

const CONNECTORS_COMMAND = `curl -fsSL ${SITE_URL || 'https://rusuban.xyz'}/install.sh | sh -s -- --step=connectors`;

/** Connections: every account and service, through Sprites connectors. */
export default function ConnectionsScreen() {
  const q = useConnections();
  const act = useConnectionAction();
  const [open, setOpen] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<ConnectTarget | null>(null);
  const items = q.data?.items ?? [];

  return (
    <Page
      muted="Connections,"
      title="through Sprites connectors"
      right={
        <Pill
          label={
            act.isPending && act.variables?.action === 'check' && !act.variables.id
              ? 'Checking…'
              : 'Check all'
          }
          icon={RefreshCw}
          onPress={() => act.mutate({ action: 'check' })}
        />
      }
    >
      <Note>
        Keys never live on your agent’s Sprite: each service is reached through its Sprites
        connector, which adds the key on the way out.
      </Note>
      <Pressable
        onPress={() => router.push('/you/apps')}
        accessibilityRole="link"
        className="flex-row items-center gap-3 rounded-card border border-line bg-surface p-4 active:opacity-80 web:hover:bg-nav-hover"
      >
        <View className="h-10 w-10 items-center justify-center rounded-tile bg-primary/10">
          <LayoutGrid size={19} color="#097BFF" />
        </View>
        <View className="flex-1">
          <Text className="font-sans-medium text-[15px] text-ink">Add an app</Text>
          <Text className="text-[13px] text-muted">
            Notion, Outlook, Linear and 1,000+ more, one tap each
          </Text>
        </View>
        <ChevronRight size={18} color="#A3A3A3" />
      </Pressable>
      {q.isLoading ? <Loading /> : null}
      {GROUPS.map((g) => (
        <View key={g.id} className="gap-2">
          <Text className="px-1 text-[12px] uppercase tracking-[1.2px] text-muted">{g.title}</Text>
          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            {items
              .filter((c) => c.group === g.id)
              .map((c) => (
                <ConnectionRow
                  key={c.id}
                  c={c}
                  open={open === c.id}
                  onPress={() => setOpen(open === c.id ? null : c.id)}
                  onConnect={(slug) => setConnecting({ slug, name: c.name })}
                />
              ))}
          </View>
        </View>
      ))}
      <ConnectSheet
        target={connecting}
        onClose={() => {
          setConnecting(null);
          void queryClient.invalidateQueries({ queryKey: ['you', 'connections'] });
        }}
      />
    </Page>
  );
}

function ConnectionRow({
  c,
  open,
  onPress,
  onConnect,
}: {
  c: Connection;
  open: boolean;
  onPress: () => void;
  onConnect: (slug: string) => void;
}) {
  const act = useConnectionAction();
  const appAct = useAppAction();
  const [confirm, setConfirm] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const state = STATE[c.state];
  const busy = act.isPending || appAct.isPending;
  // Not set up, but one tap away: the row is the Connect button.
  const quick = c.state === 'missing' && c.connectApp ? c.connectApp : null;
  const reconnectApp = c.state === 'error' ? c.linkedApp : null;

  const copy = async (text: string) => {
    await Clipboard.setStringAsync(text);
    setCopied(text);
  };

  const disconnect = () => {
    const done = { onSettled: () => setConfirm(false) };
    if (c.linkedApp) appAct.mutate({ slug: c.linkedApp, action: 'disconnect' }, done);
    else act.mutate({ action: 'disconnect', id: c.id }, done);
  };

  return (
    <View className={cn('rounded-tile', open && 'bg-canvas')}>
      <Pressable
        onPress={quick ? () => onConnect(quick) : onPress}
        accessibilityRole="button"
        accessibilityLabel={quick ? `Connect ${c.name}` : `${c.name}: ${state.label}`}
        className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70 web:hover:bg-nav-hover"
      >
        <LogoTile slug={c.logo} name={c.name} size={38} />
        <View className="flex-1 gap-0.5">
          <Text className="font-sans-medium text-[15px] text-ink">{c.name}</Text>
          <Text className="text-[13px] text-muted" numberOfLines={1}>
            {c.what}
          </Text>
        </View>
        {quick ? (
          <View className="flex-row items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5">
            <Plug size={13} color="#FFFFFF" />
            <Text className="font-sans-medium text-[13px] text-primary-ink">Connect</Text>
          </View>
        ) : (
          <Text className={cn('rounded-full px-2.5 py-1 text-[12px]', state.cls)}>
            {/* On Rusuban Cloud some brains and tools come only with an agent of your own. */}
            {c.state === 'missing' && c.via === 'cloud' ? 'Own agent only' : state.label}
          </Text>
        )}
      </Pressable>
      {open && !quick ? (
        <View className="gap-3 px-3 pb-4">
          {c.state === 'missing' ? (
            c.via === 'cloud' ? (
              <Note>
                Rusuban Cloud doesn’t include {c.name} yet. An agent of your own can use it: set one
                up from rusuban.xyz/download.
              </Note>
            ) : (
              <View className="gap-1.5">
                <Note>
                  {c.name} needs a key of yours. Add it with the installer’s connectors step on your
                  Mac (it asks for the key privately), then press Check again.
                </Note>
                <CommandBox
                  text={CONNECTORS_COMMAND}
                  copied={copied === CONNECTORS_COMMAND}
                  onCopy={() => copy(CONNECTORS_COMMAND)}
                />
              </View>
            )
          ) : (
            <View className="gap-1">
              <Line label="Through">{through(c)}</Line>
              <Line label="Last used">
                {c.lastUsedAt
                  ? `${timeAgo(c.lastUsedAt)} · ${c.callsThisMonth.toLocaleString()} requests this month`
                  : 'Not yet'}
              </Line>
              {c.source ? (
                <Line label="Items">{`${c.items} in your Inbox, Needs you and Can wait`}</Line>
              ) : null}
              {c.scopes.length ? (
                <Line label="May use">{c.scopes.slice(0, 12).join(', ')}</Line>
              ) : null}
              <Line label="Checked">
                {c.checkedAt
                  ? `${timeAgo(c.checkedAt)}${c.checkNote ? ` · ${c.checkNote}` : ' · fine'}`
                  : 'Not yet'}
              </Line>
            </View>
          )}
          <View className="flex-row flex-wrap gap-2">
            {reconnectApp ? (
              <Pill
                label="Connect again"
                icon={Plug}
                tone="primary"
                onPress={() => onConnect(reconnectApp)}
              />
            ) : null}
            {c.state !== 'off' ? (
              <Pill
                label={busy && act.variables?.action === 'check' ? 'Checking…' : 'Check again'}
                icon={RefreshCw}
                onPress={() =>
                  // An account connected under Apps is checked through Apps.
                  c.linkedApp
                    ? appAct.mutate({ slug: c.linkedApp, action: 'check' })
                    : act.mutate({ action: 'check', id: c.id })
                }
              />
            ) : null}
            {c.source && (c.state === 'connected' || c.state === 'error') && !confirm ? (
              <Pill
                label="Disconnect and forget"
                icon={Unplug}
                tone="danger"
                onPress={() => setConfirm(true)}
              />
            ) : null}
            {c.source && c.state === 'off' ? (
              <Pill
                label="Turn back on"
                tone="primary"
                onPress={() => act.mutate({ action: 'reconnect', id: c.id })}
              />
            ) : null}
          </View>
          {confirm ? (
            <View className="gap-2 rounded-tile border border-danger/30 bg-danger/5 p-3">
              <Text className="text-[14px] leading-5 text-ink">
                Rusuban stops reading {c.name}
                {c.linkedApp ? ', signs out of it,' : ''} and deletes what it kept from it:{' '}
                {c.items} item{c.items === 1 ? '' : 's'} and every {c.name} fact in memory. This
                can’t be undone.
              </Text>
              <View className="flex-row gap-2">
                <Pill
                  label={busy ? 'Forgetting…' : `Disconnect ${c.name}`}
                  tone="danger"
                  disabled={busy}
                  onPress={disconnect}
                />
                <Pill label="Keep" onPress={() => setConfirm(false)} />
              </View>
            </View>
          ) : null}
          {c.removeCommand ? (
            <View className="gap-2">
              <Pressable
                onPress={() => setAdvanced(!advanced)}
                accessibilityRole="button"
                accessibilityState={{ expanded: advanced }}
                className="flex-row items-center gap-1 self-start active:opacity-70"
              >
                <Text className="text-[13px] text-muted">Advanced</Text>
                <ChevronDown
                  size={14}
                  color="#A3A3A3"
                  style={{ transform: [{ rotate: advanced ? '180deg' : '0deg' }] }}
                />
              </Pressable>
              {advanced ? (
                <View className="gap-1.5">
                  <Text className="text-[13px] leading-5 text-muted">
                    Disconnecting stops Rusuban using it. To also delete the connector and its key
                    from your Sprites account, run this on your Mac:
                  </Text>
                  <CommandBox
                    text={c.removeCommand}
                    copied={copied === c.removeCommand}
                    onCopy={() => copy(c.removeCommand ?? '')}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function CommandBox({
  text,
  copied,
  onCopy,
}: {
  text: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <View className="gap-1">
      <Pressable
        onPress={onCopy}
        className="flex-row items-center gap-2 rounded-tile bg-night px-3 py-2.5 active:opacity-80"
        accessibilityLabel="Copy the command"
      >
        <Text className="flex-1 text-[12px] text-white" style={{ fontFamily: MONO }} selectable>
          {text}
        </Text>
        <Copy size={14} color="#FFFFFF" />
      </Pressable>
      {copied ? <Text className="text-[12px] text-success">Copied</Text> : null}
    </View>
  );
}

function Line({ label, children }: { label: string; children: string }) {
  return (
    <View className="flex-row gap-3">
      <Text className="w-[84px] text-[13px] text-muted">{label}</Text>
      <Text className="flex-1 text-[13px] leading-5 text-ink">{children}</Text>
    </View>
  );
}
