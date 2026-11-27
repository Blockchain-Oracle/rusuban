import { Check, Eye, GitPullRequest, Globe, LayoutGrid, Phone } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeInDown,
  interpolateColor,
  SlideInRight,
  SlideOutLeft,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
  ZoomIn,
} from 'react-native-reanimated';
import { Mark } from '@/components/brand/mark';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';

/**
 * The front door's moving picture: Rusuban at work across everything it touches, one scene at a
 * time. In each, something arrives (a Slack mention, a price drop, a GitHub issue…), the agent
 * looks into it, writes its note, prepares the next step, you approve, it happens, and the other
 * side answers. Then it swipes to the next app, the panel flipping between night and day.
 */

type Icon = typeof Globe;
interface Scene {
  /** What arrived, and from where. */
  from: { name: string; logo?: string; icon?: Icon; line: string };
  /** What the agent looked at while working (logos). */
  checks: { label: string; logo?: string; icon?: Icon }[];
  note: string;
  card: string;
  done: string;
  /** The other side's answer, when there is one. */
  reply?: { name: string; logo?: string; icon?: Icon; line: string };
}

const SCENES: Scene[] = [
  {
    from: {
      name: 'Maya in #launch',
      logo: 'slack',
      line: 'Can someone confirm Friday’s launch time?',
    },
    checks: [
      { label: 'Checked your calendar', logo: 'google-calendar' },
      { label: 'Read the thread', logo: 'slack' },
    ],
    note: 'Maya wants Friday’s launch time. Your calendar has it at 15:00 WAT, so I drafted the answer.',
    card: 'Reply in #launch: “15:00 WAT on Friday”',
    done: 'Posted in #launch',
    reply: { name: 'Maya', logo: 'slack', line: 'Perfect, thanks!' },
  },
  {
    from: { name: 'Watching a price', icon: Eye, line: 'Sony WH-1000XM6 · now £279 (was £349)' },
    checks: [
      { label: 'Read the shop page', icon: Globe },
      { label: 'Compared 3 shops', icon: Globe },
    ],
    note: 'The headphones you’re watching dropped to £279, the lowest of three shops. I can build the cart; you pay.',
    card: 'Build the cart at currys.co.uk (budget £300)',
    done: 'Cart ready · stopped at checkout for you',
  },
  {
    from: { name: 'GitHub · issue #42', logo: 'github', line: 'Login returns 500 for new users' },
    checks: [
      { label: 'Read the repo', logo: 'github' },
      { label: 'Ran the tests', icon: GitPullRequest },
    ],
    note: 'Found it: a missing null check in /api/login. The fix is 2 files and the tests pass.',
    card: 'Open a draft pull request on abu/kitchen',
    done: 'Draft PR #43 opened',
    reply: { name: 'GitHub', logo: 'github', line: 'CI passed on #43' },
  },
  {
    from: { name: 'You', icon: LayoutGrid, line: 'Make me a live page of what I spent this month' },
    checks: [
      { label: 'Read your receipts', logo: 'gmail' },
      { label: 'Built the page', icon: LayoutGrid },
    ],
    note: 'Your November page is ready: ₦184,300 across 23 payments, food first. It updates as receipts arrive.',
    card: 'Publish “November spending”',
    done: 'Live page published',
  },
  {
    from: { name: 'Bolt', logo: 'gmail', line: 'Your refund of £18.40 is being reviewed' },
    checks: [
      { label: 'Found the trip receipt', logo: 'gmail' },
      { label: 'Saved evidence', logo: 'box' },
    ],
    note: 'Bolt owes you £18.40 for the cancelled trip and hasn’t paid in 9 days. I can call them.',
    card: 'Call Bolt support about the £18.40 refund',
    done: 'Called · refund confirmed by Friday',
    reply: { name: 'Bolt support', icon: Phone, line: 'We’ve approved your refund.' },
  },
];

/** Moments in a scene (ms from its start). */
const T = { checks: 700, note: 1900, card: 3700, tap: 5000, done: 5500, reply: 6300, next: 8200 };

function Glyph({
  logo,
  icon: I,
  size,
  dark,
}: {
  logo?: string;
  icon?: Icon;
  size: number;
  dark: boolean;
}) {
  if (logo) return <LogoTile slug={logo} name={logo} size={size} />;
  const G = I ?? Globe;
  return (
    <View
      className={cn(
        'items-center justify-center rounded-tile',
        dark ? 'bg-white/10' : 'bg-primary/10',
      )}
      style={{ width: size, height: size }}
    >
      <G size={size * 0.5} color={dark ? '#FFFFFF' : '#097BFF'} strokeWidth={2.2} />
    </View>
  );
}

/** Text that writes itself, a few letters at a time. */
function Typed({ text, className }: { text: string; className: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    const t = setInterval(() => setN((v) => (v >= text.length ? v : v + 3)), 24);
    return () => clearInterval(t);
  }, [text]);
  return <Text className={className}>{text.slice(0, n)}</Text>;
}

function SceneView({ s, dark }: { s: Scene; dark: boolean }) {
  const [t, setT] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const i = setInterval(() => setT(Date.now() - start), 100);
    return () => clearInterval(i);
  }, []);
  // Day scenes get the same contrast as night ones: near-black text, a dark muted grey.
  const ink = dark ? 'text-white' : 'text-[#0B0B0C]';
  const muted = dark ? 'text-white/55' : 'text-[#55595E]';
  const press = useSharedValue(1);
  useEffect(() => {
    if (t >= T.tap && t < T.tap + 120)
      press.value = withSequence(
        withTiming(0.92, { duration: 120 }),
        withTiming(1, { duration: 160 }),
      );
  }, [t, press]);
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: press.value }] }));

  return (
    <Animated.View entering={SlideInRight.duration(420)} exiting={SlideOutLeft.duration(380)}>
      <View className="gap-3">
        {/* 1 · Something arrives */}
        <Animated.View entering={FadeInDown.duration(380)}>
          <View
            className={cn(
              'flex-row items-center gap-3 self-start rounded-2xl px-3.5 py-3',
              dark ? 'bg-white/10' : 'border border-[#DCE1E6] bg-[#F1F4F7]',
            )}
          >
            <Glyph logo={s.from.logo} icon={s.from.icon} size={40} dark={dark} />
            <View className="shrink">
              <Text className={cn('font-sans-medium text-[15px]', ink)}>{s.from.name}</Text>
              <Text className={cn('text-[14px]', muted)} numberOfLines={1}>
                {s.from.line}
              </Text>
            </View>
          </View>
        </Animated.View>

        {/* 2 · The agent looks into it */}
        {t >= T.checks ? (
          <Animated.View entering={FadeIn.duration(300)}>
            <View className="flex-row items-center gap-2 pl-1">
              <View className="flex-row">
                {s.checks.map((c, i) => (
                  <View
                    key={c.label}
                    style={{
                      marginLeft: i ? -8 : 0,
                      transform: [{ rotate: i % 2 ? '-8deg' : '8deg' }],
                    }}
                  >
                    <Glyph logo={c.logo} icon={c.icon} size={26} dark={dark} />
                  </View>
                ))}
              </View>
              {t < T.note ? (
                <ActivityIndicator size="small" color={dark ? '#FFFFFF' : '#097BFF'} />
              ) : null}
              <Text className={cn('text-[13.5px]', muted)}>
                {t < T.note
                  ? `${s.checks[Math.min(s.checks.length - 1, Math.floor((t - T.checks) / 600))]?.label}…`
                  : `Checked ${s.checks.length} things`}
              </Text>
            </View>
          </Animated.View>
        ) : null}

        {/* 3 · Its note, written as it thinks */}
        {t >= T.note ? (
          <Animated.View entering={FadeInDown.duration(340)}>
            <View className="max-w-[500px] flex-row gap-2.5">
              <View className="h-7 w-7 overflow-hidden rounded-lg">
                <Mark size={28} />
              </View>
              <View
                className={cn(
                  'flex-1 rounded-[18px] rounded-tl-[6px] px-4 py-3',
                  dark ? 'bg-white' : 'bg-[#0B0B0C]',
                )}
              >
                <Typed
                  text={s.note}
                  className={cn(
                    'text-[15.5px] leading-[23px]',
                    dark ? 'text-[#0B0B0C]' : 'text-white',
                  )}
                />
              </View>
            </View>
          </Animated.View>
        ) : null}

        {/* 4 · The next step, waiting for your OK → done */}
        {t >= T.card ? (
          <Animated.View entering={ZoomIn.duration(260)} style={{ marginLeft: 38 }}>
            {t < T.done ? (
              <View
                className={cn(
                  'max-w-[460px] flex-row items-center gap-3 rounded-2xl border px-3.5 py-3',
                  dark ? 'border-white/15 bg-white/5' : 'border-[#CDD3DA] bg-white',
                )}
              >
                <Text className={cn('flex-1 text-[15px] leading-5', ink)}>{s.card}</Text>
                <Animated.View style={pressStyle}>
                  <View className="rounded-full bg-primary px-3.5 py-1.5">
                    <Text className="font-sans-semibold text-[14px] text-white">Approve</Text>
                  </View>
                </Animated.View>
              </View>
            ) : (
              <Animated.View entering={FadeIn.duration(260)}>
                <View className="flex-row items-center gap-2">
                  <View className="h-5 w-5 items-center justify-center rounded-full bg-success">
                    <Check size={12} color="#FFFFFF" strokeWidth={3} />
                  </View>
                  <Text className={cn('font-sans-medium text-[15px]', ink)}>{s.done}</Text>
                </View>
              </Animated.View>
            )}
          </Animated.View>
        ) : null}

        {/* 5 · The other side answers */}
        {s.reply && t >= T.reply ? (
          <Animated.View entering={FadeInDown.duration(340)}>
            <View className="flex-row items-center gap-2.5 self-end">
              <View
                className={cn(
                  'rounded-[18px] rounded-br-[6px] px-4 py-2.5',
                  dark ? 'bg-primary' : 'bg-primary',
                )}
              >
                <Text className="text-[15px] text-white">{s.reply.line}</Text>
              </View>
              <Glyph logo={s.reply.logo} icon={s.reply.icon} size={28} dark={dark} />
            </View>
          </Animated.View>
        ) : null}
      </View>
    </Animated.View>
  );
}

/** The brand panel: the headline, the scenes cycling, and a line on where it runs. */
export function Showcase({ header }: { header: (dark: boolean) => ReactNode }) {
  const [i, setI] = useState(0);
  const dark = i % 2 === 0;
  const tone = useSharedValue(1);
  useEffect(() => {
    tone.value = withTiming(dark ? 1 : 0, { duration: 180 });
    const t = setTimeout(() => setI((v) => (v + 1) % SCENES.length), T.next);
    return () => clearTimeout(t);
  }, [dark, tone]);
  const bg = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(tone.value, [0, 1], ['#FFFFFF', '#000000']),
    borderColor: interpolateColor(tone.value, [0, 1], ['#DCE1E6', '#000000']),
  }));
  const s = SCENES[i] as Scene;
  return (
    <Animated.View
      style={[
        bg,
        {
          flex: 1,
          borderRadius: 28,
          overflow: 'hidden',
          padding: 40,
          borderWidth: 1,
          boxShadow: '0 30px 60px -30px rgba(0,0,0,0.25)',
        },
      ]}
    >
      <View className="flex-1 justify-between">
        {header(dark)}
        <View className="min-h-[420px] justify-center overflow-hidden">
          <SceneView key={i} s={s} dark={dark} />
        </View>
        <View className="flex-row items-center justify-between">
          <Text className={cn('text-[13px]', dark ? 'text-white/45' : 'text-[#55595E]')}>
            Runs on its own computer (a Fly.io Sprite). Nothing leaves without your OK.
          </Text>
          <View className="flex-row gap-1.5">
            {SCENES.map((x, n) => (
              <View
                key={x.from.name}
                className={cn(
                  'h-1.5 rounded-full',
                  n === i ? 'w-5' : 'w-1.5',
                  dark ? (n === i ? 'bg-white' : 'bg-white/25') : n === i ? 'bg-ink' : 'bg-ink/25',
                )}
              />
            ))}
          </View>
        </View>
      </View>
    </Animated.View>
  );
}
