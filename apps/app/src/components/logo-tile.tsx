import { Image } from 'expo-image';
import { useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/ui/text';
import { APP_LOGOS } from '@/lib/app-logos';
import { cn } from '@/lib/cn';
import { LOGOS } from '@/lib/logos';

/** Composio's slugs for apps that have a bundled logo under another name. */
const ALIAS: Record<string, string> = {
  googlecalendar: 'google-calendar',
  googledrive: 'google-drive',
};

/**
 * Real service logos in white rounded tiles. Files come from packages/brand/logos; any other
 * service (a connected app, a sender's company) uses its logo from Composio's logo service or the
 * URL given. A logo that doesn't load falls back to the service's initial, never a fake mark.
 */
export function LogoTile({
  slug,
  name,
  size = 36,
  className,
  uri,
}: {
  slug: string;
  name: string;
  size?: number;
  className?: string;
  /** A logo URL (https) for services without a bundled file. */
  uri?: string | null;
}) {
  const asset = LOGOS[slug] ?? LOGOS[ALIAS[slug] ?? ''];
  const [failed, setFailed] = useState(false);
  const remote = !asset && !failed ? (uri ?? APP_LOGOS.get(slug) ?? null) : null;
  return (
    <View
      className={cn(
        'items-center justify-center rounded-tile border border-line bg-white',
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
      ) : remote ? (
        <Image
          source={{ uri: remote }}
          style={{ width: size * 0.62, height: size * 0.62 }}
          contentFit="contain"
          cachePolicy="memory-disk"
          onError={() => setFailed(true)}
          accessibilityLabel={name}
        />
      ) : (
        <Text className="font-sans-semibold text-muted" style={{ fontSize: size * 0.4 }}>
          {name.slice(0, 1)}
        </Text>
      )}
    </View>
  );
}
