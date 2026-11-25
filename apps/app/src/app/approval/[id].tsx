import { router, useLocalSearchParams } from 'expo-router';
import { X } from 'lucide-react-native';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { Text } from '@/components/ui/text';
import { useApproval } from '@/lib/approvals';
import { RequirePaired } from '@/lib/session';

/**
 * Approval detail (surfaces §4): a native form sheet on iOS/Android, the ChronoTask slide-over
 * panel on web. Push notifications deep-link here.
 */
export default function ApprovalDetailScreen() {
  return (
    <RequirePaired>
      <ApprovalDetail />
    </RequirePaired>
  );
}

function ApprovalDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useApproval(id);
  const body = (
    <ScrollView contentContainerClassName="gap-4 p-5">
      <View className="flex-row items-center justify-between">
        <Text className="font-sans-medium text-[22px] text-ink">Approval</Text>
        <Pressable
          onPress={() => router.back()}
          hitSlop={12}
          className="h-9 w-9 items-center justify-center rounded-xl bg-tab-card"
        >
          <X size={18} color="#A3A3A3" />
        </Pressable>
      </View>
      {q.data ? (
        <ApprovalCard
          approval={q.data}
          onReplaced={(next) =>
            router.replace({ pathname: '/approval/[id]', params: { id: next } })
          }
        />
      ) : null}
      {q.isError ? (
        <Text className="text-[15px] text-danger">Couldn't load this approval.</Text>
      ) : null}
    </ScrollView>
  );
  if (Platform.OS !== 'web') return <View className="flex-1 bg-canvas">{body}</View>;
  return (
    <View className="flex-1 flex-row">
      <Pressable
        onPress={() => router.back()}
        className="flex-1 bg-black/40"
        accessibilityLabel="Close"
      />
      <View className="w-full max-w-[520px] border-l border-line bg-canvas shadow-2xl">{body}</View>
    </View>
  );
}
