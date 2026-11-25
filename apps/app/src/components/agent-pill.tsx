import { View } from 'react-native';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';

export type AgentState = 'awake' | 'waking' | 'working' | 'asleep' | 'offline';

const LOOK: Record<AgentState, { dot: string; label: string }> = {
  awake: { dot: 'bg-success', label: 'Awake' },
  waking: { dot: 'bg-orange', label: 'Waking…' },
  working: { dot: 'bg-primary', label: 'Working' },
  asleep: { dot: 'bg-muted', label: 'Asleep' },
  offline: { dot: 'bg-danger', label: 'Offline' },
};

/** Agent state pill (PLAN §4: Fly Sprites made visible — Asleep / Waking / Working). */
export function AgentPill({ state, detail }: { state: AgentState; detail?: string }) {
  const look = LOOK[state];
  return (
    <View className="flex-row items-center gap-2 self-start rounded-full border border-line bg-surface px-3 py-1.5">
      <View className={cn('h-2 w-2 rounded-full', look.dot)} />
      <Text className="font-sans-medium text-[13px] text-ink">{look.label}</Text>
      {detail ? <Text className="text-[13px] text-muted">{detail}</Text> : null}
    </View>
  );
}
