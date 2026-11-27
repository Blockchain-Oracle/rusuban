import { randomUUID } from 'expo-crypto';
import { openURL } from 'expo-linking';
import { router } from 'expo-router';
import { Check, Clock3, ExternalLink, EyeOff } from 'lucide-react-native';
import { Platform, Pressable, View } from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { BrandLogo } from '@/components/brand-logo';
import { Text } from '@/components/ui/text';
import { brandOf } from '@/lib/brands';
import { timeAgo } from '@/lib/format';
import { canReply, type Item, SOURCE_LOGO, useItemAction } from '@/lib/items';

/**
 * One needs-you row: logo, sender, why, and the actions that fit the item.
 * Mail from a person gets Reply; notices get Ask. Repeats of one notice arrive as a group and
 * every action applies to the whole group.
 */
export function ItemRow({ group, compact = false }: { group: Item[]; compact?: boolean }) {
  const act = useItemAction();
  const item = group[0] as Item;
  const logo = SOURCE_LOGO[item.source];
  const ids = group.map((i) => i.id);
  const all = (a: { action: 'hide' | 'done' } | { action: 'snooze'; hours: number }) =>
    act.mutate({ ids, ...a });
  const start = () =>
    router.push({
      pathname: '/chat/[id]',
      params: { id: randomUUID(), item: item.id },
    });
  const row = (
    <View className="gap-3 rounded-tile bg-surface px-3 py-3">
      <Pressable
        onPress={() => router.push({ pathname: '/item/[id]', params: { id: item.id } })}
        accessibilityRole="button"
        className="flex-row items-start gap-3 active:opacity-70"
      >
        <BrandLogo brand={brandOf(item)} size={36} />
        <View className="flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Text className="flex-1 font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {item.sender ?? logo.name}
            </Text>
            <Text className="text-[12px] text-muted">
              {logo.name} · {timeAgo(item.occurredAt)}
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
          {item.why ? <Text className="text-[14px] leading-5 text-muted">{item.why}</Text> : null}
        </View>
      </Pressable>
      {compact ? null : (
        <View className="flex-row flex-wrap gap-2 pl-12">
          <Pressable
            onPress={start}
            className="rounded-lg bg-primary px-3 py-1.5 active:opacity-80"
          >
            <Text className="font-sans-medium text-[13px] text-primary-ink">
              {canReply(item) ? 'Reply' : 'Ask'}
            </Text>
          </Pressable>
          {item.url ? (
            <Chip
              icon={ExternalLink}
              label="Open"
              onPress={() => void openURL(item.url as string)}
            />
          ) : null}
          <Chip
            icon={Clock3}
            label="Tomorrow"
            onPress={() => all({ action: 'snooze', hours: 24 })}
          />
          <Chip icon={EyeOff} label="Hide 30 d" onPress={() => all({ action: 'hide' })} />
          <Chip icon={Check} label="Done" onPress={() => all({ action: 'done' })} />
        </View>
      )}
    </View>
  );
  // On a phone, swipe a row left to mark it done (the web keeps the Done button).
  if (Platform.OS === 'web' || compact) return row;
  return (
    <ReanimatedSwipeable
      friction={2}
      rightThreshold={64}
      overshootRight={false}
      onSwipeableOpen={() => all({ action: 'done' })}
      renderRightActions={() => (
        <View className="my-1 w-24 items-center justify-center gap-1 rounded-tile bg-success">
          <Check size={18} color="#FFFFFF" strokeWidth={2.4} />
          <Text className="font-sans-medium text-[12px] text-white">Done</Text>
        </View>
      )}
    >
      {row}
    </ReanimatedSwipeable>
  );
}

function Chip({
  icon: Icon,
  label,
  onPress,
}: {
  icon: typeof Check;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      className="flex-row items-center gap-1.5 rounded-lg bg-tab-card px-3 py-1.5 active:opacity-70"
    >
      <Icon size={13} color="#A3A3A3" />
      <Text className="text-[13px] text-muted">{label}</Text>
    </Pressable>
  );
}
