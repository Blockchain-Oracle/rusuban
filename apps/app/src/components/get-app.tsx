import { Smartphone, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { QrCode } from '@/components/qr';
import { Text } from '@/components/ui/text';
import { openSite, SITE_URL } from '@/lib/site';

const CLOSED = 'rusuban.getApp.closed';
const SHOW_AFTER_MS = 4_000;

/** Web only, never inside an installed app (Home Screen web app or the native apps). */
function browserOnly(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  if (window.matchMedia('(display-mode: standalone)').matches) return false;
  try {
    return localStorage.getItem(CLOSED) !== '1';
  } catch {
    return true;
  }
}

/**
 * The app on your phone, offered where it fits: on a computer, a small QR card in the corner a
 * few seconds in; in a phone's browser, a strip at the top. Closing it keeps it closed here.
 */
export function GetAppNudge({ narrow }: { narrow: boolean }) {
  const { height } = useWindowDimensions();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!browserOnly()) return;
    const t = setTimeout(() => setShow(true), narrow ? 0 : SHOW_AFTER_MS);
    return () => clearTimeout(t);
  }, [narrow]);
  const close = () => {
    try {
      localStorage.setItem(CLOSED, '1');
    } catch {}
    setShow(false);
  };
  if (!show) return null;
  if (narrow)
    return (
      <View className="flex-row items-center gap-3 border-b border-line bg-primary/10 px-4 py-2.5">
        <Smartphone size={16} color="#097BFF" />
        <Pressable onPress={() => openSite('/download')} className="flex-1">
          <Text className="text-[13.5px] text-ink">
            Get the app for notifications with Reply and Done{' '}
            <Text className="font-sans-semibold text-[13.5px] text-primary">Get it →</Text>
          </Text>
        </Pressable>
        <Pressable onPress={close} hitSlop={10} accessibilityLabel="Close">
          <X size={16} color="#A3A3A3" />
        </Pressable>
      </View>
    );
  // Short windows keep the sidebar for navigation.
  if (height < 720) return null;
  return (
    <View
      className="m-3 mt-0 gap-2.5 rounded-card border border-line bg-canvas p-3"
      accessibilityRole="none"
    >
      <View className="flex-row items-center gap-3">
        <QrCode value={`${SITE_URL}/download`} size={64} />
        <View className="flex-1 gap-0.5 pr-3">
          <Text className="font-sans-semibold text-[13.5px] text-ink">On your phone too</Text>
          <Text className="text-[12px] leading-[17px] text-muted">
            Scan for the app: notifications you can answer.
          </Text>
        </View>
      </View>
      <Pressable
        onPress={close}
        hitSlop={10}
        accessibilityLabel="Close"
        className="absolute right-2 top-2 rounded-md p-1 active:bg-tab-card"
      >
        <X size={13} color="#A3A3A3" />
      </Pressable>
    </View>
  );
}
