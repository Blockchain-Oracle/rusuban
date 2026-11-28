import { type Href, router, useLocalSearchParams } from 'expo-router';
import { ArrowRight, Eye, QrCode, Terminal } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { AuthFrame } from '@/components/auth-frame';
import { Mark } from '@/components/brand/mark';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';
import { openSite } from '@/lib/site';

const WORKS_WITH = [
  ['gmail', 'Gmail'],
  ['google-calendar', 'Calendar'],
  ['google-drive', 'Drive'],
  ['slack', 'Slack'],
  ['box', 'Box'],
  ['github', 'GitHub'],
] as const;

const DOORS: {
  title: string;
  line: string;
  /** No icon: the door shows Rusuban's own mark (this one starts your own Rusuban). */
  icon: typeof QrCode | null;
  href?: Href;
  site?: string;
  primary?: boolean;
}[] = [
  {
    title: 'Try it now',
    line: 'Your own agent for 24 hours. No sign-up, no keys.',
    icon: null,
    href: '/try',
    primary: true,
  },
  {
    title: 'Watch Abu’s agent live',
    line: 'A real agent at work right now, names hidden. Nothing to set up.',
    icon: Eye,
    href: '/viewer',
  },
  {
    title: 'Connect my agent',
    line: 'Scan the QR code your setup printed, or open its link.',
    icon: QrCode,
    href: '/connect',
  },
  {
    title: 'Set up my own',
    line: 'Run it on a Sprite in your Fly.io account.',
    icon: Terminal,
    site: '/docs/self-hosting',
  },
];

/**
 * The front door, the same for everyone (visitors, judges, developers, the owner): try an agent
 * of your own now, watch the owner's real agent read-only, connect the one your setup made, or set
 * one up; and sign in with email to an agent you already have.
 */
export default function Welcome() {
  // Just deleted their Cloud agent (You → Settings → Leave): say so, once, plainly.
  const { gone } = useLocalSearchParams<{ gone?: string }>();
  return (
    <AuthFrame>
      {gone ? (
        <View className="rounded-[16px] border border-line bg-surface px-4 py-3">
          <Text className="text-[14px] leading-5 text-ink">
            Your agent and everything it kept are gone.
          </Text>
        </View>
      ) : null}
      <View className="gap-3">
        <Text className="font-sans-medium text-[34px] leading-[40px] text-muted">
          Your own agent,{'\n'}
          <Text className="font-sans-medium text-[34px] leading-[40px] text-ink">
            on its own computer
          </Text>
        </Text>
        <Text className="text-[16px] leading-6 text-muted">
          It reads what you connect, tells you what matters, and gets the next step ready. Nothing
          leaves without your OK.
        </Text>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {WORKS_WITH.map(([slug, name]) => (
          <LogoTile key={slug} slug={slug} name={name} size={38} />
        ))}
      </View>
      <View className="gap-2.5">
        {DOORS.map((d) => {
          const Icon = d.icon;
          return (
            <Pressable
              key={d.title}
              onPress={() => (d.href ? router.push(d.href) : d.site ? openSite(d.site) : null)}
              accessibilityRole="button"
              className={cn(
                'flex-row items-center gap-4 rounded-[20px] border p-4 active:opacity-90',
                d.primary
                  ? 'border-primary bg-primary'
                  : 'border-line bg-surface web:hover:border-muted',
              )}
            >
              <View
                className={cn(
                  'h-11 w-11 items-center justify-center overflow-hidden rounded-tile',
                  Icon ? 'bg-primary/10' : 'bg-white',
                )}
              >
                {Icon ? (
                  <Icon size={20} color={d.primary ? '#FFFFFF' : '#097BFF'} strokeWidth={2.2} />
                ) : (
                  <Mark size={44} />
                )}
              </View>
              <View className="flex-1 gap-0.5">
                <Text
                  className={cn(
                    'font-sans-semibold text-[16px]',
                    d.primary ? 'text-primary-ink' : 'text-ink',
                  )}
                >
                  {d.title}
                </Text>
                <Text
                  className={cn(
                    'text-[13.5px] leading-5',
                    d.primary ? 'text-primary-ink/80' : 'text-muted',
                  )}
                >
                  {d.line}
                </Text>
              </View>
              <ArrowRight size={18} color={d.primary ? '#FFFFFF' : '#A3A3A3'} />
            </Pressable>
          );
        })}
      </View>
      <View className="flex-row flex-wrap items-center gap-x-1.5">
        <Text className="text-[14px] text-muted">Have an agent already?</Text>
        <Pressable onPress={() => router.push('/sign-in')} hitSlop={8}>
          <Text className="font-sans-medium text-[14px] text-primary">Sign in with email</Text>
        </Pressable>
      </View>
      <Pressable onPress={() => openSite('/docs')} className="self-start active:opacity-70">
        <Text className="text-[13px] text-muted">What is Rusuban? Read the docs →</Text>
      </Pressable>
    </AuthFrame>
  );
}
