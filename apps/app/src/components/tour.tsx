import { usePathname } from 'expo-router';
import { AudioLines, Check, Inbox, MessageSquare, Plug, ShieldCheck, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Modal, Pressable, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { ConnectSheet, type ConnectTarget } from '@/components/connect-sheet';
import { LogoTile } from '@/components/logo-tile';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';
import { closeTour, openTour, useFirstRun } from '@/lib/first-run';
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
    title: 'Home is where you talk to your agent',
    body: 'Ask for anything in the box at the bottom. As things come in, it posts a short note here and gets the next step ready.',
  },
  {
    icon: AudioLines,
    title: 'Or just talk to it',
    body: 'Tap the voice button beside the box and say what you need: "check my email, research green tea, and remind me at 8." It answers out loud and starts a thread for each job; you see each one pop up as it opens.',
    voice: true,
  },
  {
    icon: Inbox,
    title: 'Inbox is everything it read',
    body: 'Only what needs you, who owes you an answer, and news worth reading later. Codes, your own sign-ins and promotions are filed and stay in Gmail.',
  },
  {
    icon: ShieldCheck,
    title: 'Nothing leaves without your OK',
    body: 'Before it sends, books, buys or changes anything, you get a card with the exact details: edit it, approve it or say no. Only what you tell it to always allow skips the card.',
    art: 'approval',
  },
  {
    icon: Plug,
    title: 'Connect your accounts',
    body: 'Optional. Gmail, Calendar, Drive and 1,000+ apps, one tap each. You can do it any time under You → Apps.',
    art: 'accounts',
  },
];

const STEPS = ALL_STEPS.filter((st) => !st.voice || voiceSupported());

/**
 * The first-run tour: short steps (Home, talking to it where voice works, Inbox, Approvals,
 * accounts) with Back, Next and
 * Skip, shown once on this device. The welcome note waits to type itself in until it closes.
 */
export function Tour() {
  const { loaded, prefs, tourOpen } = useFirstRun();
  const [step, setStep] = useState(0);
  const [connecting, setConnecting] = useState<ConnectTarget | null>(null);
  const phone = useWindowDimensions().width < 640;
  // Only over Home itself: a link straight to an errand or a card opens that, not the tour.
  const onHome = usePathname() === '/';

  // Opens as soon as this device's preferences are read; the sheet fades in over Home.
  useEffect(() => {
    if (onHome && loaded && !prefs.tourDone && !tourOpen) openTour();
  }, [onHome, loaded, prefs.tourDone, tourOpen]);

  if (connecting)
    return (
      <ConnectSheet
        target={connecting}
        onClose={() => {
          setConnecting(null);
          closeTour();
        }}
      />
    );
  if (!tourOpen || !onHome) return null;
  const s = STEPS[step] as Step;
  const last = step === STEPS.length - 1;
  const Icon = s.icon;

  return (
    <Modal transparent animationType="fade" visible onRequestClose={closeTour}>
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
              onPress={closeTour}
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
              <Button size="lg" variant="ghost" onPress={closeTour}>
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
