import { router } from 'expo-router';
import { Copy, Hourglass, Mail } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { AuthFrame } from '@/components/auth-frame';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { timeLeft, useWorkspace } from '@/lib/cloud';
import { useSession } from '@/lib/session';
import { openSite } from '@/lib/site';

/** "Trial · 19 h left · Keep it" beside the agent pill, on Rusuban Cloud trials only. */
export function TrialPill({ compact }: { compact?: boolean }) {
  const ws = useWorkspace().data;
  if (ws?.kind !== 'trial' || ws.ended || !ws.endsAt) return null;
  return (
    <Pressable
      onPress={() => router.push('/keep')}
      accessibilityRole="button"
      accessibilityLabel={`Trial, ${timeLeft(ws.endsAt)}. Keep this agent`}
      className="flex-row items-center gap-2 rounded-full border border-orange/40 bg-orange/10 px-3 py-1.5 active:opacity-80"
    >
      <Text className="font-sans-medium text-[13px] text-ink" numberOfLines={1}>
        {compact ? timeLeft(ws.endsAt) : `Trial · ${timeLeft(ws.endsAt)}`}
      </Text>
      <Text className="font-sans-semibold text-[13px] text-primary">Keep it</Text>
    </Pressable>
  );
}

/**
 * On a trial's Home: the agent's own way in. Email the try inbox with this agent's code in the
 * subject and it lands here like any other mail: a note, and the next step prepared.
 */
export function TryInboxCard() {
  const ws = useWorkspace().data;
  const [copied, setCopied] = useState(false);
  if (ws?.kind !== 'trial' || ws.ended || !ws.tryInbox) return null;
  const copy = () => {
    if (Platform.OS !== 'web' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(ws.tryInbox ?? '');
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <View className="gap-2 rounded-card border border-line bg-surface p-4">
      <View className="flex-row items-center gap-2">
        <Mail size={15} color="#097BFF" />
        <Text className="font-sans-semibold text-[14px] text-ink">Send your agent an email</Text>
      </View>
      <Text className="text-[14px] leading-[21px] text-muted">
        Forward a bill, a booking or anything you'd hand to an assistant to{' '}
        <Text selectable className="font-sans-medium text-[14px] text-ink">
          {ws.tryInbox}
        </Text>{' '}
        with{' '}
        <Text selectable className="font-sans-semibold text-[14px] text-ink">
          {ws.tryCode}
        </Text>{' '}
        in the subject. It shows up here with what matters and the next step ready.
      </Text>
      {Platform.OS === 'web' ? (
        <Pressable onPress={copy} className="flex-row items-center gap-1.5 self-start">
          <Copy size={13} color="#097BFF" />
          <Text className="text-[13px] text-primary">{copied ? 'Copied' : 'Copy the address'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** A trial that ended: its data is gone; start another, sign in to a kept one, or set up your own. */
export function TrialEnded() {
  const { signOut } = useSession();
  const leave = async (to: '/try' | '/sign-in') => {
    await signOut();
    router.replace(to);
  };
  return (
    <AuthFrame>
      <View className="items-start gap-4">
        <View className="h-12 w-12 items-center justify-center rounded-full bg-orange/15">
          <Hourglass size={22} color="#FC9C06" />
        </View>
        <Text className="font-sans-medium text-[30px] leading-9 text-ink">Your trial ended</Text>
        <Text className="text-[15px] leading-6 text-muted">
          After 24 hours a trial agent and everything it held are deleted. Start a new one, or set
          up your own to keep one for good.
        </Text>
      </View>
      <View className="gap-2.5">
        <Button size="lg" onPress={() => void leave('/try')}>
          <Text>Start a new one</Text>
        </Button>
        <Button size="lg" variant="outline" onPress={() => openSite('/docs/self-hosting')}>
          <Text>Set up my own</Text>
        </Button>
        <Pressable onPress={() => void leave('/sign-in')} className="self-start py-2">
          <Text className="text-[14px] text-primary">I kept an agent: sign in with email</Text>
        </Pressable>
      </View>
    </AuthFrame>
  );
}

/** Wraps the tabs: a Cloud trial that ended shows the ended screen instead. */
export function TrialGate({ children }: { children: React.ReactNode }) {
  const ws = useWorkspace().data;
  // Known from the end time too, not only once the hub has swept it away.
  const over = ws?.ended || (ws?.kind === 'trial' && ws.endsAt !== null && ws.endsAt < Date.now());
  return over ? <TrialEnded /> : children;
}
