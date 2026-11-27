import { router } from 'expo-router';
import { ArrowRight, Plug, Search } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { ConnectSheet, type ConnectTarget } from '@/components/connect-sheet';
import { GradientFill } from '@/components/gradient-fill';
import { Text } from '@/components/ui/text';
import { headline, KIND_LABEL, money, useMoney, usePayments, useScan } from '@/lib/money';

/**
 * Owed to you: the orange card. One big number owed back to the owner (refunds, double
 * charges, delay claims), and below it the charges coming (price rises, trials about to bill),
 * which are never added to what's owed. Before any case, an honest "No money found yet · Scan".
 */
export function MoneyCard() {
  const q = useMoney();
  const scan = useScan();
  // Without Gmail there's nothing to scan: the card offers to connect it instead.
  const noGmail = usePayments().data?.gmail === false;
  const [connecting, setConnecting] = useState<ConnectTarget | null>(null);
  const m = q.data;
  const owed = m ? headline(m.open) : null;
  const recovered = m ? headline(m.recovered) : null;
  const hasRecovered = Boolean(m && Object.values(m.recovered).some((v) => v > 0));
  // An older agent has no split: everything open counts as before.
  const owedCount = m ? (m.owedCount ?? m.openCount) : 0;
  const coming = m?.coming ?? [];
  const anything = owedCount > 0 || coming.length > 0;

  return (
    <View className="overflow-hidden rounded-card">
      <GradientFill from="#FC9C06" to="#FDC93A" />
      <View className="gap-4 p-5">
        <View className="flex-row items-center justify-between">
          <Text className="font-sans-medium text-[15px] text-night">Owed to you</Text>
          {m?.scanning ? (
            <View className="rounded-full bg-white/40 px-2.5 py-1">
              <Text className="text-[12px] text-night">Scanning your inbox…</Text>
            </View>
          ) : null}
        </View>
        {m && anything ? (
          <>
            <View className="gap-1">
              <Text
                className={
                  owedCount > 0
                    ? 'font-sans-semibold text-[40px] leading-[46px] text-night'
                    : 'font-sans-medium text-[24px] leading-8 text-night'
                }
              >
                {owedCount > 0 ? owed?.main : 'Nothing owed right now'}
              </Text>
              {owedCount > 0 ? (
                <Text className="text-[14px] text-night/70">
                  {owed?.more.length ? `+ ${owed.more.join(' + ')} · ` : ''}
                  {owedCount} case{owedCount === 1 ? '' : 's'}
                  {hasRecovered ? ` · ${recovered?.main} back so far` : ''}
                </Text>
              ) : null}
            </View>
            {coming.length ? (
              <View className="gap-1.5 rounded-tile bg-white/35 p-3">
                <Text className="text-[12px] uppercase tracking-[1.2px] text-night/60">
                  Charges coming
                </Text>
                {coming.slice(0, 2).map((c) => (
                  <View key={c.id} className="flex-row items-center gap-2">
                    <Text className="flex-1 text-[14px] text-night" numberOfLines={1}>
                      {c.merchant}
                      <Text className="text-[13px] text-night/60">
                        {' '}
                        · {KIND_LABEL[c.kind]}
                        {c.deadline ? ` · ${c.deadline}` : ''}
                      </Text>
                    </Text>
                    <Text className="font-sans-medium text-[14px] text-night">
                      {c.amountMinor !== null && c.currency ? money(c.amountMinor, c.currency) : ''}
                    </Text>
                  </View>
                ))}
                {coming.length > 2 ? (
                  <Text className="text-[13px] text-night/60">+ {coming.length - 2} more</Text>
                ) : null}
              </View>
            ) : null}
            <Pressable
              onPress={() => router.push('/jobs/money')}
              accessibilityRole="link"
              className="flex-row items-center gap-2 self-start rounded-full bg-night px-4 py-2 active:opacity-80"
            >
              <Text className="font-sans-medium text-[14px] text-white">Open Money</Text>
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
            <View className="flex-row flex-wrap items-center gap-2">
              {noGmail ? (
                <Pressable
                  onPress={() => setConnecting({ slug: 'gmail', name: 'Gmail' })}
                  accessibilityRole="button"
                  className="flex-row items-center gap-2 rounded-full bg-night px-4 py-2 active:opacity-80"
                >
                  <Plug size={15} color="#FFFFFF" />
                  <Text className="font-sans-medium text-[14px] text-white">Connect Gmail</Text>
                </Pressable>
              ) : !m?.scanning ? (
                <Pressable
                  onPress={() => scan.mutate()}
                  className="flex-row items-center gap-2 rounded-full bg-night px-4 py-2 active:opacity-80"
                >
                  <Search size={15} color="#FFFFFF" />
                  <Text className="font-sans-medium text-[14px] text-white">Scan my inbox</Text>
                </Pressable>
              ) : null}
              {/* Payments and subscriptions live on Money even before anything is owed. */}
              <Pressable
                onPress={() => router.push('/jobs/money')}
                accessibilityRole="link"
                className="flex-row items-center gap-1.5 rounded-full bg-white/40 px-4 py-2 active:opacity-80"
              >
                <Text className="font-sans-medium text-[14px] text-night">Payments</Text>
                <ArrowRight size={14} color="#000000" />
              </Pressable>
            </View>
          </View>
        )}
      </View>
      <ConnectSheet target={connecting} onClose={() => setConnecting(null)} />
    </View>
  );
}
