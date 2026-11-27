import { router, useLocalSearchParams } from 'expo-router';
import { LayoutDashboard, PanelRight, X } from 'lucide-react-native';
import { ActivityIndicator, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppFrame } from '@/components/app-frame';
import { Text } from '@/components/ui/text';
import { useMiniApp } from '@/lib/code';
import { RequirePaired } from '@/lib/session';

/**
 * A live page full screen: the page fills the window under a slim bar (title, its details,
 * close). The owner sees the published version, or their private preview before publishing.
 */
export default function LivePageFull() {
  return (
    <RequirePaired>
      <Full />
    </RequirePaired>
  );
}

const BAR = 56;

function Full() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const base = useMiniApp(id, false);
  const wantPreview = base.data?.app.status === 'review' && !base.data.doc;
  const q = useMiniApp(id, wantPreview);
  const d = q.data ?? base.data;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const frame = Math.max(320, height - insets.top - insets.bottom - BAR);
  return (
    <View className="flex-1 bg-canvas" style={{ paddingTop: insets.top }}>
      <View
        className="flex-row items-center gap-3 border-b border-line px-4"
        style={{ height: BAR }}
      >
        <View className="h-8 w-8 items-center justify-center rounded-lg bg-orange/15">
          <LayoutDashboard size={15} color="#FC9C06" />
        </View>
        <View className="flex-1">
          <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
            {d?.app.title ?? 'Live page'}
          </Text>
          {d ? (
            <Text className="text-[12px] text-muted" numberOfLines={1}>
              {d.preview
                ? 'Preview with your data · only you can see it'
                : `Live · v${d.app.publishedVersion ?? 1}`}
            </Text>
          ) : null}
        </View>
        <Pressable
          onPress={() => router.replace({ pathname: '/mini-app/[id]', params: { id: id ?? '' } })}
          accessibilityLabel="Details, versions and sharing"
          className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70"
        >
          <PanelRight size={13} color="#A3A3A3" />
          <Text className="text-[13px] text-muted">Details</Text>
        </Pressable>
        <Pressable
          onPress={close}
          hitSlop={10}
          accessibilityLabel="Close"
          className="h-9 w-9 items-center justify-center rounded-xl bg-tab-card"
        >
          <X size={18} color="#A3A3A3" />
        </Pressable>
      </View>
      {d?.doc ? (
        <View className="flex-1 p-2" style={{ paddingBottom: insets.bottom + 8 }}>
          <AppFrame doc={d.doc} height={frame - 16} title={d.app.title} />
        </View>
      ) : (
        <View className="flex-1 items-center justify-center gap-2">
          {base.isError ? (
            <Text className="text-[15px] text-muted">Couldn't load this live page.</Text>
          ) : d && !d.doc ? (
            <Text className="text-[15px] text-muted">There's no page to show yet.</Text>
          ) : (
            <ActivityIndicator color="#FC9C06" />
          )}
        </View>
      )}
    </View>
  );
}
