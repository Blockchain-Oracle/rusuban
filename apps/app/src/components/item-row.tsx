import { router } from 'expo-router';
import { Check, Clock3, EyeOff } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { timeAgo } from '@/lib/format';
import { type Item, SOURCE_LOGO, startPrompt, useItemAction } from '@/lib/items';

/** One needs-you item (surfaces §2): logo, sender, why, and Start / Snooze / Hide / Done. */
export function ItemRow({ item }: { item: Item }) {
  const act = useItemAction();
  const logo = SOURCE_LOGO[item.source];
  const start = () =>
    router.push({
      pathname: '/chat/[id]',
      params: { id: crypto.randomUUID(), prompt: startPrompt(item) },
    });
  return (
    <View className="gap-3 rounded-tile px-3 py-3">
      <View className="flex-row items-start gap-3">
        <LogoTile slug={logo.slug} name={logo.name} size={36} />
        <View className="flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Text className="flex-1 font-sans-medium text-[15px] text-ink" numberOfLines={1}>
              {item.sender ?? logo.name}
            </Text>
            <Text className="text-[12px] text-muted">{timeAgo(item.occurredAt)}</Text>
          </View>
          <Text className="text-[14px] text-ink" numberOfLines={1}>
            {item.title}
          </Text>
          {item.why ? <Text className="text-[14px] leading-5 text-muted">{item.why}</Text> : null}
        </View>
      </View>
      <View className="flex-row flex-wrap gap-2 pl-12">
        <Pressable onPress={start} className="rounded-lg bg-primary px-3 py-1.5 active:opacity-80">
          <Text className="font-sans-medium text-[13px] text-primary-ink">
            {item.source === 'gmail' ? 'Reply' : 'Start'}
          </Text>
        </Pressable>
        <Chip
          icon={Clock3}
          label="Tomorrow"
          onPress={() => act.mutate({ id: item.id, action: 'snooze', hours: 24 })}
        />
        <Chip
          icon={EyeOff}
          label="Hide 30 d"
          onPress={() => act.mutate({ id: item.id, action: 'hide' })}
        />
        <Chip
          icon={Check}
          label="Done"
          onPress={() => act.mutate({ id: item.id, action: 'done' })}
        />
      </View>
    </View>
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
