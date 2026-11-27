import { Stack } from 'expo-router';

/**
 * The Work tab is a stack: everything running for you, then Money (owed back, charges coming,
 * payments, subscriptions) pushed inside the tab so the web sidebar and the native tab bar stay.
 */
export default function WorkLayout() {
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}
    />
  );
}
