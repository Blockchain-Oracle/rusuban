import { View } from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { useApproval } from '@/lib/approvals';

/**
 * A card by its id, compact, where the thing it acts on is shown: under the tool call that made
 * it, under a note (a call's calendar card), on a job's page.
 */
export function InlineApproval({ id }: { id: string }) {
  const q = useApproval(id);
  if (!q.data) return <View className="h-24 rounded-card border border-line bg-surface" />;
  return <ApprovalCard approval={q.data} compact />;
}
