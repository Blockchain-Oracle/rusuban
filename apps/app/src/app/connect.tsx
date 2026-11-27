import * as Device from 'expo-device';
import { openURL } from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { ChevronDown, Smartphone } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { AuthFrame } from '@/components/auth-frame';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { goHome } from '@/lib/nav';
import { useSession } from '@/lib/session';
import { SITE_URL } from '@/lib/site';

/** What someone who set up their own agent runs for a new code: the same installer, its pairing step. */
const PAIR_COMMAND = `curl -fsSL ${SITE_URL || 'https://rusuban.xyz'}/install.sh | sh -s -- --step=pair`;

const MESSAGES: Record<string, string> = {
  invalid_code: "That code didn't work. Codes last 10 minutes and work once: make a new one.",
  bad_url: 'That address doesn’t look right. It looks like https://…sprites.app',
  bad_request: 'Check the code: six digits.',
};

/** A phone's browser (not the installed app): offer to open the app instead. */
const phoneBrowser = () =>
  Platform.OS === 'web' &&
  typeof navigator !== 'undefined' &&
  /iPhone|iPad|Android/i.test(navigator.userAgent);

/**
 * The link the setup prints (and its QR): `/connect#a=<agent>&c=<code>`. The code rides in the
 * fragment so no server log ever sees it; it is read once, then wiped from the address bar.
 */
function linkFromHash(): { url: string; code: string } | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.location.hash) return null;
  const h = new URLSearchParams(window.location.hash.slice(1));
  const url = h.get('a');
  const code = h.get('c');
  window.history.replaceState(null, '', window.location.pathname);
  return url && code && /^\d{6}$/.test(code) ? { url, code } : null;
}

const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

/**
 * Connect: the QR or link from setup fills everything, so it's one tap (Connect); on a phone's
 * browser the app can take over. Typing the address and code stays, folded under "Enter it by hand".
 */
export default function Connect() {
  const params = useLocalSearchParams<{ url?: string; code?: string }>();
  const { pair } = useSession();
  const [url, setUrl] = useState(params.url ?? '');
  const [code, setCode] = useState(params.code ?? '');
  const [linked, setLinked] = useState(Boolean(params.url && params.code));
  const [byHand, setByHand] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyCommand = () => {
    if (Platform.OS !== 'web' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(PAIR_COMMAND);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const [name, setName] = useState(
    Platform.OS === 'web' ? 'Web browser' : (Device.deviceName ?? Device.modelName ?? 'My phone'),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const l = linkFromHash();
    if (!l) return;
    setUrl(l.url);
    setCode(l.code);
    setLinked(true);
    if (phoneBrowser()) setName('Phone browser');
  }, []);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await pair({ url: url.trim(), code: code.trim(), name: name.trim() || 'My device' });
      if (Platform.OS === 'web') goHome();
      else router.replace('/notifications');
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
  const openApp = () =>
    void openURL(
      `rusuban://connect?url=${encodeURIComponent(url)}&code=${encodeURIComponent(code)}`,
    );
  const ready = code.length === 6 && Boolean(url);

  return (
    <AuthFrame>
      <View className="gap-2">
        <Text className="font-sans-medium text-[30px] leading-9 text-muted">
          Connect{' '}
          <Text className="font-sans-medium text-[30px] leading-9 text-ink">your agent</Text>
        </Text>
        <Text className="text-[15px] leading-6 text-muted">
          {linked
            ? `This device joins your agent at ${hostOf(url)}.`
            : 'Scan the QR code your setup printed with this phone’s camera, or open its link on this computer.'}
        </Text>
      </View>

      {linked ? (
        <View className="gap-4 rounded-card border border-line bg-surface p-5">
          <Field label="Name this device">
            <Input value={name} onChangeText={setName} />
          </Field>
          {error ? <Text className="text-[14px] text-danger">{error}</Text> : null}
          {phoneBrowser() ? (
            <>
              <Button size="lg" onPress={openApp}>
                <Smartphone size={16} color="#FFFFFF" />
                <Text>Open in the Rusuban app</Text>
              </Button>
              <Button size="lg" variant="outline" disabled={busy || !ready} onPress={submit}>
                <Text>{busy ? 'Connecting…' : 'Use it in this browser'}</Text>
              </Button>
            </>
          ) : (
            <Button size="lg" disabled={busy || !ready} onPress={submit}>
              <Text>{busy ? 'Connecting…' : 'Connect'}</Text>
            </Button>
          )}
          <Text className="text-[13px] text-muted">The code works once and lasts 10 minutes.</Text>
        </View>
      ) : (
        <View className="gap-4 rounded-card border border-line bg-surface p-5">
          <View className="gap-1">
            <Text className="font-sans-medium text-[15px] text-ink">
              Already using Rusuban on another device?
            </Text>
            <Text className="text-[14px] leading-5 text-muted">
              Open You → Devices → Add a device there. It shows a QR code to scan and a link to open
              here.
            </Text>
          </View>
          <View className="gap-2">
            <Text className="font-sans-medium text-[15px] text-ink">Set it up yourself?</Text>
            <Text className="text-[14px] leading-5 text-muted">
              On the Mac you set it up from, run the installer's pairing step:
            </Text>
            <Pressable
              onPress={copyCommand}
              accessibilityRole="button"
              accessibilityLabel="Copy the pairing command"
              className="rounded-tile bg-night px-4 py-3 active:opacity-80"
            >
              <Text selectable className="font-mono text-[13px] leading-5 text-white">
                {PAIR_COMMAND}
              </Text>
              {Platform.OS === 'web' ? (
                <Text className="mt-1 text-[12px] text-white/60">
                  {copied ? 'Copied' : 'Click to copy'}
                </Text>
              ) : null}
            </Pressable>
          </View>
          <Pressable
            onPress={() => router.replace('/try')}
            accessibilityRole="link"
            className="self-start py-1 active:opacity-70"
          >
            <Text className="text-[14px] text-primary">
              No agent yet? Try it now, free and no sign-up →
            </Text>
          </Pressable>
        </View>
      )}

      <View className="gap-3">
        <Pressable
          onPress={() => setByHand((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: byHand }}
          className="flex-row items-center gap-1.5 self-start py-1 active:opacity-70"
        >
          <Text className="text-[14px] text-primary">Enter it by hand</Text>
          <ChevronDown
            size={14}
            color="#097BFF"
            style={{ transform: [{ rotate: byHand ? '180deg' : '0deg' }] }}
          />
        </Pressable>
        {byHand ? (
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
            {linked ? null : (
              <Field label="Name this device">
                <Input value={name} onChangeText={setName} />
              </Field>
            )}
            {error && !linked ? <Text className="text-[14px] text-danger">{error}</Text> : null}
            <Button size="lg" disabled={busy || !ready} onPress={submit}>
              <Text>{busy ? 'Connecting…' : 'Connect'}</Text>
            </Button>
          </View>
        ) : null}
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/welcome'))}
          className="self-start py-1 active:opacity-70"
        >
          <Text className="text-[14px] text-muted">← Back</Text>
        </Pressable>
      </View>
    </AuthFrame>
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
