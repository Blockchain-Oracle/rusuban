import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Mark } from '@/components/brand/mark';
import { DottedCanvas } from '@/components/canvas';
import { LogoTile } from '@/components/logo-tile';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { openSite } from '@/lib/site';

const WORKS_WITH = [
  ['gmail', 'Gmail'],
  ['google-calendar', 'Calendar'],
  ['google-drive', 'Drive'],
  ['box', 'Box'],
  ['github', 'GitHub'],
  ['elevenlabs', 'ElevenLabs'],
] as const;

/** Welcome (surfaces §1): connect your own agent, or watch Abu's live (viewer mode, C17). */
export default function Welcome() {
  return (
    <DottedCanvas>
      <SafeAreaView className="flex-1">
        <View className="mx-auto w-full max-w-[520px] flex-1 justify-center gap-8 px-6">
          <Mark size={64} />
          <View className="gap-3">
            <Text className="font-sans-medium text-[40px] leading-[44px] text-muted">
              Your agent,{'\n'}
              <Text className="font-sans-medium text-[40px] leading-[44px] text-ink">
                on its own computer
              </Text>
            </Text>
            <Text className="text-[17px] leading-6 text-muted">
              It reads your inbox and calendar, chases money owed to you, calls businesses and runs
              errands — and never acts without your OK.
            </Text>
          </View>
          <View className="flex-row flex-wrap gap-2">
            {WORKS_WITH.map(([slug, name]) => (
              <LogoTile key={slug} slug={slug} name={name} size={44} />
            ))}
          </View>
          <View className="gap-3">
            <Button size="lg" onPress={() => router.push('/connect')}>
              <Text>Connect my agent</Text>
            </Button>
            <Button size="lg" variant="outline" onPress={() => router.push('/viewer')}>
              <Text>Watch Abu's agent live</Text>
            </Button>
            <Pressable
              onPress={() => openSite('/docs')}
              className="items-center py-2 active:opacity-70"
            >
              <Text className="text-[14px] text-primary">What is Rusuban? Read the docs →</Text>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    </DottedCanvas>
  );
}
