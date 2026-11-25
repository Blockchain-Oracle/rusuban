import { Image } from 'expo-image';
import { View } from 'react-native';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';
import { LOGOS } from '@/lib/logos';

/**
 * Real service logos in white rounded tiles, as on the ChronoTask boards. Files come from
 * packages/brand/logos; a missing logo falls back to the service's initial, never a fake mark.
 */
export function LogoTile({
  slug,
  name,
  size = 36,
  className,
}: {
  slug: string;
  name: string;
  size?: number;
  className?: string;
}) {
  const asset = LOGOS[slug];
  return (
    <View
      className={cn(
        'items-center justify-center rounded-tile border border-line bg-surface',
        className,
      )}
      style={{ width: size, height: size }}
    >
      {asset ? (
        <Image
          source={asset}
          style={{ width: size * 0.58, height: size * 0.58 }}
          contentFit="contain"
        />
      ) : (
        <Text className="font-sans-semibold text-muted" style={{ fontSize: size * 0.4 }}>
          {name.slice(0, 1)}
        </Text>
      )}
    </View>
  );
}
