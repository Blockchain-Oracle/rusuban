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
import { ConnectionRow } from '@/components/connection-row';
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

/** What the agent runs on. The owner's own accounts (Gmail, Calendar…) are under You → Apps. */
const GROUPS: { id: Connection['group']; title: string }[] = [
  { id: 'brain', title: 'Brain and memory' },
  { id: 'tools', title: 'Tools' },
];

/** Under the hood: the brains, memory and tools your agent runs on, each through its Sprites connector. */
export default function ConnectionsScreen() {
  const q = useConnections();
  const act = useConnectionAction();
  const [open, setOpen] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<ConnectTarget | null>(null);
  const items = q.data?.items ?? [];

  return (
    <Page
      muted="Under the hood,"
      title="what your agent runs on"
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
        The brains, memory and tools your agent uses. Keys never live on its Sprite: each service is
        reached through its Sprites connector, which adds the key on the way out.
      </Note>
      <Pressable
        onPress={() => router.push('/you/apps')}
        accessibilityRole="link"
        className="flex-row items-center gap-2 self-start py-1 active:opacity-70"
      >
        <Text className="text-[14px] text-muted">
          Gmail, Calendar, Drive and your other accounts are under{' '}
          <Text className="font-sans-medium text-[14px] text-primary">Apps</Text>
        </Text>
        <ChevronRight size={15} color="#097BFF" />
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
