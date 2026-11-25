import { useMutation, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DottedCanvas } from '@/components/canvas';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useInboxAddress } from '@/lib/items';
import { enablePush } from '@/lib/push';
import { queryClient } from '@/lib/query';
import { type DeviceView, useAgent, useSession } from '@/lib/session';

type Device = DeviceView & { lastSeenAt: number | null; revokedAt: number | null };

/** You (surfaces §6, first part): this device, paired devices, notifications, unpair. */
export default function You() {
  const agent = useAgent();
  const { device, signOut } = useSession();
  const [pushNote, setPushNote] = useState<string | null>(null);
  const devices = useQuery({
    queryKey: ['devices'],
    queryFn: () => api<{ items: Device[] }>(agent, '/api/devices'),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api(agent, `/api/devices/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['devices'] }),
  });
  const live = (devices.data?.items ?? []).filter((d) => !d.revokedAt);
  const inbox = useInboxAddress();

  return (
    <DottedCanvas>
      <SafeAreaView edges={['top']} className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[820px] gap-4 px-5 pb-10 pt-6">
          <Text className="font-sans-medium text-[28px] text-ink">You</Text>
          <View className="gap-1 rounded-card border border-line bg-surface p-5">
            <Text className="text-[13px] text-muted">This device</Text>
            <Text className="font-sans-medium text-[17px] text-ink">{device?.name ?? '…'}</Text>
            <Text className="text-[13px] text-muted">{agent.url.replace('https://', '')}</Text>
          </View>
          {inbox.data?.inbox ? (
            <View className="gap-1 rounded-card border border-line bg-surface p-5">
              <Text className="text-[13px] text-muted">Rusuban's own email address</Text>
              <Text selectable className="font-sans-medium text-[17px] text-ink">
                {inbox.data.inbox.email}
              </Text>
              <Text className="text-[13px] leading-5 text-muted">
                Forward anything to it; it shows up in Needs you within 5 minutes.
              </Text>
            </View>
          ) : null}
          <View className="gap-1 rounded-card border border-line bg-surface p-2">
            <Text className="px-3 pb-1 pt-3 font-sans-medium text-[15px] text-ink">
              Paired devices
            </Text>
            {live.map((d) => (
              <View key={d.id} className="flex-row items-center gap-3 px-3 py-3">
                <View className="flex-1">
                  <Text className="text-[15px] text-ink">{d.name}</Text>
                  <Text className="text-[13px] text-muted">
                    {d.platform} · {d.lastSeenAt ? `seen ${timeAgo(d.lastSeenAt)}` : 'never seen'}
                  </Text>
                </View>
                {d.id === device?.id ? (
                  <Text className="text-[13px] text-muted">This one</Text>
                ) : (
                  <Button size="sm" variant="outline" onPress={() => revoke.mutate(d.id)}>
                    <Text>Remove</Text>
                  </Button>
                )}
              </View>
            ))}
          </View>
          <View className="gap-3 rounded-card border border-line bg-surface p-5">
            <Text className="font-sans-medium text-[15px] text-ink">Notifications</Text>
            <Text className="text-[14px] leading-5 text-muted">
              Get a push when something needs your OK.
            </Text>
            {pushNote ? <Text className="text-[14px] text-ink">{pushNote}</Text> : null}
            <Button
              variant="secondary"
              onPress={async () => {
                const s = await enablePush(agent).catch(() => 'unsupported' as const);
                setPushNote(
                  s === 'granted'
                    ? 'On for this device.'
                    : s === 'denied'
                      ? 'Blocked in system settings.'
                      : 'Not available on this device.',
                );
              }}
            >
              <Text>Turn on for this device</Text>
            </Button>
          </View>
          <Button
            variant="ghost"
            onPress={async () => {
              // Cancel this device's token on the agent too, not just here (C16).
              if (device)
                await api(agent, `/api/devices/${device.id}`, { method: 'DELETE' }).catch(() => {});
              await signOut();
              router.replace('/welcome');
            }}
          >
            <Text className="text-danger">Unpair this device</Text>
          </Button>
        </ScrollView>
      </SafeAreaView>
    </DottedCanvas>
  );
}
