import { useMutation, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Trash2 } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { Modal, Platform, Pressable, TextInput, useWindowDimensions, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { ApiError, api, holdDeletedSignOut } from '@/lib/api';
import { type WorkspaceInfo, workspaceIdOf } from '@/lib/cloud';
import { cn } from '@/lib/cn';
import { queryClient } from '@/lib/query';
import { useAgent, useSession } from '@/lib/session';
import { SITE_URL } from '@/lib/site';
import { useIcon } from '@/lib/theme';

/**
 * Leave (You → Settings). Cloud: delete this agent; "gone" only once the hub has deleted it,
 * its sign-in and its apps, then this device signs out. Own agent: erase all data (the agent,
 * its connections and this device stay), or remove the agent with the installer.
 * Each dialog is one line, the word to type and the button: nothing more.
 */
export function LeaveSection() {
  const { agent } = useSession();
  const cloud = Boolean(workspaceIdOf(agent));
  const [open, setOpen] = useState<'delete' | 'erase' | 'uninstall' | null>(null);
  const icon = useIcon();
  return (
    <View className="gap-3 rounded-card border border-danger/30 bg-surface p-4">
      <Text className="font-sans-medium text-[15px] text-ink">Leave</Text>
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

function Frame({ onClose, children }: { onClose: () => void; children: ReactNode }) {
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
            phone ? 'rounded-t-[28px] pb-10' : 'max-w-[420px] rounded-[24px]',
          )}
        >
          {children}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Head({ title, line }: { title: string; line: string }) {
  return (
    <View className="gap-1.5">
      <Text className="font-sans-semibold text-[20px] leading-7 text-ink">{title}</Text>
      <Text className="text-[15px] leading-6 text-muted">{line}</Text>
    </View>
  );
}

function Word({
  word,
  value,
  onChange,
}: {
  word: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      autoCapitalize="none"
      autoCorrect={false}
      accessibilityLabel={`Type ${word} to confirm`}
      placeholder={`Type “${word}”`}
      placeholderTextColor="#A3A3A3"
      className="rounded-xl border border-line bg-canvas px-3.5 py-2.5 font-sans text-[15px] text-ink"
    />
  );
}

/** Cloud: delete the workspace, wait for the hub to say it's gone, then sign out here. */
function DeleteSheet({ onClose }: { onClose: () => void }) {
  const agent = useAgent();
  const { signOut } = useSession();
  const [typed, setTyped] = useState('');
  // Not "gone" until the hub says it's deleted; after two minutes the sheet says it's still
  // finishing (it is stopped and unreachable already) instead of claiming it's done.
  const [finishing, setFinishing] = useState(false);
  const leave = async (gone: boolean) => {
    holdDeletedSignOut(false);
    queryClient.clear();
    await signOut();
    router.replace({ pathname: '/welcome', params: gone ? { gone: '1' } : {} });
  };
  const del = useMutation({
    mutationFn: async () => {
      holdDeletedSignOut(true);
      await api(agent, '/api/account/delete', { method: 'POST', body: { confirm: 'delete' } });
      const until = Date.now() + 2 * 60_000;
      for (;;) {
        const info = await api<WorkspaceInfo & { deleted?: boolean }>(
          { url: agent.url, token: null },
          '/_hub',
        ).catch(() => null);
        if (info?.deleted) return true;
        if (Date.now() > until) return false;
        await new Promise((r) => setTimeout(r, 3_000));
      }
    },
    onSuccess: (done) => (done ? void leave(true) : setFinishing(true)),
    onError: () => holdDeletedSignOut(false),
  });
  if (finishing)
    return (
      <Frame onClose={() => void leave(false)}>
        <Head
          title="Still finishing"
          line="It's stopped and can't be used again. The rest finishes on its own."
        />
        <Button size="lg" onPress={() => void leave(false)}>
          <Text>Done</Text>
        </Button>
      </Frame>
    );
  return (
    <Frame onClose={onClose}>
      <Head
        title="Delete this agent?"
        line="Everything it kept and the apps you connected go for good."
      />
      {del.isPending ? (
        <Text className="text-[14px] text-muted">Deleting…</Text>
      ) : (
        <Word word="delete" value={typed} onChange={setTyped} />
      )}
      {del.isError ? (
        <Text className="text-[14px] text-danger">Couldn't reach it. Try again.</Text>
      ) : null}
      <View className="gap-2">
        <Button
          size="lg"
          variant="destructive"
          disabled={typed.trim().toLowerCase() !== 'delete' || del.isPending}
          onPress={() => del.mutate()}
        >
          <Text>{del.isPending ? 'Deleting…' : 'Delete'}</Text>
        </Button>
        <Button size="lg" variant="ghost" onPress={onClose} disabled={del.isPending}>
          <Text>Keep it</Text>
        </Button>
      </View>
    </Frame>
  );
}

/** Own agent: erase the data; the agent, its connections and this device stay. */
function EraseSheet({ onClose }: { onClose: () => void }) {
  const agent = useAgent();
  const [typed, setTyped] = useState('');
  // Memory on Pinecone not cleared yet: said, never called erased (it retries on its own too),
  // and said again when the sheet is opened later.
  const [pending, setPending] = useState<string[]>([]);
  const owed = useQuery({
    queryKey: ['erase-owed'],
    queryFn: () => api<{ remotePending: string[] }>(agent, '/api/account/erase'),
  });
  const erase = useMutation({
    mutationFn: () =>
      api<{ remotePending: string[] }>(agent, '/api/account/erase', {
        method: 'POST',
        body: { confirm: 'erase' },
      }),
    onSuccess: (r) => {
      setPending(r.remotePending ?? []);
      void queryClient.invalidateQueries();
    },
  });
  const retry = useMutation({
    mutationFn: () =>
      api<{ remotePending: string[] }>(agent, '/api/account/erase/retry', { method: 'POST' }),
    onSuccess: (r) => setPending(r.remotePending ?? []),
  });
  const stillOwed =
    pending.length > 0 || (!erase.isSuccess && (owed.data?.remotePending.length ?? 0) > 0);
  if (stillOwed)
    return (
      <Frame onClose={onClose}>
        <Head
          title="Not fully erased yet"
          line="Its memory on Pinecone isn't deleted yet. It keeps trying."
        />
        <View className="gap-2">
          <Button size="lg" disabled={retry.isPending} onPress={() => retry.mutate()}>
            <Text>{retry.isPending ? 'Trying…' : 'Try again'}</Text>
          </Button>
          <Button size="lg" variant="ghost" onPress={onClose}>
            <Text>Close</Text>
          </Button>
        </View>
      </Frame>
    );
  if (erase.isSuccess)
    return (
      <Frame onClose={onClose}>
        <Head
          title="Erased"
          line="Your agent starts fresh. Copies you saved to Box or Drive stay."
        />
        <Button size="lg" onPress={onClose}>
          <Text>Done</Text>
        </Button>
      </Frame>
    );
  return (
    <Frame onClose={onClose}>
      <Head
        title="Erase all data?"
        line="Threads, memory and jobs go. The agent and its connections stay."
      />
      <Word word="erase" value={typed} onChange={setTyped} />
      {erase.isError ? (
        <Text className="text-[14px] text-danger">
          {erase.error instanceof ApiError && erase.error.code === 'busy'
            ? 'A call or research is still running. Erase when it ends.'
            : 'Couldn’t erase it. Try again.'}
        </Text>
      ) : null}
      <View className="gap-2">
        <Button
          size="lg"
          variant="destructive"
          disabled={typed.trim().toLowerCase() !== 'erase' || erase.isPending}
          onPress={() => erase.mutate()}
        >
          <Text>{erase.isPending ? 'Erasing…' : 'Erase'}</Text>
        </Button>
        <Button size="lg" variant="ghost" onPress={onClose}>
          <Text>Keep it</Text>
        </Button>
      </View>
    </Frame>
  );
}

/** Own agent: removing the Sprite is the installer's job (it holds your Fly sign-in). */
function UninstallSheet({ onClose }: { onClose: () => void }) {
  const command = `curl -fsSL ${SITE_URL || 'https://rusuban.xyz'}/install.sh | sh -s -- --uninstall`;
  return (
    <Frame onClose={onClose}>
      <Head title="Delete the agent itself" line="Run this on your Mac." />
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
