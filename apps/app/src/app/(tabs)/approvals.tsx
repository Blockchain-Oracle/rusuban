import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApprovalCard } from '@/components/approval-card';
import { DottedCanvas } from '@/components/canvas';
import { Text } from '@/components/ui/text';
import { usePendingApprovals, useRecentApprovals } from '@/lib/approvals';

/** Approvals inbox (surfaces §4): waiting cards first, then recent decisions with their outcome. */
export default function Approvals() {
  const pending = usePendingApprovals();
  const recent = useRecentApprovals();
  const waiting = pending.data?.items ?? [];
  const decided = (recent.data?.items ?? []).filter((a) => a.status !== 'pending').slice(0, 15);
  return (
    <DottedCanvas>
      <SafeAreaView edges={['top']} className="flex-1">
        <ScrollView contentContainerClassName="mx-auto w-full max-w-[820px] gap-4 px-5 pb-10 pt-6">
          <Text className="font-sans-medium text-[28px] text-ink">Approvals</Text>
          {waiting.map((a) => (
            <ApprovalCard key={a.id} approval={a} />
          ))}
          {pending.data && !waiting.length ? (
            <View className="rounded-card border border-line bg-surface p-5">
              <Text className="text-[15px] text-muted">
                Nothing waiting. Anything your agent wants to send or change shows up here first.
              </Text>
            </View>
          ) : null}
          {decided.length ? (
            <Text className="mt-4 text-[11px] uppercase tracking-[1.5px] text-muted">Recent</Text>
          ) : null}
          {decided.map((a) => (
            <ApprovalCard key={a.id} approval={a} compact />
          ))}
        </ScrollView>
      </SafeAreaView>
    </DottedCanvas>
  );
}
