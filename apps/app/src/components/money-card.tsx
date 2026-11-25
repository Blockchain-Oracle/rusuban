import { router } from 'expo-router';
import { ArrowRight, Search } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { GradientFill } from '@/components/gradient-fill';
import { Text } from '@/components/ui/text';
import { headline, useMoney, useScan } from '@/lib/money';

/**
 * Money found (surfaces §2, C6): the ChronoTask orange card. One big number owed to the owner,
 * the count of open cases, Review; before any case, an honest "No money found yet · Scan".
 */
export function MoneyCard() {
  const q = useMoney();
  const scan = useScan();
  const m = q.data;
  const owed = m ? headline(m.open) : null;
  const recovered = m ? headline(m.recovered) : null;
  const hasRecovered = Boolean(m && Object.values(m.recovered).some((v) => v > 0));

  return (
    <View className="overflow-hidden rounded-card">
      <GradientFill from="#FC9C06" to="#FDC93A" />
      <View className="gap-4 p-5">
        <View className="flex-row items-center justify-between">
          <Text className="font-sans-medium text-[15px] text-night">Money found</Text>
          {m?.scanning ? (
            <View className="rounded-full bg-white/40 px-2.5 py-1">
              <Text className="text-[12px] text-night">Scanning your inbox…</Text>
            </View>
          ) : null}
        </View>
        {m && m.openCount > 0 ? (
          <>
            <View className="gap-1">
              <Text className="font-sans-semibold text-[40px] leading-[46px] text-night">
                {owed?.main}
              </Text>
              <Text className="text-[14px] text-night/70">
                {owed?.more.length ? `+ ${owed.more.join(' + ')} · ` : ''}
                {m.openCount} open case{m.openCount === 1 ? '' : 's'}
                {hasRecovered ? ` · ${recovered?.main} back so far` : ''}
              </Text>
            </View>
            <Pressable
              onPress={() => router.push('/jobs')}
              className="flex-row items-center gap-2 self-start rounded-full bg-night px-4 py-2 active:opacity-80"
            >
              <Text className="font-sans-medium text-[14px] text-white">Review</Text>
              <ArrowRight size={15} color="#FFFFFF" />
            </Pressable>
          </>
        ) : (
          <View className="gap-3">
            <Text className="font-sans-medium text-[22px] leading-7 text-night">
              {m?.scanning || scan.isPending
                ? 'Looking for money you are owed…'
                : 'No money found yet'}
            </Text>
            <Text className="text-[14px] leading-5 text-night/70">
              Refunds owed, price rises, trials about to bill, double charges and delay claims in
              your Gmail.
            </Text>
            {!m?.scanning ? (
              <Pressable
                onPress={() => scan.mutate()}
                className="flex-row items-center gap-2 self-start rounded-full bg-night px-4 py-2 active:opacity-80"
              >
                <Search size={15} color="#FFFFFF" />
                <Text className="font-sans-medium text-[14px] text-white">Scan my inbox</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}
