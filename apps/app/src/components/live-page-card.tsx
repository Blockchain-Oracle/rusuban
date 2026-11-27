import { router } from 'expo-router';
import { LayoutDashboard, Maximize2 } from 'lucide-react-native';
import { ActivityIndicator, Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { AppFrame } from '@/components/app-frame';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';
import { useMiniApp } from '@/lib/code';

/**
 * A live page right in the thread: while it builds, its latest step; once there is a page, the
 * page itself (sandboxed, read-only) with Full screen. Before it's published the owner sees a
 * private preview with their own data, and publishing still waits for their OK.
 */
export function LivePageCard({ id }: { id: string }) {
  const { width } = useWindowDimensions();
  const base = useMiniApp(id, false);
  const a = base.data?.app;
  // Not published yet: the owner's own preview of the draft.
  const wantPreview = a?.status === 'review' && !base.data?.doc;
  const q = useMiniApp(id, wantPreview);
  const d = q.data ?? base.data;
  if (!d) {
    return (
      <View className="h-24 w-[640px] max-w-full items-center justify-center rounded-card border border-line bg-surface">
        {base.isError ? (
          <Text className="text-[14px] text-muted">This live page is gone.</Text>
        ) : (
          <ActivityIndicator color="#FC9C06" />
        )}
      </View>
    );
  }
  const app = d.app;
  const building = app.status === 'building';
  const last = app.steps.at(-1)?.text;
  const status = building
    ? `Building${last ? ` · ${last}` : '…'}`
    : app.status === 'review'
      ? 'Preview with your data · publishing waits for your OK'
      : app.status === 'published'
        ? `Live · v${app.publishedVersion ?? 1}`
        : app.status === 'failed'
          ? "Couldn't build it"
          : 'Archived';
  const full = () => router.push({ pathname: '/page/[id]', params: { id } });
  const details = () => router.push({ pathname: '/mini-app/[id]', params: { id } });

  return (
    <View className="w-[640px] max-w-full overflow-hidden rounded-card border border-line bg-surface">
      <View className="flex-row items-center gap-3 px-3.5 py-3">
        <View className="h-10 w-10 items-center justify-center rounded-tile bg-orange/15">
          {building ? (
            <ActivityIndicator size="small" color="#FC9C06" />
          ) : (
            <LayoutDashboard size={18} color="#FC9C06" />
          )}
        </View>
        <Pressable onPress={details} className="flex-1 gap-0.5 active:opacity-70">
          <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
            {app.title}
          </Text>
          <Text
            className={cn('text-[12.5px]', app.status === 'failed' ? 'text-danger' : 'text-muted')}
            numberOfLines={1}
          >
            {status}
          </Text>
        </Pressable>
        {d.doc ? (
          <Pressable
            onPress={full}
            accessibilityRole="button"
            accessibilityLabel="Open the live page full screen"
            className="flex-row items-center gap-1.5 rounded-full bg-tab-card px-3 py-1.5 active:opacity-70 web:hover:bg-nav-hover"
          >
            <Maximize2 size={13} color="#097BFF" />
            {width >= 520 ? <Text className="text-[13px] text-ink">Full screen</Text> : null}
          </Pressable>
        ) : null}
      </View>
      {d.doc ? (
        <View className="border-t border-line bg-canvas p-2">
          <AppFrame doc={d.doc} height={Platform.OS === 'web' ? 380 : 300} title={app.title} />
        </View>
      ) : null}
      {app.status === 'review' ? (
        <Pressable
          onPress={details}
          className="border-t border-line px-3.5 py-2.5 active:opacity-70 web:hover:bg-tab-card"
        >
          <Text className="text-[13px] text-primary">Review and publish →</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
