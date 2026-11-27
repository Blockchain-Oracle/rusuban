import { Image } from 'expo-image';
import { View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { type Brand, useBrandLogo } from '@/lib/brands';
import { LOGOS } from '@/lib/logos';

/** Monogram colours, picked by name so one brand always gets the same one. */
const TINTS = [
  '#097BFF',
  '#FC9C06',
  '#1EC7FA',
  '#2BB673',
  '#8B5CF6',
  '#EF4444',
  '#0EA5E9',
  '#F59E0B',
];
const tintOf = (s: string) =>
  TINTS[[...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS.length] ?? TINTS[0];

/**
 * The real logo of the service something is about: a brand file when we ship one, otherwise the
 * logo the agent fetched; when there is none, a coloured monogram (never a fake mark).
 */
export function BrandLogo({ brand, size = 36 }: { brand: Brand; size?: number }) {
  const remote = useBrandLogo(brand.slug);
  if (LOGOS[brand.slug]) return <LogoTile slug={brand.slug} name={brand.name} size={size} />;
  if (remote.data)
    return (
      <View
        className="items-center justify-center rounded-tile border border-line bg-white"
        style={{ width: size, height: size }}
      >
        <Image
          source={{ uri: remote.data }}
          style={{ width: size * 0.6, height: size * 0.6 }}
          contentFit="contain"
        />
      </View>
    );
  const tint = tintOf(brand.name);
  return (
    <View
      className="items-center justify-center rounded-tile"
      style={{ width: size, height: size, backgroundColor: `${tint}1F` }}
    >
      <Text className="font-sans-semibold" style={{ fontSize: size * 0.42, color: tint }}>
        {brand.name.slice(0, 1).toUpperCase()}
      </Text>
    </View>
  );
}
