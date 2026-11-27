import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { MerchantMark } from '@/components/merchant-mark';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';
import { type Case, caseAmount, KIND_LABEL, STAGE_LABEL } from '@/lib/money';

/** One money-back case: merchant, what kind, what's at stake, and where it stands. */
const STAGE_TONE: Record<Case['stage'], string> = {
  found: 'bg-orange/15',
  drafted: 'bg-primary/15',
  sent: 'bg-cyan/15',
  replied: 'bg-primary/15',
  resolved: 'bg-[#2BB673]/15',
  dismissed: 'bg-tab-card',
};

export function CaseRow({ c }: { c: Case }) {
  const amount = caseAmount(c);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/case/[id]', params: { id: c.id } })}
      className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:opacity-70"
    >
      <MerchantMark name={c.merchant} domain={c.merchantDomain} size={40} />
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text className="font-sans-medium text-[15px] text-ink" numberOfLines={1}>
            {c.merchant}
          </Text>
          <Text className="text-[12px] text-muted">{KIND_LABEL[c.kind]}</Text>
        </View>
        <Text className="text-[14px] text-muted" numberOfLines={1}>
          {c.summary}
        </Text>
      </View>
      <View className="items-end gap-1">
        <Text className="font-sans-medium text-[15px] text-ink">{amount ?? '—'}</Text>
        <View className={cn('rounded-md px-2 py-0.5', STAGE_TONE[c.stage])}>
          <Text className="text-[11px] text-ink">{STAGE_LABEL[c.stage]}</Text>
        </View>
      </View>
    </Pressable>
  );
}
