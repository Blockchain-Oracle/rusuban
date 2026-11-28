import '@/global.css';
import {
  Figtree_400Regular,
  Figtree_500Medium,
  Figtree_600SemiBold,
  useFonts,
} from '@expo-google-fonts/figtree';
import { PortalHost } from '@rn-primitives/portal';
import {
  DarkTheme,
  DefaultTheme,
  type ErrorBoundaryProps,
  router,
  Stack,
  ThemeProvider,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'nativewind';
import { useEffect, useState } from 'react';
import { Platform, Pressable, useColorScheme as useSystemScheme, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Toaster } from '@/components/toaster';
import { Text } from '@/components/ui/text';
import { onWaking } from '@/lib/api';
import { useAppearance } from '@/lib/appearance';
import { useLiveFeed } from '@/lib/live';
import { routePushTaps } from '@/lib/push';
import { QueryProvider } from '@/lib/query';
import { SessionProvider, useSession } from '@/lib/session';
import { ConversationProvider } from '@/lib/voice-sdk';

SplashScreen.preventAutoHideAsync();

/** A push deep link to /approval/<id> keeps the tabs behind the sheet. */
export const unstable_settings = { anchor: '(tabs)' };

/**
 * Detail screens on a phone: the system's card sheet (swipe down to close). The resizable form
 * sheet drew its content blank on iOS 26 for these screens, so they use the standard modal card.
 */
const NATIVE_SHEET = { presentation: 'modal' } as const;

/**
 * When a screen fails to load (its code chunk didn't arrive because the connection dropped, or it
 * threw), say so with a way forward instead of a blank page. It lives in the root layout, so it
 * never needs a chunk of its own.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const offline = Platform.OS === 'web' && typeof navigator !== 'undefined' && !navigator.onLine;
  const chunk = /chunk|import|fetch|network|load/i.test(String(error?.message ?? ''));
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-canvas p-8">
      <Text className="text-center font-sans-semibold text-[22px] text-ink">
        {offline
          ? 'You’re offline'
          : chunk
            ? 'This screen didn’t load'
            : 'Something went wrong here'}
      </Text>
      <Text className="max-w-[360px] text-center text-[15px] leading-6 text-muted">
        {offline || chunk
          ? 'Check your connection, then try again. Nothing was lost.'
          : 'Try again. If it keeps happening, go back and open it from there.'}
      </Text>
      <View className="flex-row gap-2">
        <Pressable
          // A chunk that failed once stays failed in this page: load the page again instead.
          onPress={() =>
            Platform.OS === 'web' && (offline || chunk) ? window.location.reload() : void retry()
          }
          accessibilityRole="button"
          className="rounded-xl bg-primary px-5 py-3 active:opacity-80"
        >
          <Text className="font-sans-medium text-[15px] text-primary-ink">Try again</Text>
        </Pressable>
        <Pressable
          // The boundary keeps its error until it is reset: load Home afresh on the web, reset
          // and then route on a phone.
          onPress={() => {
            if (Platform.OS === 'web') window.location.assign('/');
            else void retry().then(() => router.replace('/'));
          }}
          accessibilityRole="button"
          className="rounded-xl border border-line bg-surface px-5 py-3 active:opacity-80"
        >
          <Text className="font-sans-medium text-[15px] text-ink">Start over</Text>
        </Pressable>
      </View>
    </View>
  );
}

const brandNav = (dark: boolean) => {
  const base = dark ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: dark ? '#1E79FD' : '#097BFF',
      background: dark ? '#0E0E0F' : '#F8F8F8',
      card: dark ? '#18181A' : '#FFFFFF',
      text: dark ? '#FFFFFF' : '#000000',
      border: dark ? '#2A2A2D' : '#ECECEC',
    },
  };
};

function WakingBar() {
  const [waking, setWaking] = useState(false);
  // Below the status bar and the Dynamic Island, never under them.
  const top = useSafeAreaInsets().top;
  useEffect(() => onWaking(setWaking), []);
  if (!waking) return null;
  return (
    <View
      className="absolute inset-x-0 z-50 items-center bg-primary py-1"
      style={{ top: Platform.OS === 'web' ? 0 : top }}
    >
      <Text className="font-sans-medium text-[12px] text-primary-ink">Waking your agent…</Text>
    </View>
  );
}

/**
 * The web follows the browser's own light/dark setting. NativeWind's "system" scheme removes the
 * `.dark` class on <html> that the dark tokens hang off (global.css), so on the web the browser's
 * media query is read here and NativeWind is given the resolved scheme, which sets the class.
 */
function useWebDark(): boolean {
  const [query] = useState(() =>
    Platform.OS === 'web' ? window.matchMedia('(prefers-color-scheme: dark)') : null,
  );
  const [dark, setDark] = useState(query?.matches ?? false);
  useEffect(() => {
    if (!query) return;
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, [query]);
  return dark;
}

function Shell() {
  useLiveFeed();
  const { agent } = useSession();
  useEffect(() => routePushTaps(agent ?? null), [agent]);
  const system = useSystemScheme();
  const { setColorScheme } = useColorScheme();
  const webDark = useWebDark();
  // Settings → Appearance on this device; "system" follows the phone or the browser.
  const appearance = useAppearance();
  useEffect(
    () =>
      setColorScheme(
        appearance !== 'system'
          ? appearance
          : Platform.OS === 'web'
            ? webDark
              ? 'dark'
              : 'light'
            : 'system',
      ),
    [setColorScheme, webDark, appearance],
  );
  const dark =
    appearance !== 'system'
      ? appearance === 'dark'
      : Platform.OS === 'web'
        ? webDark
        : system === 'dark';
  return (
    <ConversationProvider>
      <ThemeProvider value={brandNav(dark)}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="welcome" />
          <Stack.Screen name="connect" />
          <Stack.Screen name="try" />
          <Stack.Screen name="sign-in" />
          <Stack.Screen name="keep" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="first-day" />
          <Stack.Screen name="viewer" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="chat/[id]"
            options={{
              headerShown: Platform.OS !== 'web',
              title: 'Thread',
              headerBackTitle: 'Back',
            }}
          />
          <Stack.Screen
            name="threads"
            options={{
              headerShown: Platform.OS !== 'web',
              title: 'Threads',
              headerBackTitle: 'Home',
            }}
          />
          <Stack.Screen
            name="search"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="approval/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="item/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="case/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="call/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="page/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : { presentation: 'fullScreenModal' }
            }
          />
          <Stack.Screen
            name="research/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="errand/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="watcher/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="code/setup"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="table/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="papers/more"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="papers/new"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="papers/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="paper/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="start/[kind]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="code/new"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="code/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="mini-app/new"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
          <Stack.Screen
            name="mini-app/[id]"
            options={
              Platform.OS === 'web'
                ? { presentation: 'transparentModal', animation: 'fade' }
                : NATIVE_SHEET
            }
          />
        </Stack>
        <WakingBar />
        <Toaster />
        <PortalHost />
      </ThemeProvider>
    </ConversationProvider>
  );
}

export default function RootLayout() {
  const [loaded] = useFonts({ Figtree_400Regular, Figtree_500Medium, Figtree_600SemiBold });
  useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  if (!loaded) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryProvider>
        <SessionProvider>
          <Shell />
        </SessionProvider>
      </QueryProvider>
    </GestureHandlerRootView>
  );
}
