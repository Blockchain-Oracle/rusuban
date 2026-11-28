import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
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

/** The one next step a case is waiting on, in words (the case page has the buttons). */
const NEXT: Partial<Record<Case['stage'], (amount: string | null, merchant: string) => string>> = {
  found: (amount) => (amount ? `Claim ${amount}` : 'Claim it'),
  drafted: () => 'Claim drafted · waiting for your OK',
  sent: (_a, merchant) => `Claim sent · waiting on ${merchant}`,
  replied: (_a, merchant) => `${merchant} replied · see what they said`,
};

export function CaseRow({ c }: { c: Case }) {
  const amount = caseAmount(c);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/case/[id]', params: { id: c.id } })}
      accessibilityRole="link"
      className="flex-row items-center gap-3 rounded-tile px-3 py-3 active:bg-tab-card web:hover:bg-nav-hover"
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
        {NEXT[c.stage] ? (
          <Text className="font-sans-medium text-[13px] text-primary" numberOfLines={1}>
            {NEXT[c.stage]?.(amount, c.merchant)}
          </Text>
        ) : null}
      </View>
      <View className="items-end gap-1">
        <Text className="font-sans-medium text-[15px] text-ink">{amount ?? '—'}</Text>
        <View className={cn('rounded-md px-2 py-0.5', STAGE_TONE[c.stage])}>
          <Text className="text-[11px] text-ink">{STAGE_LABEL[c.stage]}</Text>
        </View>
      </View>
      <ChevronRight size={16} color="#A3A3A3" />
    </Pressable>
  );
}
