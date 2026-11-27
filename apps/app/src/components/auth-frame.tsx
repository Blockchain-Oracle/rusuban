import { Check } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { Platform, ScrollView, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { LogoTile } from '@/components/logo-tile';
import { Text } from '@/components/ui/text';

/** Wide enough for the brand panel beside the form. */
const SPLIT_MIN = 960;
const BEAT_MS = 2_400;

/**
 * The front door's frame (Welcome, Try, Sign in, Connect): on a wide screen a brand panel on the
 * left shows what the agent does in three beats (an email lands → the agent's note → a card
 * waiting for your OK), the form sits on the right; on a phone, the form alone under the mark.
 */
export function AuthFrame({ children }: { children: ReactNode }) {
  const { width } = useWindowDimensions();
  const split = Platform.OS === 'web' && width >= SPLIT_MIN;
  return (
    <DottedCanvas>
      <SafeAreaView className="flex-1">
        <View className="flex-1 flex-row">
          {split ? <BrandPanel /> : null}
          <ScrollView
            className="flex-1"
            contentContainerClassName="mx-auto w-full max-w-[480px] flex-grow justify-center gap-7 px-6 py-10"
            keyboardShouldPersistTaps="handled"
          >
            {split ? null : <Mark size={48} />}
            {children}
          </ScrollView>
        </View>
      </SafeAreaView>
    </DottedCanvas>
  );
}

function BrandPanel() {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setBeat((b) => (b + 1) % 4), BEAT_MS);
    return () => clearInterval(t);
  }, []);
  return (
    <View className="m-3 w-[46%] max-w-[640px] justify-between overflow-hidden rounded-[28px] bg-night p-10">
      <View className="flex-row items-center gap-3">
        <Mark size={36} />
        <Text className="font-sans-semibold text-[18px] text-white">Rusuban</Text>
      </View>
      <View className="gap-8">
        <Text className="font-sans-medium text-[38px] leading-[46px] text-white/50">
          Everything that needs you,{'\n'}
          <Text className="font-sans-medium text-[38px] leading-[46px] text-white">
            handled by your own agent
          </Text>
        </Text>
        <View className="min-h-[300px] gap-3">
          {beat >= 0 ? (
            <Animated.View
              layout={LinearTransition}
              entering={FadeInDown.duration(380)}
              className="flex-row items-center gap-3 self-start rounded-2xl bg-white/10 px-4 py-3"
            >
              <LogoTile slug="gmail" name="Gmail" size={34} />
              <View>
                <Text className="font-sans-medium text-[14px] text-white">Kawase</Text>
                <Text className="text-[13px] text-white/60">Tomorrow's transfer may not run</Text>
              </View>
            </Animated.View>
          ) : null}
          {beat >= 1 ? (
            <Animated.View
              layout={LinearTransition}
              entering={FadeInDown.duration(380)}
              exiting={FadeOut}
              className="max-w-[440px] gap-1.5 rounded-[20px] rounded-tl-[6px] bg-white px-4 py-3"
            >
              <Text className="font-sans-semibold text-[12px] text-muted">Rusuban · 9:05</Text>
              <Text className="text-[14.5px] leading-[21px] text-ink">
                Kawase says tomorrow's 8:00 transfer may fail: the wallet is 12 USDC short. I
                drafted a reply asking them to retry at 9:00.
              </Text>
            </Animated.View>
          ) : null}
          {beat >= 2 ? (
            <Animated.View
              layout={LinearTransition}
              entering={FadeInDown.duration(380)}
              exiting={FadeOut}
              className="max-w-[440px] flex-row items-center justify-between gap-3 rounded-2xl border border-white/15 bg-white/5 px-4 py-3"
            >
              <Text className="flex-1 text-[14px] text-white/80">Send the reply to Kawase?</Text>
              <View
                className={
                  beat >= 3
                    ? 'flex-row items-center gap-1.5 rounded-full bg-success px-3 py-1.5'
                    : 'rounded-full bg-primary px-3 py-1.5'
                }
              >
                {beat >= 3 ? <Check size={13} color="#FFFFFF" strokeWidth={2.6} /> : null}
                <Text className="font-sans-semibold text-[13px] text-white">
                  {beat >= 3 ? 'Sent' : 'Approve'}
                </Text>
              </View>
            </Animated.View>
          ) : null}
        </View>
      </View>
      <Text className="text-[13px] text-white/40">
        Runs on its own computer (a Fly.io Sprite). Nothing leaves without your OK.
      </Text>
    </View>
  );
}
