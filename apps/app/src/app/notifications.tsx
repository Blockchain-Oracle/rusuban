import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DottedCanvas } from '@/components/canvas';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { enablePush } from '@/lib/push';
import { RequirePaired, useAgent } from '@/lib/session';

const PINGS = [
  'Something needs your OK (an email, a calendar change, a call)',
  'A job finished, or got stuck',
  'Money found that is owed to you',
];

/** Notifications (surfaces §1): asked from a tap, never on launch. */
export default function NotificationsScreen() {
  return (
    <RequirePaired>
      <Notifications />
    </RequirePaired>
  );
}

function Notifications() {
  const agent = useAgent();
  const [note, setNote] = useState<string | null>(null);
  const turnOn = async () => {
    const state = await enablePush(agent).catch(() => 'unsupported' as const);
    if (state === 'granted') router.replace('/first-day');
    else if (state === 'denied')
      setNote('Notifications are off. Turn them on in Settings → Rusuban → Notifications.');
    else setNote("This device can't receive notifications. You can still approve in the app.");
  };
  return (
    <DottedCanvas>
      <SafeAreaView className="flex-1">
        <View className="mx-auto w-full max-w-[520px] flex-1 justify-center gap-6 px-6">
          <Text className="font-sans-medium text-[30px] leading-9 text-muted">
            Know when{' '}
            <Text className="font-sans-medium text-[30px] leading-9 text-ink">it needs you</Text>
          </Text>
          <View className="gap-3 rounded-card border border-line bg-surface p-5">
            {PINGS.map((p) => (
              <View key={p} className="flex-row gap-3">
                <View className="mt-2 h-1.5 w-1.5 rounded-full bg-primary" />
                <Text className="flex-1 text-[15px] leading-6 text-ink">{p}</Text>
              </View>
            ))}
          </View>
          {note ? <Text className="text-[14px] leading-5 text-muted">{note}</Text> : null}
          <View className="gap-3">
            <Button size="lg" onPress={turnOn}>
              <Text>Turn on</Text>
            </Button>
            <Button size="lg" variant="ghost" onPress={() => router.replace('/first-day')}>
              <Text>Not now</Text>
            </Button>
          </View>
        </View>
      </SafeAreaView>
    </DottedCanvas>
  );
}
