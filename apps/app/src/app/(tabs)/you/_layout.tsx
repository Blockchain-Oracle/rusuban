import { Stack } from 'expo-router';

/**
 * The You tab is a stack (surfaces §6): the hub, then Activity, Usage, Routines, Memory,
 * Connections, Rules, Devices, the Agent and Settings, pushed inside the tab so the web sidebar
 * and the native tab bar stay in place.
 */
export default function YouLayout() {
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}
    />
  );
}
