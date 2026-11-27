import type { ReactNode } from 'react';
import { Platform, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { Showcase } from '@/components/showcase';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';

/** Wide enough for the brand panel beside the form. */
const SPLIT_MIN = 960;

/**
 * The front door's frame (Welcome, Try, Sign in, Connect): on a wide screen a brand panel on the
 * left shows the agent at work across Slack, the web, GitHub, live pages and calls; the form sits
 * on the right. On a phone, the form alone under the mark.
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
  return (
    <View className="m-3 w-[46%] max-w-[640px]">
      <Showcase
        header={(dark) => (
          <View className="gap-10">
            <View className="flex-row items-center gap-3">
              <Mark size={36} />
              <Text
                className={cn(
                  'font-sans-semibold text-[18px]',
                  dark ? 'text-white' : 'text-[#0B0B0C]',
                )}
              >
                Rusuban
              </Text>
            </View>
            <Text
              className={cn(
                'font-sans-medium text-[36px] leading-[44px]',
                dark ? 'text-white/50' : 'text-[#6E7378]',
              )}
            >
              Everything that needs you,{'\n'}
              <Text
                className={cn(
                  'font-sans-medium text-[36px] leading-[44px]',
                  dark ? 'text-white' : 'text-[#0B0B0C]',
                )}
              >
                handled by your own agent
              </Text>
            </Text>
          </View>
        )}
      />
    </View>
  );
}
