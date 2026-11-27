import { Brain, Eye, Mail, Newspaper, Search } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { ConnectSheet, type ConnectTarget } from '@/components/connect-sheet';
import { Text } from '@/components/ui/text';
import { hideSuggestions } from '@/lib/first-run';
import { useConnections } from '@/lib/you';

interface Task {
  key: string;
  icon: typeof Search;
  title: string;
  line: string;
  /** Sent as is (send), put in the composer to finish (fill), or an account to connect. */
  mode: 'send' | 'fill' | 'connect';
  prompt?: string;
}

const TASKS: Task[] = [
  {
    key: 'hn',
    icon: Newspaper,
    title: 'What’s worth reading today',
    line: 'The three most interesting stories on Hacker News, and why they matter',
    mode: 'send',
    prompt:
      'What are the three most interesting stories on Hacker News right now, and why do they matter?',
  },
  {
    key: 'research',
    icon: Search,
    title: 'Compare before you buy',
    line: 'The best-reviewed noise-cancelling headphones under $200',
    mode: 'send',
    prompt:
      'Compare the three best-reviewed noise-cancelling headphones under $200: price, battery life, and what reviewers complain about.',
  },
  {
    key: 'watch',
    icon: Eye,
    title: 'Watch a price for you',
    line: 'Paste a product link; I check it and tell you when it drops',
    mode: 'fill',
    prompt: 'Watch this page and tell me when the price drops: ',
  },
  {
    key: 'gmail',
    icon: Mail,
    title: 'Find money you’re owed',
    line: 'Connect Gmail: refunds owed, price rises and trials about to bill',
    mode: 'connect',
  },
  {
    key: 'remember',
    icon: Brain,
    title: 'Tell me how you like things',
    line: '“I prefer short emails and meetings in the morning”',
    mode: 'send',
    prompt: 'Remember that I prefer short emails and meetings in the morning.',
  },
];

/**
 * Tasks I could help with: real requests a new owner can run with one tap, so nobody has to
 * guess what to ask first. Connect Gmail shows only while Gmail isn't connected.
 */
export function Suggestions({
  onSend,
  onFill,
}: {
  onSend: (text: string) => void;
  onFill: (text: string) => void;
}) {
  const gmail = (useConnections().data?.items ?? []).find((c) => c.id === 'gmail');
  const [connecting, setConnecting] = useState<ConnectTarget | null>(null);
  const two = useWindowDimensions().width >= 700;
  const needsGmail = gmail ? gmail.state === 'missing' : false;
  const tasks = TASKS.filter((t) =>
    t.key === 'gmail' ? needsGmail : t.key !== 'remember' || !needsGmail,
  ).slice(0, 4);

  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between px-1">
        <Text className="text-[12px] uppercase tracking-[1.2px] text-muted">
          Tasks I could help with
        </Text>
        <Pressable onPress={hideSuggestions} hitSlop={8} accessibilityRole="button">
          <Text className="text-[13px] text-muted">Hide</Text>
        </Pressable>
      </View>
      <View className="flex-row flex-wrap gap-2.5">
        {tasks.map((t) => {
          const Icon = t.icon;
          const go = () => {
            if (t.mode === 'connect') setConnecting({ slug: 'gmail', name: 'Gmail' });
            else if (t.mode === 'fill') onFill(t.prompt ?? '');
            else onSend(t.prompt ?? '');
          };
          return (
            <Pressable
              key={t.key}
              onPress={go}
              accessibilityRole="button"
              accessibilityLabel={`${t.title}: ${t.line}`}
              className="flex-row items-center gap-3 rounded-card border border-line bg-surface p-3.5 active:opacity-80 web:hover:border-muted"
              style={{ width: two ? '49%' : '100%', flexGrow: 1 }}
            >
              <View className="h-10 w-10 items-center justify-center rounded-tile bg-primary/10">
                <Icon size={18} color="#097BFF" />
              </View>
              <View className="flex-1 gap-0.5">
                <Text className="font-sans-medium text-[14.5px] text-ink">{t.title}</Text>
                <Text className="text-[13px] leading-[18px] text-muted" numberOfLines={2}>
                  {t.line}
                </Text>
              </View>
              <View className="rounded-full bg-primary px-3 py-1.5">
                <Text className="font-sans-medium text-[12.5px] text-primary-ink">
                  {t.mode === 'connect' ? 'Connect' : t.mode === 'fill' ? 'Add link' : 'Start'}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <ConnectSheet target={connecting} onClose={() => setConnecting(null)} />
    </View>
  );
}
