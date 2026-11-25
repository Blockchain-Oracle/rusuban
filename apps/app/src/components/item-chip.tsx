import { X } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { SOURCE_LOGO, useItem } from '@/lib/items';

/** "About: <item>" on a chat message or above the composer; the title is plain text. */
export function ItemChip({
  itemId,
  onRemove,
  tone = 'surface',
}: {
  itemId: string;
  onRemove?: () => void;
  tone?: 'surface' | 'onPrimary';
}) {
  const q = useItem(itemId);
  if (!q.data) return null;
  const logo = SOURCE_LOGO[q.data.source];
  return (
    <View
      className={
        tone === 'onPrimary'
          ? 'flex-row items-center gap-2 self-start rounded-lg bg-white/15 py-1 pl-1 pr-2'
          : 'flex-row items-center gap-2 self-start rounded-lg bg-tab-card py-1 pl-1 pr-2'
      }
    >
      <LogoTile slug={logo.slug} name={logo.name} size={20} />
      <Text
        className={
          tone === 'onPrimary'
            ? 'max-w-[260px] text-[13px] text-primary-ink'
            : 'max-w-[260px] text-[13px] text-ink'
        }
        numberOfLines={1}
      >
        {q.data.title}
      </Text>
      {onRemove ? (
        <Pressable onPress={onRemove} hitSlop={8} accessibilityLabel="Remove">
          <X size={13} color="#A3A3A3" />
        </Pressable>
      ) : null}
    </View>
  );
}
