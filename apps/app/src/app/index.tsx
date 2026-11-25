import { Redirect } from 'expo-router';
import { View } from 'react-native';
import { useSession } from '@/lib/session';

/** Paired devices go straight to their agent; everyone else meets the Welcome screen. */
export default function Index() {
  const { status } = useSession();
  if (status === 'loading') return <View className="flex-1 bg-canvas" />;
  return <Redirect href={status === 'paired' ? '/(tabs)' : '/welcome'} />;
}
