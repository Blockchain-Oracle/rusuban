import { useQuery } from '@tanstack/react-query';
import { usePathname } from 'expo-router';
import {
  AudioLines,
  Briefcase,
  Check,
  Inbox,
  Library,
  MessageSquare,
  Plug,
  ShieldCheck,
  UserRound,
  Wallet,
  X,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Modal, Pressable, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { ConnectSheet, type ConnectTarget } from '@/components/connect-sheet';
import { LogoTile } from '@/components/logo-tile';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { closeTour, openTour, useFirstRun } from '@/lib/first-run';
import { useAgent } from '@/lib/session';
import { voiceSupported } from '@/lib/voice-sdk';

interface Step {
  icon: typeof Inbox;
  title: string;
  body: string;
  /** Shown only where the voice button exists. */
  voice?: boolean;
  /** A small picture of the thing the step talks about. */
  art?: 'approval' | 'accounts';
}

const ALL_STEPS: Step[] = [
  {
    icon: MessageSquare,
    title: 'Home: talk to your agent',
    body: 'Ask for anything in the box below. It posts short notes here as things come in.',
  },
  {
    icon: AudioLines,
    title: 'Or just say it',
    body: 'Tap the voice button and say what you need. It answers out loud.',
    voice: true,
  },
  {
    icon: Inbox,
    title: 'Inbox: what needs you',
    body: 'It reads your mail and keeps only what needs an answer.',
  },
  {
    icon: ShieldCheck,
    title: 'Nothing leaves without your OK',
    body: 'Anything it sends, books or buys waits on a card you can edit, approve or deny.',
    art: 'approval',
  },
  {
    icon: Briefcase,
    title: 'Work: jobs it runs for you',
    body: 'Research, calls, web errands and watchers, each with what it did and why it stopped.',
  },
  {
    icon: Wallet,
    title: 'Money it finds',
    body: 'Refunds owed, price rises and trials about to charge, from your receipts.',
  },
  {
    icon: Library,
    title: 'Tables and Papers',
    body: 'Ask for a table of anything, or keep papers in a folder and ask about them.',
  },
  {
    icon: UserRound,
    title: 'You: apps, memory, rules',
    body: 'Connect apps, see what it remembers, and set what it may do without asking.',
  },
  {
    icon: Plug,
    title: 'Connect your accounts',
    body: 'Optional, and one tap each. Any time under You → Apps.',
    art: 'accounts',
  },
];

const STEPS = ALL_STEPS.filter((st) => !st.voice || voiceSupported());

/**
 * The first-run tour: one short step per place (Home, voice where it works, Inbox, cards, Work,
 * money, Tables and Papers, You, accounts) with Back, Next and Skip. Seen once per account (the
 * agent remembers it, so a second device doesn't show it again). The welcome note waits to type
 * itself in until it closes.
 */
export function Tour() {
  const { loaded, prefs, tourOpen } = useFirstRun();
  const [step, setStep] = useState(0);
  const [connecting, setConnecting] = useState<ConnectTarget | null>(null);
  const phone = useWindowDimensions().width < 640;
  // Only over Home itself: a link straight to an errand or a card opens that, not the tour.
  const onHome = usePathname() === '/';

  // Seen on another device already: the agent says so (per account, not per device).
  const agent = useAgent();
  const seen = useQuery({
    queryKey: ['tour'],
    queryFn: () => api<{ done: boolean }>(agent, '/api/tour'),
    enabled: loaded && !prefs.tourDone,
  });
  const close = () => {
    closeTour();
    void api(agent, '/api/tour', { method: 'POST' }).catch(() => {});
  };
  // Opens once this device's preferences and the account's are read; it fades in over Home.
  useEffect(() => {
    if (seen.data?.done && !prefs.tourDone) closeTour();
    else if (onHome && loaded && !prefs.tourDone && seen.data?.done === false && !tourOpen)
      openTour();
  }, [onHome, loaded, prefs.tourDone, tourOpen, seen.data?.done]);

  if (connecting)
    return (
      <ConnectSheet
        target={connecting}
        onClose={() => {
          setConnecting(null);
          close();
        }}
      />
    );
  if (!tourOpen || !onHome) return null;
  const s = STEPS[step] as Step;
  const last = step === STEPS.length - 1;
  const Icon = s.icon;

  return (
    <Modal transparent animationType="fade" visible onRequestClose={close}>
      <View
        className={cn(
          'flex-1 bg-black/50',
          phone ? 'justify-end' : 'items-center justify-center p-6',
        )}
      >
        <View
          className={cn(
            'w-full gap-5 border border-line bg-surface p-6',
            phone ? 'rounded-t-[28px] pb-10' : 'max-w-[440px] rounded-[24px]',
          )}
        >
          <View className="flex-row items-center justify-between">
            <View
              className="flex-row gap-1.5"
              accessibilityLabel={`Step ${step + 1} of ${STEPS.length}`}
            >
              {STEPS.map((x, i) => (
                <View
                  key={x.title}
                  className={cn(
                    'h-1.5 rounded-full',
                    i === step ? 'w-5 bg-primary' : 'w-1.5 bg-line',
                  )}
                />
              ))}
            </View>
            <Pressable
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel="Skip the tour"
              hitSlop={10}
              className="flex-row items-center gap-1 rounded-full px-2 py-1 active:opacity-70"
            >
              <Text className="text-[14px] text-muted">Skip</Text>
              <X size={14} color="#A3A3A3" />
            </Pressable>
          </View>

          <Animated.View key={step} entering={FadeIn.duration(220)} className="gap-4">
            <View className="h-14 w-14 items-center justify-center rounded-[18px] bg-primary/10">
              <Icon size={26} color="#097BFF" />
            </View>
            <View className="gap-2">
              <Text className="font-sans-semibold text-[22px] leading-7 text-ink">{s.title}</Text>
              <Text className="text-[15px] leading-6 text-muted">{s.body}</Text>
            </View>
            {s.art === 'approval' ? <ApprovalArt /> : null}
            {s.art === 'accounts' ? (
              <View className="flex-row flex-wrap gap-2">
                {[
                  ['gmail', 'Gmail'],
                  ['google-calendar', 'Calendar'],
                  ['google-drive', 'Drive'],
                  ['slack', 'Slack'],
                  ['github', 'GitHub'],
                  ['box', 'Box'],
                ].map(([slug, name]) => (
                  <LogoTile key={slug} slug={slug as string} name={name as string} size={40} />
                ))}
              </View>
            ) : null}
          </Animated.View>

          {last ? (
            <View className="gap-2">
              <Button size="lg" onPress={() => setConnecting({ slug: 'gmail', name: 'Gmail' })}>
                <Plug size={16} color="#FFFFFF" />
                <Text>Connect Gmail</Text>
              </Button>
              <Button size="lg" variant="ghost" onPress={close}>
                <Text>I’ll do it later</Text>
              </Button>
            </View>
          ) : (
            <View className="flex-row gap-2">
              {step > 0 ? (
                <Button
                  size="lg"
                  variant="outline"
                  className="flex-1"
                  onPress={() => setStep(step - 1)}
                >
                  <Text>Back</Text>
                </Button>
              ) : null}
              <Button size="lg" className="flex-1" onPress={() => setStep(step + 1)}>
                <Text>Next</Text>
              </Button>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

/** A tiny approval card: what the owner will see before anything leaves. */
function ApprovalArt() {
  return (
    <View className="gap-2 rounded-tile border border-line bg-canvas p-3.5">
      <Text className="text-[12px] uppercase tracking-[1px] text-muted">Waiting for your OK</Text>
      <Text className="font-sans-medium text-[14px] text-ink">
        Reply to Dana: “Friday at 10 works”
      </Text>
      <View className="flex-row gap-2">
        <View className="flex-row items-center gap-1 rounded-full bg-primary px-3 py-1">
          <Check size={12} color="#FFFFFF" />
          <Text className="text-[12px] text-primary-ink">Approve</Text>
        </View>
        <View className="rounded-full bg-tab-card px-3 py-1">
          <Text className="text-[12px] text-ink">Edit</Text>
        </View>
        <View className="rounded-full bg-tab-card px-3 py-1">
          <Text className="text-[12px] text-ink">Deny</Text>
        </View>
      </View>
    </View>
  );
}
