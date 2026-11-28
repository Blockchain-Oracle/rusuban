import { randomUUID } from 'expo-crypto';
import { openURL } from 'expo-linking';
import { router } from 'expo-router';
import {
  ArrowUpRight,
  CalendarPlus,
  Check,
  Clock3,
  Eye,
  Forward,
  MessageSquare,
  Phone,
  Reply,
  Search,
} from 'lucide-react-native';
import { Platform, Pressable, View } from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { BrandLogo } from '@/components/brand-logo';
import { Text } from '@/components/ui/text';
import { brandOf } from '@/lib/brands';
import { timeAgo } from '@/lib/format';
import {
  type Item,
  SOURCE_LOGO,
  type Suggestion,
  suggestionFor,
  summaryOf,
  useItemAction,
} from '@/lib/items';
import { justSwiped, swipeStarted } from '@/lib/swipe';

/** The icon that says what a step does (a reply arrow for a reply, a calendar for a date…). */
export function StepIcon({ s, size }: { s: Suggestion; size: number }) {
  const Icon =
    s.kind === 'snooze'
      ? Clock3
      : s.kind === 'done'
        ? Check
        : {
            reply: Reply,
            follow_up: Forward,
            schedule: CalendarPlus,
            research: Search,
            call: Phone,
            watch: Eye,
            brief: MessageSquare,
          }[s.key];
  return <Icon size={size} color="#FFFFFF" strokeWidth={2.2} />;
}

/**
 * An item's one suggested step and how to run it: a thread with the item attached (most send the
 * request at once), or remind/clear on the item itself. Every action covers the whole group.
 */
export function useItemStep(group: Item[]) {
  const act = useItemAction();
  const item = group[0] as Item;
  const ids = group.map((i) => i.id);
  const suggestion = suggestionFor(item);
  const run = (s: Suggestion = suggestion) => {
    if (s.kind === 'chat')
      return router.push({
        pathname: '/chat/[id]',
        params: { id: randomUUID(), item: item.id, step: s.key },
      });
    if (s.kind === 'snooze') return act.mutate({ ids, action: 'snooze', hours: 24 });
    return act.mutate({ ids, action: 'done' });
  };
  const clear = () => act.mutate({ ids, action: 'done' });
  return { suggestion, run, clear };
}

/**
 * One needs-you row: who, what it is, what it says (the summary), and one suggested next step,
 * with clearing it at the top right (or a swipe left on a phone). Repeats of one notice arrive as
 * a group and act together.
 */
export function ItemRow({ group, compact = false }: { group: Item[]; compact?: boolean }) {
  const item = group[0] as Item;
  const logo = SOURCE_LOGO[item.source];
  const { suggestion, run, clear } = useItemStep(group);
  const summary = summaryOf(item);
  const row = (
    <View className="gap-3 rounded-tile bg-surface px-3 py-3">
      <View className="flex-row items-start gap-3">
        <Pressable
          onPress={() =>
            justSwiped()
              ? undefined
              : router.push({ pathname: '/item/[id]', params: { id: item.id } })
          }
          accessibilityRole="button"
          className="flex-1 flex-row items-start gap-3 active:opacity-70"
        >
          <BrandLogo brand={brandOf(item)} size={36} />
          <View className="flex-1 gap-0.5">
            <View className="flex-row items-center gap-2">
              {/* The name comes first; where the line is short, the source gives way, then the time. */}
              <Text className="max-w-[64%] font-sans-medium text-[15px] text-ink" numberOfLines={1}>
                {item.sender ?? logo.name}
              </Text>
              <Text className="flex-1 text-right text-[12px] text-muted" numberOfLines={1}>
                {timeAgo(item.occurredAt)} · {logo.name}
              </Text>
            </View>
            <View className="flex-row items-center gap-2">
              <Text className="shrink text-[14px] text-ink" numberOfLines={1}>
                {item.title}
              </Text>
              {group.length > 1 ? (
                <View className="rounded-md bg-tab-card px-1.5 py-0.5">
                  <Text className="font-sans-medium text-[11px] text-muted">×{group.length}</Text>
                </View>
              ) : null}
            </View>
            {summary ? (
              <Text className="text-[14px] leading-5 text-muted" numberOfLines={compact ? 2 : 3}>
                {summary}
              </Text>
            ) : item.why ? (
              <Text className="text-[14px] leading-5 text-muted">{item.why}</Text>
            ) : null}
          </View>
        </Pressable>
        {compact ? null : (
          <Pressable
            onPress={clear}
            accessibilityRole="button"
            accessibilityLabel={`Clear: mark ${group.length > 1 ? 'these' : 'this'} done`}
            hitSlop={8}
            className="h-8 w-8 items-center justify-center rounded-full border border-line active:bg-tab-card web:hover:border-success web:hover:bg-success/10"
          >
            <Check size={15} color="#A3A3A3" strokeWidth={2.4} />
          </Pressable>
        )}
      </View>
      {compact ? null : (
        <View className="flex-row flex-wrap items-center gap-x-4 gap-y-2 pl-12">
          <Pressable
            onPress={() => run()}
            accessibilityRole="button"
            className="flex-row items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 active:opacity-80 web:hover:bg-primary/90"
          >
            <StepIcon s={suggestion} size={13} />
            <Text className="font-sans-medium text-[13px] text-primary-ink">
              {suggestion.label}
            </Text>
          </Pressable>
          {item.url ? (
            <Pressable
              onPress={() => void openURL(item.url as string)}
              accessibilityRole="link"
              className="flex-row items-center gap-1 active:opacity-70"
            >
              <Text className="text-[13px] text-muted">Open in {logo.name}</Text>
              <ArrowUpRight size={13} color="#A3A3A3" />
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
  // On a phone, swipe a row left to clear it (the top-right check does the same).
  if (Platform.OS === 'web' || compact) return row;
  return (
    <ReanimatedSwipeable
      friction={2}
      rightThreshold={64}
      overshootRight={false}
      onSwipeableOpenStartDrag={swipeStarted}
      onSwipeableOpen={clear}
      renderRightActions={() => (
        <View className="my-1 w-24 items-center justify-center gap-1 rounded-tile bg-success">
          <Check size={18} color="#FFFFFF" strokeWidth={2.4} />
          <Text className="font-sans-medium text-[12px] text-white">Clear</Text>
        </View>
      )}
    >
      {row}
    </ReanimatedSwipeable>
  );
}
