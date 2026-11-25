import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import { ArrowRight } from 'lucide-react-native';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { LogoTile } from '@/components/logo-tile';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { greeting } from '@/lib/format';
import {
  groupItems,
  type Item,
  SOURCE_LOGO,
  startPrompt,
  useBrief,
  useNeedsYou,
  useNextEvents,
} from '@/lib/items';
import { headline } from '@/lib/money';
import { RequirePaired } from '@/lib/session';
import { secure } from '@/lib/storage';

export const FIRST_DAY_SEEN = 'rusuban.firstDaySeen';

/**
 * First day (surfaces §1, C1 + C3): right after pairing the agent speaks first with today's
 * brief, built from what it actually found. "Sounds right" goes Home; "Something's off" opens a
 * chat to correct it. Three first tasks come from the real brief, never from a template.
 */
export default function FirstDayScreen() {
  return (
    <RequirePaired>
      <FirstDay />
    </RequirePaired>
  );
}

const newChat = (params: Record<string, string>) =>
  router.push({ pathname: '/chat/[id]', params: { id: randomUUID(), ...params } });

function FirstDay() {
  const brief = useBrief();
  const needs = useNeedsYou();
  const events = useNextEvents();
  const groups = groupItems(needs.data?.items ?? []);
  const today = brief.data?.live.today ?? [];
  const couldnt = brief.data?.live.couldntCheck ?? [];
  const reading = brief.data?.pending ?? 0;
  const next = (events.data?.items ?? [])[0];

  // First tasks: the most urgent needs-you items, then prep for the next meeting.
  const tasks: { key: string; label: string; item: Item }[] = groups
    .slice(0, next ? 2 : 3)
    .map((g) => g[0] as Item)
    .map((i) => ({ key: i.id, label: i.why ?? i.title, item: i }));
  if (next && tasks.length < 3)
    tasks.push({ key: next.id, label: `Prep me for "${next.title}"`, item: next });

  const finish = async (to: '/(tabs)' | null) => {
    await secure.set(FIRST_DAY_SEEN, '1');
    if (to) router.replace(to);
  };

  return (
    <DottedCanvas>
      <SafeAreaView className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[640px] gap-6 px-5 py-10">
          <View className="flex-row items-center gap-3">
            <Mark size={36} />
            <View>
              <Text className="font-sans-medium text-[15px] text-ink">Rusuban</Text>
              <Text className="text-[13px] text-muted">Your agent · just now</Text>
            </View>
          </View>

          <View className="gap-4 rounded-card border border-line bg-surface p-5">
            <Text className="font-sans-medium text-[26px] leading-8 text-muted">
              {greeting()}.{' '}
              <Text className="font-sans-medium text-[26px] leading-8 text-ink">
                Here is your day so far.
              </Text>
            </Text>
            {brief.isPending || needs.isPending ? (
              <Text className="text-[15px] text-muted">Reading your inbox and calendar…</Text>
            ) : (
              <View className="gap-2.5">
                <Line strong={`${groups.length}`}>
                  {` thing${groups.length === 1 ? '' : 's'} need${groups.length === 1 ? 's' : ''} you`}
                </Line>
                <Line strong={`${brief.data?.live.canWait ?? 0}`}> can wait for later</Line>
                <Line strong={today.length ? `${today.length}` : 'Nothing'}>
                  {today.length
                    ? ` on your calendar today, first "${today[0]?.title}"`
                    : ' on your calendar today'}
                </Line>
                {brief.data?.live.money?.openCount ? (
                  <Line strong={headline(brief.data.live.money.open).main}>
                    {` owed to you across ${brief.data.live.money.openCount} case${brief.data.live.money.openCount === 1 ? '' : 's'}`}
                  </Line>
                ) : null}
                {reading ? (
                  <Line strong={`${reading}`}> more still being read; this list fills in live</Line>
                ) : null}
                {couldnt.map((c) => (
                  <Line key={c.source} strong={`Couldn't check ${c.source}`}>
                    {`: ${c.reason}`}
                  </Line>
                ))}
              </View>
            )}
            <Text className="text-[14px] leading-5 text-muted">
              I keep checking while you're away. Nothing goes out without your OK.
            </Text>
          </View>

          {tasks.length ? (
            <View className="gap-3">
              <Text className="font-sans-medium text-[15px] text-ink">Start with one of these</Text>
              {tasks.map((t, n) => {
                const logo = SOURCE_LOGO[t.item.source];
                return (
                  <Pressable
                    key={t.key}
                    onPress={() => {
                      void finish(null);
                      newChat({ item: t.item.id });
                    }}
                    accessibilityHint={startPrompt(t.item)}
                    className="flex-row items-center gap-3 rounded-tile border border-line bg-surface p-3 active:opacity-80"
                  >
                    <View className="h-8 w-8 items-center justify-center rounded-lg bg-primary">
                      <Text className="font-sans-medium text-[14px] text-primary-ink">{n + 1}</Text>
                    </View>
                    <Text className="flex-1 text-[15px] leading-5 text-ink" numberOfLines={2}>
                      {t.label}
                    </Text>
                    <LogoTile slug={logo.slug} name={logo.name} size={28} />
                    <ArrowRight size={16} color="#A3A3A3" />
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <View className="gap-3">
            <Button size="lg" onPress={() => void finish('/(tabs)')}>
              <Text>Sounds right</Text>
            </Button>
            <Button
              size="lg"
              variant="ghost"
              onPress={() => {
                void finish(null);
                newChat({ starter: 'off' });
              }}
            >
              <Text>Something's off</Text>
            </Button>
          </View>
        </ScrollView>
      </SafeAreaView>
    </DottedCanvas>
  );
}

function Line({ strong, children }: { strong: string; children: string }) {
  return (
    <View className="flex-row gap-3">
      <View className="mt-2 h-1.5 w-1.5 rounded-full bg-primary" />
      <Text className="flex-1 text-[15px] leading-6 text-ink">
        <Text className="font-sans-medium text-[15px] leading-6 text-ink">{strong}</Text>
        {children}
      </Text>
    </View>
  );
}
