import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { Eye, Globe, type LucideIcon, Phone, Search } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Action, Sheet } from '@/components/sheet';
import { Text } from '@/components/ui/text';
import { RequirePaired } from '@/lib/session';
import { useStartThread } from '@/lib/threads';

/**
 * Starting a job is saying it, the way you'd ask a person: what to watch, who to call, what to
 * find out, what to do on the web. The agent finds the page, the number or the sources itself,
 * asks back only what it must, and anything outward still waits for a card.
 */
const KINDS: Record<
  string,
  {
    label: string;
    title: [string, string];
    icon: LucideIcon;
    hint: string;
    examples: string[];
    lead: string;
  }
> = {
  watch: {
    label: 'Watch something',
    title: ['Watch,', 'and tell me when'],
    icon: Eye,
    hint: 'A price, a restock, a new listing, tickets, a job posting, a page that changes. Say it in your words; a link helps but isn’t needed.',
    examples: [
      'Tell me when the iPhone 17 Pro 256GB is back in stock at Slot',
      'Tell me when Lagos to London flights in December drop under ₦900,000',
      'Tell me when a new engineering job is posted on stripe.com/jobs',
    ],
    lead: 'Watch this for me and tell me when it happens: ',
  },
  call: {
    label: 'Call a business',
    title: ['Call,', 'and get it sorted'],
    icon: Phone,
    hint: 'Who to call and what to ask or settle. It finds the number if you don’t have it, and the call waits for your OK.',
    examples: [
      'Call Chicken Republic Lekki and ask if they deliver to Ajah tonight',
      'Call my pharmacy and ask if they have amoxicillin 500mg in stock',
      'Call the hotel and move my booking to Friday',
    ],
    lead: 'Call for me: ',
  },
  research: {
    label: 'Research',
    title: ['Research,', 'with sources checked'],
    icon: Search,
    hint: 'A question to answer from the web and papers. Every quote in the brief is checked word for word.',
    examples: [
      'Does green tea help you sleep? What do the studies say?',
      'Which standing desks hold up best for back pain, under ₦400,000?',
      'Latest research papers on AI agents for healthcare in Africa',
    ],
    lead: 'Research this: ',
  },
  browse: {
    label: 'Web errand',
    title: ['On the web,', 'done for you'],
    icon: Globe,
    hint: 'Something to do on a site: find, compare, fill a basket. It stops before paying and anything that commits waits for your OK.',
    examples: [
      'Find the cheapest return flight Lagos to Accra next weekend',
      'Put a 2kg bag of basmati rice and olive oil in a basket on Jumia, under ₦30,000',
      'Find three dentists near Lekki Phase 1 with Saturday openings',
    ],
    lead: '',
  },
};

export default function StartScreen() {
  const { kind } = useLocalSearchParams<{ kind: string }>();
  const k = KINDS[kind ?? ''] ?? KINDS.research;
  return (
    <RequirePaired>
      <Sheet label={k?.label ?? 'Start'}>{k ? <Start k={k} /> : null}</Sheet>
    </RequirePaired>
  );
}

function Start({ k }: { k: (typeof KINDS)[string] & {} }) {
  const [text, setText] = useState('');
  // One id per request, kept across retries of the same words (sent twice, it's one thread);
  // words edited after a failed try are a new request with a new id.
  const [attempt, setAttempt] = useState<{ id: string; text: string } | null>(null);
  const start = useStartThread();
  const go = () => {
    const words = text.trim();
    if (words.length < 3 || start.isPending) return;
    const full = `${k.lead}${words}`;
    const a = attempt?.text === full ? attempt : { id: randomUUID(), text: full };
    setAttempt(a);
    start.mutate(
      { id: a.id, text: a.text },
      {
        onSuccess: (r) =>
          router.replace({ pathname: '/chat/[id]', params: { id: r.conversationId } }),
      },
    );
  };
  const Icon = k.icon;
  return (
    <View className="gap-5">
      <View className="flex-row items-center gap-3">
        <View className="h-10 w-10 items-center justify-center rounded-tile bg-primary/10">
          <Icon size={19} color="#097BFF" />
        </View>
        <Text className="flex-1 font-sans-medium text-[24px] leading-8 text-muted">
          {k.title[0]}{' '}
          <Text className="font-sans-medium text-[24px] leading-8 text-ink">{k.title[1]}</Text>
        </Text>
      </View>
      <Text className="text-[14px] leading-5 text-muted">{k.hint}</Text>
      <TextInput
        value={text}
        onChangeText={setText}
        multiline
        autoFocus
        textAlignVertical="top"
        placeholder={k.examples[0]}
        placeholderTextColor="#A3A3A3"
        className="min-h-[110px] rounded-xl border border-line bg-surface px-3.5 py-3 font-sans text-[15px] leading-6 text-ink"
      />
      <View className="gap-2">
        <Text className="text-[13px] text-muted">Or start from one of these</Text>
        {k.examples.map((e) => (
          <Pressable
            key={e}
            onPress={() => setText(e)}
            className="rounded-tile border border-line bg-surface px-3.5 py-2.5 active:bg-tab-card web:hover:bg-nav-hover"
          >
            <Text className="text-[14px] leading-5 text-ink">{e}</Text>
          </Pressable>
        ))}
      </View>
      <View className="gap-2">
        <View className="flex-row">
          <Action
            label={start.isPending ? 'Starting…' : 'Start'}
            primary
            disabled={text.trim().length < 3 || start.isPending}
            onPress={go}
          />
        </View>
        {start.isError ? (
          <Text className="text-[13px] text-danger">
            Couldn't reach your agent. Tap Start again: it won't start twice.
          </Text>
        ) : null}
      </View>
    </View>
  );
}
