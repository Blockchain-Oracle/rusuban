import * as Device from 'expo-device';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { useSession } from '@/lib/session';

const MESSAGES: Record<string, string> = {
  invalid_code: "That code didn't work. Codes last 10 minutes and work once.",
  bad_url: 'That address doesn’t look right. It looks like https://…sprites.app',
  bad_request: 'Check the code: six digits.',
};

/**
 * Connect agent (surfaces §1, C16): agent address (from a rusuban://connect deep link or QR when
 * there is one), the 6-digit pairing code, and a name for this device.
 */
export default function Connect() {
  const params = useLocalSearchParams<{ url?: string; code?: string }>();
  const { pair } = useSession();
  const [url, setUrl] = useState(params.url ?? '');
  const [code, setCode] = useState(params.code ?? '');
  const [name, setName] = useState(
    Platform.OS === 'web' ? 'Web browser' : (Device.deviceName ?? Device.modelName ?? 'My phone'),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await pair({ url, code: code.trim(), name: name.trim() || 'My device' });
      router.replace(Platform.OS === 'web' ? '/first-day' : '/notifications');
    } catch (err) {
      if (err instanceof ApiError && err.status === 429)
        setError('Too many tries. Wait 10 minutes.');
      else if (err instanceof ApiError)
        setError(MESSAGES[err.code] ?? 'Pairing failed. Try a new code.');
      else setError("Couldn't reach your agent. Check the address and your connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <DottedCanvas>
      <SafeAreaView className="flex-1">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          className="flex-1"
        >
          <ScrollView contentContainerClassName="mx-auto w-full max-w-[520px] flex-grow justify-center gap-6 px-6 py-10">
            <Mark size={48} />
            <View className="gap-2">
              <Text className="font-sans-medium text-[30px] leading-9 text-muted">
                Connect{' '}
                <Text className="font-sans-medium text-[30px] leading-9 text-ink">your agent</Text>
              </Text>
              <Text className="text-[15px] leading-6 text-muted">
                Setup on your computer prints the address and a 6-digit code. Codes last 10 minutes.
              </Text>
            </View>
            <View className="gap-4 rounded-card border border-line bg-surface p-5">
              <Field label="Agent address">
                <Input
                  value={url}
                  onChangeText={setUrl}
                  placeholder="https://rusuban-agent-….sprites.app"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                />
              </Field>
              <Field label="Pairing code">
                <Input
                  value={code}
                  onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  keyboardType="number-pad"
                  textContentType="oneTimeCode"
                  autoComplete="one-time-code"
                  className="font-sans-medium text-[22px] tracking-[8px]"
                />
              </Field>
              <Field label="Name this device">
                <Input value={name} onChangeText={setName} />
              </Field>
              {error ? <Text className="text-[14px] text-danger">{error}</Text> : null}
              <Button size="lg" disabled={busy || code.length !== 6 || !url} onPress={submit}>
                <Text>{busy ? 'Connecting…' : 'Connect'}</Text>
              </Button>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </DottedCanvas>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="gap-1.5">
      <Text className="text-[13px] text-muted">{label}</Text>
      {children}
    </View>
  );
}
