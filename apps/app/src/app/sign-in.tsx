import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { AuthFrame } from '@/components/auth-frame';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { loginStart, loginVerify } from '@/lib/cloud';
import { goHome } from '@/lib/nav';
import { useSession } from '@/lib/session';

const SEND_ERRORS: Record<string, string> = {
  no_agent: 'No Rusuban for this email yet.',
  bad_email: 'That doesn’t look like an email address.',
  too_many: 'Too many codes asked for. Wait a few minutes.',
  mail_failed: "We couldn't send the code. Try again in a moment.",
};
const CODE_ERRORS: Record<string, string> = {
  wrong_code: 'That code is not right. Check the email and try again.',
  code_expired: 'That code ran out. Send a new one.',
  too_many: 'Too many tries. Wait a few minutes.',
  agent_unreachable: "Your agent didn't answer. It may be waking up: try again.",
  no_agent: 'No Rusuban for this email.',
};

/**
 * Sign in, the same on web, phone and Mac: your email, then the 6-digit code it receives, then
 * your thread. It finds the agent that is yours, wherever it runs (Rusuban Cloud or your own
 * Sprite); no addresses or pairing codes.
 */
/** Something, an @, something, a dot, something: enough to be worth emailing. */
const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

export default function SignIn() {
  const { adopt } = useSession();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [noAgent, setNoAgent] = useState(false);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setBusy(true);
    setError(null);
    setNoAgent(false);
    try {
      const r = await loginStart(email.trim());
      setSentTo(r.to);
      setCode('');
    } catch (err) {
      const c = err instanceof ApiError ? err.code : '';
      setNoAgent(c === 'no_agent');
      setError(SEND_ERRORS[c] ?? "Couldn't reach Rusuban. Check your connection.");
    } finally {
      setBusy(false);
    }
  };
  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await loginVerify(email.trim(), code);
      await adopt({ url: r.agentUrl, token: r.token });
      goHome();
    } catch (err) {
      const c = err instanceof ApiError ? err.code : '';
      setError(CODE_ERRORS[c] ?? "Couldn't sign you in. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame>
      <View className="gap-2">
        <Text className="font-sans-medium text-[30px] leading-9 text-muted">
          Sign in{' '}
          <Text className="font-sans-medium text-[30px] leading-9 text-ink">to your agent</Text>
        </Text>
        <Text className="text-[15px] leading-6 text-muted">
          {sentTo
            ? `We sent a 6-digit code to ${sentTo}. It works once, for 10 minutes.`
            : 'Use the email you kept your agent with.'}
        </Text>
      </View>
      <View className="gap-4 rounded-card border border-line bg-surface p-5">
        {sentTo ? (
          <>
            <Input
              value={code}
              onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456"
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
              autoFocus
              onSubmitEditing={() => code.length === 6 && void verify()}
              className="font-sans-medium text-[22px] tracking-[8px]"
            />
            {error ? <Text className="text-[14px] text-danger">{error}</Text> : null}
            <Button size="lg" disabled={busy || code.length !== 6} onPress={verify}>
              <Text>{busy ? 'Signing in…' : 'Sign in'}</Text>
            </Button>
            <View className="flex-row flex-wrap gap-x-4 gap-y-1">
              <Pressable onPress={send} disabled={busy} hitSlop={8}>
                <Text className="text-[14px] text-primary">Send a new code</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setSentTo(null);
                  setError(null);
                }}
                hitSlop={8}
              >
                <Text className="text-[14px] text-muted">Use another email</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <Input
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              autoFocus
              onSubmitEditing={() => looksLikeEmail(email) && void send()}
            />
            {email.trim().length > 3 && !looksLikeEmail(email) && !error ? (
              <Text className="text-[14px] text-muted">
                That doesn’t look like an email address yet (like you@example.com).
              </Text>
            ) : null}
            {error ? <Text className="text-[14px] text-danger">{error}</Text> : null}
            {noAgent ? (
              <Button variant="outline" onPress={() => router.replace('/try')}>
                <Text>Try it now instead</Text>
              </Button>
            ) : null}
            <Button size="lg" disabled={busy || !looksLikeEmail(email)} onPress={send}>
              <Text>{busy ? 'Sending…' : 'Email me a code'}</Text>
            </Button>
          </>
        )}
      </View>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/welcome'))}
        className="self-start py-1 active:opacity-70"
      >
        <Text className="text-[14px] text-muted">← Back</Text>
      </Pressable>
    </AuthFrame>
  );
}
