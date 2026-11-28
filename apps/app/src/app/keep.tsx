import { router } from 'expo-router';
import { CheckCircle2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { AuthFrame } from '@/components/auth-frame';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { useKeep, useWorkspace } from '@/lib/cloud';
import { useExportAll } from '@/lib/exports';
import { RequirePaired } from '@/lib/session';

const ERRORS: Record<string, string> = {
  email_taken: 'That email already has a Rusuban. Sign in with it instead.',
  bad_email: 'That doesn’t look like an email address.',
  too_many: 'Too many codes asked for. Wait a few minutes.',
  mail_failed: "We couldn't send the code. Try again in a moment.",
  wrong_code: 'That code is not right. Check the email and try again.',
  code_expired: 'That code ran out. Send a new one.',
  unauthorized: 'This device can’t keep this agent. Sign in again.',
};

/**
 * Keep this agent: a trial becomes yours with your email (one step per view: email → code →
 * done). Kept agents don't end; sign in with the same email on any device.
 */
export default function Keep() {
  return (
    <RequirePaired>
      <KeepFlow />
    </RequirePaired>
  );
}

function KeepFlow() {
  const ws = useWorkspace();
  const keep = useKeep();
  const exportAll = useExportAll();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [done, setDone] = useState(false);
  const errorOf = (e: unknown) =>
    e
      ? (ERRORS[e instanceof ApiError ? e.code : ''] ?? "Couldn't reach Rusuban. Try again.")
      : null;
  const error = errorOf(sentTo ? keep.verify.error : keep.start.error);
  const send = () =>
    keep.start.mutate(email.trim(), {
      onSuccess: (r) => {
        setSentTo(r.to);
        setCode('');
      },
    });
  const verify = () =>
    keep.verify.mutate(
      { email: email.trim(), code },
      {
        onSuccess: () => {
          setDone(true);
          void ws.refetch();
        },
      },
    );
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (done || ws.data?.kind === 'kept')
    return (
      <AuthFrame>
        <View className="items-start gap-4">
          <CheckCircle2 size={40} color="#2BB673" />
          <Text className="font-sans-medium text-[30px] leading-9 text-ink">
            Your agent is yours
          </Text>
          <Text className="text-[15px] leading-6 text-muted">
            It no longer ends. On your phone or another computer, open Rusuban and sign in with{' '}
            {ws.data?.email ?? 'this email'}.
          </Text>
          <Button size="lg" onPress={back}>
            <Text>Back to your thread</Text>
          </Button>
        </View>
      </AuthFrame>
    );

  return (
    <AuthFrame>
      <View className="gap-2">
        <Text className="font-sans-medium text-[30px] leading-9 text-muted">
          Keep <Text className="font-sans-medium text-[30px] leading-9 text-ink">this agent</Text>
        </Text>
        <Text className="text-[15px] leading-6 text-muted">
          {sentTo
            ? `We sent a 6-digit code to ${sentTo}. It works once, for 10 minutes.`
            : 'Your email makes it yours: it stops ending, its AI allowance becomes $5 a month (a trial has $2), and you sign in with it anywhere, your phone included.'}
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
              className="font-sans-medium text-[22px] tracking-[8px]"
            />
            {error ? <Text className="text-[14px] text-danger">{error}</Text> : null}
            <Button
              size="lg"
              disabled={keep.verify.isPending || code.length !== 6}
              onPress={verify}
            >
              <Text>{keep.verify.isPending ? 'Keeping…' : 'Keep it'}</Text>
            </Button>
            <Pressable onPress={send} hitSlop={8} className="self-start">
              <Text className="text-[14px] text-primary">Send a new code</Text>
            </Pressable>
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
              autoFocus
            />
            {error ? <Text className="text-[14px] text-danger">{error}</Text> : null}
            <Button
              size="lg"
              disabled={keep.start.isPending || !email.includes('@')}
              onPress={send}
            >
              <Text>{keep.start.isPending ? 'Sending…' : 'Email me a code'}</Text>
            </Button>
          </>
        )}
      </View>
      {/* Not keeping it: what it holds comes along, before the trial ends and it's deleted. */}
      <Pressable
        onPress={() => exportAll.mutate()}
        accessibilityRole="button"
        className="self-start py-1 active:opacity-70"
      >
        <Text className="text-[14px] text-primary">
          {exportAll.isPending ? 'Preparing…' : 'Or download what’s here (PDF)'}
        </Text>
      </Pressable>
      <Pressable onPress={back} className="self-start py-1 active:opacity-70">
        <Text className="text-[14px] text-muted">← Back</Text>
      </Pressable>
    </AuthFrame>
  );
}
