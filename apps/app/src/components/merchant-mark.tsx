import { View } from 'react-native';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';
import { LOGOS } from '@/lib/logos';

/** Merchant domains we hold a real mark for (packages/brand/logos). */
const DOMAIN_LOGO: Record<string, string> = {
  'fly.io': 'fly',
  'github.com': 'github',
  'box.com': 'box',
  'slack.com': 'slack',
  'openai.com': 'openai',
  'anthropic.com': 'anthropic',
  'twilio.com': 'twilio',
  'elevenlabs.io': 'elevenlabs',
  'pinecone.io': 'pinecone',
};

const TONES = ['#097BFF', '#FC9C06', '#1EC7FA', '#343233', '#2BB673', '#FF4A2A'];

/**
 * A merchant's mark (R11): the real logo when we have it, otherwise a monogram on a colour fixed
 * by the domain, so the same merchant always looks the same. Never a made-up logo.
 */
export function MerchantMark({
  name,
  domain,
  size = 40,
}: {
  name: string;
  domain: string | null;
  size?: number;
}) {
  const slug = domain ? DOMAIN_LOGO[domain] : undefined;
  if (slug && LOGOS[slug]) return <LogoTile slug={slug} name={name} size={size} />;
  const key = domain ?? name;
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <View
      className="items-center justify-center rounded-tile"
      style={{ width: size, height: size, backgroundColor: TONES[h % TONES.length] }}
    >
      <Text className="font-sans-semibold text-white" style={{ fontSize: size * 0.42 }}>
        {name.trim().slice(0, 1).toUpperCase()}
      </Text>
    </View>
  );
}
