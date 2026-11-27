import { router } from 'expo-router';
import { Check } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { AuthFrame } from '@/components/auth-frame';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { ApiError } from '@/lib/api';
import { startTrial } from '@/lib/cloud';
import { goHome } from '@/lib/nav';
import { useSession } from '@/lib/session';
import { openSite } from '@/lib/site';

const STEPS = [
  'Giving your agent its own space on a Sprite',
  'Starting it',
  'Connecting its services: AI, search, a browser, email',
  'Ready',
];
/** Steps tick on while the hub works (usually 2–4 s; up to ~20 s when nothing is warm). */
const STEP_MS = 900;

type Failure = { title: string; line: string; retry: boolean; elsewhere?: boolean } | null;

const FAILURES: Record<string, Failure> = {
  too_many_from_here: {
    title: 'This connection has started its trials for today',
    line: 'Each internet connection can start 10 trials a day, so they stay free for everyone. You can still watch Abu’s agent working live, sign in to an agent you kept, or set up your own.',
    retry: false,
    elsewhere: true,
  },
  trials_full: {
    title: 'Trials are full right now',
    line: 'Every trial slot is in use. Try again in a minute, or watch Abu’s agent working live meanwhile.',
    retry: true,
    elsewhere: true,
  },
};

/** Try it now: a real agent of your own, started on Rusuban Cloud while the steps tick by. */
export default function Try() {
  const { adopt } = useSession();
  const [step, setStep] = useState(0);
  const [failed, setFailed] = useState<Failure>(null);
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);
  // A trial the hub already made for us: a retry signs it in again instead of making another.
  const handoff = useRef<{ agentUrl: string; token: string } | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  useEffect(() => {
    if (started.current === attempt) return;
    started.current = attempt;
    setFailed(null);
    setStep(0);
    const tick = setInterval(() => setStep((s) => Math.min(s + 1, STEPS.length - 2)), STEP_MS);
    void (async () => {
      try {
        handoff.current ??= await startTrial();
        if (!alive.current) return;
        await adopt({ url: handoff.current.agentUrl, token: handoff.current.token });
        if (!alive.current) return;
        clearInterval(tick);
        setStep(STEPS.length - 1);
        setTimeout(goHome, 500);
      } catch (err) {
        clearInterval(tick);
        if (!alive.current) return;
        setFailed(
          (err instanceof ApiError ? FAILURES[err.code] : null) ?? {
            title: "Couldn't start your agent",
            line: 'Rusuban Cloud didn’t answer. Check your connection and try again.',
            retry: true,
          },
        );
      }
    })();
    return () => clearInterval(tick);
  }, [attempt, adopt]);

  return (
    <AuthFrame>
      <View className="gap-2">
        <Text className="font-sans-medium text-[30px] leading-9 text-muted">
          {failed ? 'Your agent' : 'Starting'}{' '}
          <Text className="font-sans-medium text-[30px] leading-9 text-ink">
            {failed ? 'didn’t start' : 'your agent'}
          </Text>
        </Text>
        <Text className="text-[15px] leading-6 text-muted">
          {failed
            ? 'Nothing was created and nothing was charged.'
            : "It's yours for 24 hours. Keep it with your email any time."}
        </Text>
      </View>
      {/* While it starts: the steps. If it can't, they go and only the reason stays. */}
      <View className={failed ? 'hidden' : 'gap-1 rounded-card border border-line bg-surface p-3'}>
        {STEPS.map((s, i) => {
          const done = i < step || (i === step && i === STEPS.length - 1);
          const now = i === step && !done && !failed;
          if (i > step) return null;
          return (
            <Animated.View key={s} entering={FadeInDown.duration(260)}>
              <View className="flex-row items-center gap-3 rounded-tile px-2 py-2.5">
                <View className="h-6 w-6 items-center justify-center">
                  {done ? (
                    <View className="h-6 w-6 items-center justify-center rounded-full bg-success">
                      <Check size={14} color="#FFFFFF" strokeWidth={2.8} />
                    </View>
                  ) : now ? (
                    <ActivityIndicator size="small" color="#097BFF" />
                  ) : (
                    <View className="h-2 w-2 rounded-full bg-muted" />
                  )}
                </View>
                <Text className={done || now ? 'text-[15px] text-ink' : 'text-[15px] text-muted'}>
                  {s}
                </Text>
              </View>
            </Animated.View>
          );
        })}
      </View>
      {failed ? (
        <View className="gap-3 rounded-card border border-line bg-surface p-5">
          <Text className="font-sans-semibold text-[16px] text-ink">{failed.title}</Text>
          <Text className="text-[14px] leading-5 text-muted">{failed.line}</Text>
          {failed.retry ? (
            <Button onPress={() => setAttempt((a) => a + 1)}>
              <Text>Try again</Text>
            </Button>
          ) : null}
          {failed.elsewhere ? (
            <Button
              variant={failed.retry ? 'outline' : 'default'}
              onPress={() => router.replace('/viewer')}
            >
              <Text>Watch Abu’s agent live</Text>
            </Button>
          ) : null}
          {failed.elsewhere ? (
            <Button variant="outline" onPress={() => router.replace('/sign-in')}>
              <Text>I kept an agent: sign in</Text>
            </Button>
          ) : null}
          <Button variant="outline" onPress={() => openSite('/docs/self-hosting')}>
            <Text>Set up my own</Text>
          </Button>
        </View>
      ) : null}
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/welcome'))}
        className="self-start py-1 active:opacity-70"
      >
        <Text className="text-[14px] text-muted">← Back</Text>
      </Pressable>
    </AuthFrame>
  );
}
