import { openURL } from 'expo-linking';
import { type Href, router } from 'expo-router';
import {
  ArrowUpRight,
  Code2,
  Eye,
  Globe,
  Hash,
  LayoutGrid,
  Repeat,
  Search,
  X,
} from 'lucide-react-native';
import { useEffect } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  FadeOutUp,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/ui/text';
import {
  dismissToast,
  holdToast,
  resumeToast,
  TOAST_MS,
  TOAST_VERB,
  type Toast,
  useToasts,
} from '@/lib/toasts';

const LOOK: Record<string, { icon: typeof Hash; bg: string }> = {
  thread: { icon: Hash, bg: '#097BFF' },
  research: { icon: Search, bg: '#1EC7FA' },
  page: { icon: LayoutGrid, bg: '#FC9C06' },
  watcher: { icon: Eye, bg: '#1EC7FA' },
  routine: { icon: Repeat, bg: '#343233' },
  code: { icon: Code2, bg: '#343233' },
  browse: { icon: Globe, bg: '#097BFF' },
};

/**
 * Pop-ups for what the agent just started: top right on a computer, under the status bar on a
 * phone. Each opens what it made, closes itself, and stacks with the newest on top.
 */
export function Toaster() {
  const list = useToasts();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = Platform.OS === 'web' && width >= 720;
  if (!list.length) return null;
  return (
    <View
      pointerEvents="box-none"
      style={
        wide
          ? { position: 'absolute', top: 72, right: 20, width: 360, gap: 10, zIndex: 1000 }
          : {
              position: 'absolute',
              top: insets.top + 8,
              left: 12,
              right: 12,
              gap: 8,
              zIndex: 1000,
            }
      }
    >
      {list.map((t) => (
        <ToastCard key={t.id} t={t} />
      ))}
    </View>
  );
}

function ToastCard({ t }: { t: Toast }) {
  const look = LOOK[t.kind] ?? LOOK.thread;
  const Icon = look.icon;
  // The line under the card runs down while it waits to close.
  const left = useSharedValue(1);
  useEffect(() => {
    left.value = withTiming(0, { duration: TOAST_MS, easing: Easing.linear });
  }, [left]);
  const bar = useAnimatedStyle(() => ({ width: `${left.value * 100}%` }));
  const open = () => {
    dismissToast(t.id);
    // A file it saved (a Sheet in Drive) opens where it lives; everything else is in the app.
    if (/^https:\/\//.test(t.href)) void openURL(t.href);
    else router.push(t.href as Href);
  };
  return (
    <Animated.View
      entering={FadeInDown.springify().damping(18)}
      exiting={FadeOutUp.duration(180)}
      layout={LinearTransition.springify().damping(20)}
    >
      <Pressable
        onPress={open}
        onHoverIn={() => holdToast(t.id)}
        onHoverOut={() => resumeToast(t.id)}
        accessibilityRole="button"
        accessibilityLabel={`${TOAST_VERB[t.kind] ?? 'Started'}: ${t.title}. Open it.`}
        className="overflow-hidden rounded-tile border border-line bg-surface shadow-2xl active:opacity-90"
      >
        <View className="flex-row items-center gap-3 p-3 pr-2">
          <View
            className="h-9 w-9 items-center justify-center rounded-xl"
            style={{ backgroundColor: look.bg }}
          >
            <Icon size={16} color="#FFFFFF" strokeWidth={2.4} />
          </View>
          <View className="flex-1">
            <Text className="font-sans-medium text-[13.5px] text-ink">
              {TOAST_VERB[t.kind] ?? 'Started'}
            </Text>
            <Text className="text-[13px] text-muted" numberOfLines={1}>
              {t.title}
            </Text>
          </View>
          <View className="flex-row items-center gap-1 rounded-full bg-tab-card px-2.5 py-1">
            <Text className="text-[12px] text-primary">Open</Text>
            <ArrowUpRight size={12} color="#097BFF" />
          </View>
          <Pressable
            onPress={() => dismissToast(t.id)}
            hitSlop={10}
            accessibilityLabel="Close"
            className="h-7 w-7 items-center justify-center rounded-lg web:hover:bg-tab-card"
          >
            <X size={14} color="#A3A3A3" />
          </Pressable>
        </View>
        <View className="h-[3px] bg-tab-card">
          <Animated.View style={[{ height: 3, backgroundColor: look.bg }, bar]} />
        </View>
      </Pressable>
    </Animated.View>
  );
}
