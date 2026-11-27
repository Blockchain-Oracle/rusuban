import { useMutation, useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { Globe, Laptop, Plus, Smartphone, Terminal } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { QrCode } from '@/components/qr';
import { MONO } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { Card, Field, Loading, Note, Page, Pill, Segmented } from '@/components/you-ui';
import { api } from '@/lib/api';
import { workspaceIdOf } from '@/lib/cloud';
import { timeAgo } from '@/lib/format';
import { queryClient } from '@/lib/query';
import { type DeviceView, useAgent, useSession } from '@/lib/session';
import { useAddDevice, useDeviceCode } from '@/lib/you';

type Device = DeviceView & { lastSeenAt: number | null; revokedAt: number | null };

const ICON = { ios: Smartphone, android: Smartphone, web: Globe, cli: Terminal } as const;

/** Devices: who can reach your agent, and adding one safely. */
export default function DevicesScreen() {
  const agent = useAgent();
  const { device, signOut } = useSession();
  const devices = useQuery({
    queryKey: ['devices'],
    queryFn: () => api<{ items: Device[] }>(agent, '/api/devices'),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(agent, `/api/devices/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['devices'] }),
  });
  const live = (devices.data?.items ?? []).filter((d) => !d.revokedAt);

  return (
    <Page muted="Devices," title="what can reach your agent">
      {devices.isLoading ? <Loading /> : null}
      <View className="gap-1 rounded-card border border-line bg-surface p-2">
        {live.map((d) => {
          const Icon = ICON[d.platform as keyof typeof ICON] ?? Laptop;
          return (
            <View key={d.id} className="flex-row items-center gap-3 px-3 py-3">
              <View className="h-9 w-9 items-center justify-center rounded-tile bg-tab-card">
                <Icon size={17} color="#097BFF" />
              </View>
              <View className="flex-1">
                <Text className="text-[15px] text-ink">{d.name}</Text>
                <Text className="text-[13px] text-muted">
                  {d.role === 'viewer' ? 'Watch only · ' : ''}
                  {d.platform} · {d.lastSeenAt ? `seen ${timeAgo(d.lastSeenAt)}` : 'never seen'}
                </Text>
              </View>
              {d.id === device?.id ? (
                <Text className="text-[13px] text-muted">This one</Text>
              ) : (
                <Pill label="Remove" tone="danger" onPress={() => revoke.mutate(d.id)} />
              )}
            </View>
          );
        })}
      </View>
      <AddDevice owners={live.filter((d) => d.role !== 'viewer').length} />
      <Pill
        label="Unpair this device"
        tone="danger"
        onPress={async () => {
          // Cancel this device's token on the agent too, not just here.
          if (device)
            await api(agent, `/api/devices/${device.id}`, { method: 'DELETE' }).catch(() => {});
          await signOut();
          router.replace('/welcome');
        }}
      />
    </Page>
  );
}

function AddDevice({ owners }: { owners: number }) {
  const agent = useAgent();
  const cloud = Boolean(workspaceIdOf(agent));
  const add = useAddDevice();
  const [label, setLabel] = useState('');
  const [role, setRole] = useState<'owner' | 'viewer'>('owner');
  const [copied, setCopied] = useState(false);
  const r = add.data;
  const pending = useDeviceCode(r?.card?.id ?? null).data;
  const code = r?.code ?? pending?.code ?? null;

  return (
    <Card title="Add a device">
      <Segmented
        options={[
          { value: 'owner', label: 'Can act for you' },
          { value: 'viewer', label: 'Watch only' },
        ]}
        value={role}
        onChange={(v) => {
          setRole(v);
          add.reset();
        }}
      />
      <Note>
        {role === 'owner'
          ? owners <= 1
            ? cloud
              ? 'A device that can approve cards is confirmed from another one, and this is your only one. To use Rusuban on your phone: Keep this agent with your email, then choose Sign in with email on the phone. Or add it as Watch only.'
              : 'A device that can approve cards is confirmed from another one, and this is your only one. Pair the phone with the installer instead (curl -fsSL https://rusuban.xyz/install.sh | sh -s -- --step=pair), or add it as Watch only.'
            : 'A device that can approve cards. You confirm it on another paired device, then a code shows here.'
          : 'Sees the redacted live view only. The code works at once.'}
      </Note>
      <View className="flex-row items-center gap-2">
        <Field
          value={label}
          onChangeText={setLabel}
          placeholder="Name it: Kitchen iPad"
          className="flex-1"
        />
        <Pill
          label={add.isPending ? 'Making…' : 'Make a code'}
          icon={Plus}
          tone="primary"
          disabled={!label.trim() || add.isPending}
          onPress={() => add.mutate({ label: label.trim(), role })}
        />
      </View>
      {code ? (
        <View className="items-center gap-3 rounded-tile bg-canvas p-5">
          <QrCode
            value={`rusuban://connect?url=${encodeURIComponent(agent.url)}&code=${code}`}
            size={170}
          />
          <Text className="text-center text-[13px] text-muted">
            Scan with the new phone's camera, or open Rusuban there → Connect your agent → enter
          </Text>
          <Text className="font-sans-medium text-[40px] tracking-[8px] text-ink">{code}</Text>
          <Text className="text-[12px] text-muted">Works once, for 10 minutes.</Text>
        </View>
      ) : r?.card ? (
        <View className="gap-2 rounded-tile bg-canvas p-4">
          <Text className="text-[14px] leading-5 text-ink">
            {pending?.status === 'denied'
              ? 'Declined on your other device. No code was made.'
              : pending?.status === 'expired'
                ? 'The card expired. Make a new code.'
                : pending?.status === 'done'
                  ? 'Approved, but the code was lost when the agent restarted. Make a new one.'
                  : 'Waiting for your OK on another paired device…'}
          </Text>
          {pending?.status === 'pending' || !pending ? (
            <Pill label="Open the card" onPress={() => router.push(`/approval/${r.card?.id}`)} />
          ) : null}
        </View>
      ) : r?.signIn ? (
        <View className="gap-2">
          <Note>
            {r.kept
              ? 'On your phone or another computer, open Rusuban and choose Sign in with email. Use the email you kept this agent with.'
              : 'Keep this agent with your email first. Then open Rusuban on your phone and sign in with that email.'}
          </Note>
          {r.kept ? null : <Pill label="Keep this agent" onPress={() => router.push('/keep')} />}
        </View>
      ) : r?.needsMac ? (
        <View className="gap-2">
          <Note>
            This is your only paired device, so nothing else can confirm it. Make the code on your
            Mac:
          </Note>
          <Pressable
            onPress={async () => {
              await Clipboard.setStringAsync(r.command ?? '');
              setCopied(true);
            }}
            className="rounded-tile bg-night px-3 py-2.5 active:opacity-80"
            accessibilityLabel="Copy the command"
          >
            <Text className="text-[12px] text-white" style={{ fontFamily: MONO }} selectable>
              {r.command}
            </Text>
          </Pressable>
          {copied ? <Text className="text-[12px] text-success">Copied</Text> : null}
        </View>
      ) : null}
      {add.isError ? <Note tone="danger">Couldn't make a code. Try again.</Note> : null}
    </Card>
  );
}
