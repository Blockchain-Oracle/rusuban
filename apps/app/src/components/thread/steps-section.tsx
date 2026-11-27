import { ChevronDown } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';

/**
 * A collapsed line of what something touched: the services' logos stacked and tilted, a few
 * words ("Checked 8 things", "4 related emails") and a chevron. Open, it is a timeline: each
 * row with its logo, what happened and where, joined by a thin line. Used for a run's reads
 * and for the emails a note connects to.
 */

export interface StepRow {
  key: string;
  /** The logo (or icon tile) for this row, at the size it is given. */
  icon: (size: number) => ReactNode;
  /** Rows sharing a group show one logo in the stack (Gmail once, however many searches). */
  group: string;
  title: string;
  subtitle?: string;
  /** Still running: the row shows a spinner beside its title. */
  live?: boolean;
  onPress?: () => void;
}

const STACK_MAX = 5;
const ICON = 26;

export function StepsSection({
  label,
  rows,
  defaultOpen = false,
}: {
  label: string;
  rows: StepRow[];
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!rows.length) return null;
  // One logo per service in the stack, in the order they were first used.
  const stack = [...new Map(rows.map((r) => [r.group, r] as const)).values()];
  const shown = stack.slice(0, STACK_MAX);
  const live = rows.some((r) => r.live);

  return (
    <View className="gap-1 self-start">
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={label}
        className="flex-row items-center gap-2.5 self-start rounded-full py-1 pr-2 active:opacity-70 web:hover:opacity-80"
      >
        <View className="flex-row items-center pl-1">
          {shown.map((r, i) => (
            <View
              key={r.group}
              style={{
                marginLeft: i === 0 ? 0 : -9,
                zIndex: i,
                transform: [{ rotate: shown.length > 1 ? (i % 2 ? '-8deg' : '8deg') : '0deg' }],
              }}
            >
              {r.icon(ICON)}
            </View>
          ))}
          {stack.length > STACK_MAX ? (
            <View
              className="items-center justify-center rounded-lg bg-tab-card"
              style={{ width: ICON, height: ICON, marginLeft: -9 }}
            >
              <Text className="text-[11px] text-muted">+{stack.length - STACK_MAX}</Text>
            </View>
          ) : null}
        </View>
        {live ? <ActivityIndicator size="small" color="#097BFF" /> : null}
        <Text className="font-sans-medium text-[13px] text-muted">{label}</Text>
        <ChevronDown
          size={15}
          color="#A3A3A3"
          style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}
        />
      </Pressable>
      {open ? (
        <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)}>
          {rows.map((r, i) => (
            <View key={r.key} className="flex-row items-stretch gap-2.5">
              <View className="items-center">
                <View className="items-center justify-center" style={{ width: 32, height: 32 }}>
                  {r.icon(ICON)}
                </View>
                {i < rows.length - 1 ? <View className="min-h-3 w-px flex-1 bg-line" /> : null}
              </View>
              <Pressable
                onPress={r.onPress}
                disabled={!r.onPress}
                className={cn('min-w-0 flex-1 pb-3 pt-1', r.onPress && 'active:opacity-70')}
              >
                <View className="flex-row items-center gap-2">
                  <Text
                    numberOfLines={1}
                    className={cn(
                      'shrink text-[13.5px] text-ink',
                      r.onPress && 'web:hover:text-primary',
                    )}
                  >
                    {r.title}
                  </Text>
                  {r.live ? <ActivityIndicator size="small" color="#A3A3A3" /> : null}
                </View>
                {r.subtitle ? (
                  <Text numberOfLines={1} className="text-[12px] text-muted">
                    {r.subtitle}
                  </Text>
                ) : null}
              </Pressable>
            </View>
          ))}
        </Animated.View>
      ) : null}
    </View>
  );
}
