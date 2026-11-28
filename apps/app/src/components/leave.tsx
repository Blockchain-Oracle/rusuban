import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Platform, Pressable, TextInput, useWindowDimensions, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { type WorkspaceInfo, workspaceIdOf } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { queryClient } from '@/lib/query';
import { useAgent, useSession } from '@/lib/session';
import { SITE_URL } from '@/lib/site';
import { useIcon } from '@/lib/theme';

/**
 * Leave cleanly (You → Settings). On Rusuban Cloud: delete this agent and everything it kept —
 * it says "gone" only once the hub has deleted it, its sign-in and its connected apps, then this
 * device signs out (other devices do on their next request). On your own agent: erase all data
 * (the agent, its connectors and your devices stay, and it says so), or delete the agent itself
 * with the installer.
 */
export function LeaveSection() {
  const { agent } = useSession();
  const cloud = Boolean(workspaceIdOf(agent));
  const [open, setOpen] = useState<'delete' | 'erase' | 'uninstall' | null>(null);
  const icon = useIcon();
  return (
    <View className="gap-3 rounded-card border border-danger/30 bg-surface p-4">
      <Text className="font-sans-medium text-[15px] text-ink">Leave</Text>
      <Text className="text-[13px] leading-5 text-muted">
        {cloud
          ? 'Delete this agent and everything it kept: threads, what it read and remembered, its jobs and the apps you connected to it.'
          : 'Erase everything your agent kept, or remove the agent itself from your Fly account.'}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Pressable
          onPress={() => setOpen(cloud ? 'delete' : 'erase')}
          accessibilityRole="button"
          className="flex-row items-center gap-2 rounded-xl bg-danger/10 px-3.5 py-2.5 active:opacity-80 web:hover:bg-danger/15"
        >
          <Trash2 size={15} color={icon.danger} />
          <Text className="font-sans-medium text-[14px] text-danger">
            {cloud ? 'Delete this agent' : 'Erase all data'}
          </Text>
        </Pressable>
        {cloud ? null : (
          <Pressable
            onPress={() => setOpen('uninstall')}
            accessibilityRole="button"
            className="rounded-xl bg-tab-card px-3.5 py-2.5 active:opacity-80"
          >
            <Text className="font-sans-medium text-[14px] text-ink">Delete the agent itself</Text>
          </Pressable>
        )}
      </View>
      {open === 'delete' ? <DeleteSheet onClose={() => setOpen(null)} /> : null}
      {open === 'erase' ? <EraseSheet onClose={() => setOpen(null)} /> : null}
      {open === 'uninstall' ? <UninstallSheet onClose={() => setOpen(null)} /> : null}
    </View>
  );
}

function Frame({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const phone = useWindowDimensions().width < 640;
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        accessibilityLabel="Close"
        className={cn(
          'flex-1 bg-black/50',
          phone ? 'justify-end' : 'items-center justify-center p-6',
        )}
      >
        <Pressable
          onPress={() => {}}
          className={cn(
            'w-full gap-4 border border-line bg-surface p-6',
            phone ? 'rounded-t-[28px] pb-10' : 'max-w-[460px] rounded-[24px]',
          )}
        >
          {children}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function List({ title, lines }: { title: string; lines: string[] }) {
  return (
    <View className="gap-1.5">
      <Text className="font-sans-medium text-[13px] text-muted">{title}</Text>
      {lines.map((l) => (
        <Text key={l} className="text-[14px] leading-5 text-ink">
          · {l}
        </Text>
      ))}
    </View>
  );
}

function Confirm({
  word,
  value,
  onChange,
}: {
  word: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <View className="gap-1.5">
      <Text className="text-[13px] text-muted">Type “{word}” to confirm</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="Type it here"
        placeholderTextColor="#A3A3A3"
        className="rounded-xl border border-line bg-canvas px-3.5 py-2.5 font-sans text-[15px] text-ink"
      />
    </View>
  );
}

/** Cloud: delete the workspace, wait for the hub to say it's gone, then sign out here. */
function DeleteSheet({ onClose }: { onClose: () => void }) {
  const agent = useAgent();
  const { signOut } = useSession();
  const [typed, setTyped] = useState('');
  const [phase, setPhase] = useState<'ask' | 'deleting' | 'failed'>('ask');
  const del = useMutation({
    mutationFn: async () => {
      await api(agent, '/api/account/delete', { method: 'POST', body: { confirm: 'delete' } });
      // "Gone" only when it is: the hub deletes the folder, the sign-in and the connected apps.
      const until = Date.now() + 2 * 60_000;
      for (;;) {
        const info = await api<WorkspaceInfo & { deleted?: boolean }>(
          { url: agent.url, token: null },
          '/_hub',
        ).catch(() => null);
        if (info?.deleted) return;
        if (Date.now() > until) return;
        await new Promise((r) => setTimeout(r, 3_000));
      }
    },
    onMutate: () => setPhase('deleting'),
    onError: () => setPhase('failed'),
    onSuccess: async () => {
      queryClient.clear();
      await signOut();
      router.replace({ pathname: '/welcome', params: { gone: '1' } });
    },
  });
  return (
    <Frame onClose={onClose}>
      <Text className="font-sans-semibold text-[20px] leading-7 text-ink">Delete this agent?</Text>
      <List
        title="What goes, for good"
        lines={[
          'Every thread and message',
          'What it read, sorted and remembered',
          'Its jobs: research, calls and recordings, errands, watchers, routines',
          'The apps you connected to it (deleted at Composio too)',
          'Its sign-in: your email no longer opens it',
        ]}
      />
      <List
        title="What stays"
        lines={['Files it saved to your Drive or Box, and emails it sent']}
      />
      {phase === 'ask' || phase === 'failed' ? (
        <Confirm word="delete" value={typed} onChange={setTyped} />
      ) : (
        <Text className="text-[14px] text-muted">Deleting… this takes a moment.</Text>
      )}
      {phase === 'failed' ? (
        <Text className="text-[14px] text-danger">Couldn't reach your agent. Try again.</Text>
      ) : null}
      <View className="gap-2">
        <Button
          size="lg"
          variant="destructive"
          disabled={typed.trim().toLowerCase() !== 'delete' || phase === 'deleting'}
          onPress={() => del.mutate()}
        >
          <Text>{phase === 'deleting' ? 'Deleting…' : 'Delete everything'}</Text>
        </Button>
        <Button size="lg" variant="ghost" onPress={onClose} disabled={phase === 'deleting'}>
          <Text>Keep it</Text>
        </Button>
      </View>
    </Frame>
  );
}

/** Own agent: erase the data; the agent, its connectors and this device stay. */
function EraseSheet({ onClose }: { onClose: () => void }) {
  const agent = useAgent();
  const [typed, setTyped] = useState('');
  const erase = useMutation({
    mutationFn: () =>
      api<{ kept: string[] }>(agent, '/api/account/erase', {
        method: 'POST',
        body: { confirm: 'erase' },
      }),
    onSuccess: () => void queryClient.invalidateQueries(),
  });
  return (
    <Frame onClose={onClose}>
      <Text className="font-sans-semibold text-[20px] leading-7 text-ink">
        {erase.isSuccess ? 'Erased' : 'Erase all data?'}
      </Text>
      {erase.isSuccess ? (
        <>
          <Text className="text-[15px] leading-6 text-ink">
            Your agent starts fresh. This device is still paired.
          </Text>
          <List title="What stayed" lines={erase.data.kept} />
          <Button size="lg" onPress={onClose}>
            <Text>Done</Text>
          </Button>
        </>
      ) : (
        <>
          <List
            title="What goes, for good"
            lines={[
              'Every thread and message, and the activity log',
              'What it read, sorted and remembered (Pinecone too)',
              'Money it found, its jobs, recordings and page pictures',
              'Cards waiting for you, your rules and routines',
            ]}
          />
          <List
            title="What stays"
            lines={[
              'The agent’s Sprite, its connectors and connected accounts',
              'Your paired devices, settings like your time zone, this month’s usage',
              'The Box ledger, Rewind checkpoints, files saved to Drive or Box',
            ]}
          />
          <Confirm word="erase" value={typed} onChange={setTyped} />
          {erase.isError ? (
            <Text className="text-[14px] text-danger">Couldn't erase it. Try again.</Text>
          ) : null}
          <View className="gap-2">
            <Button
              size="lg"
              variant="destructive"
              disabled={typed.trim().toLowerCase() !== 'erase' || erase.isPending}
              onPress={() => erase.mutate()}
            >
              <Text>{erase.isPending ? 'Erasing…' : 'Erase all data'}</Text>
            </Button>
            <Button size="lg" variant="ghost" onPress={onClose}>
              <Text>Keep it</Text>
            </Button>
          </View>
        </>
      )}
    </Frame>
  );
}

/** Own agent: removing the Sprite is the installer's job (it holds your Fly sign-in). */
function UninstallSheet({ onClose }: { onClose: () => void }) {
  const command = `curl -fsSL ${SITE_URL || 'https://rusuban.xyz'}/install.sh | sh -s -- --uninstall`;
  return (
    <Frame onClose={onClose}>
      <Text className="font-sans-semibold text-[20px] leading-7 text-ink">
        Delete the agent itself
      </Text>
      <Text className="text-[15px] leading-6 text-muted">
        Your agent lives on a Sprite in your own Fly account, so it's removed from your Mac, where
        you're signed in to Fly. This deletes its Sprites and everything on them, and its wake-up
        schedule. Your connected accounts stay yours.
      </Text>
      <Text
        selectable
        className="rounded-lg bg-tab-card px-3 py-2 text-[12px] text-ink"
        style={{
          fontFamily: Platform.select({ ios: 'Menlo', default: 'ui-monospace, Menlo, monospace' }),
        }}
      >
        {command}
      </Text>
      <Button size="lg" variant="ghost" onPress={onClose}>
        <Text>Close</Text>
      </Button>
    </Frame>
  );
}
