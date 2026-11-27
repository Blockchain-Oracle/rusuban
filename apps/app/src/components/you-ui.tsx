import { router } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import type { ComponentType, ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Switch,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DottedCanvas } from '@/components/canvas';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/cn';

/**
 * Building blocks of the You screens, in the style the rest of the app
 * uses: two-tone headings, white cards with large radii on the dotted canvas, pill chips, the
 * blue underline for the chosen option.
 */

export function Page({
  muted,
  title,
  back = true,
  backTo = '/you',
  backLabel = 'You',
  right,
  children,
  width = 900,
}: {
  muted: string;
  title: string;
  back?: boolean;
  /** Where Back goes when there's no history (a deep link), and what it says. */
  backTo?: '/you' | '/jobs';
  backLabel?: string;
  right?: ReactNode;
  children: ReactNode;
  width?: number;
}) {
  // On a phone the title gets the whole line and its button sits under it.
  const narrow = useWindowDimensions().width < 560;
  return (
    <DottedCanvas>
      <SafeAreaView edges={['top']} className="flex-1">
        <ScrollView
          contentContainerClassName="mx-auto w-full gap-5 px-5 pb-12 pt-6"
          contentContainerStyle={{ maxWidth: width }}
          keyboardShouldPersistTaps="handled"
        >
          {back ? (
            <Pressable
              onPress={() => (router.canGoBack() ? router.back() : router.replace(backTo))}
              className="-ml-1 flex-row items-center gap-1 self-start active:opacity-60"
              accessibilityRole="link"
              accessibilityLabel={`Back to ${backLabel}`}
            >
              <ChevronLeft size={18} color="#A3A3A3" />
              <Text className="text-[14px] text-muted">{backLabel}</Text>
            </Pressable>
          ) : null}
          <View
            className={cn('gap-3', narrow ? 'items-start' : 'flex-row items-end justify-between')}
          >
            <Text
              className={cn(
                'font-sans-medium text-muted',
                narrow ? 'text-[26px] leading-8' : 'flex-1 text-[30px] leading-9',
              )}
            >
              {muted}{' '}
              <Text
                className={cn(
                  'font-sans-medium text-ink',
                  narrow ? 'text-[26px] leading-8' : 'text-[30px] leading-9',
                )}
              >
                {title}
              </Text>
            </Text>
            {right}
          </View>
          {children}
        </ScrollView>
      </SafeAreaView>
    </DottedCanvas>
  );
}

export function Card({
  children,
  className,
  title,
  right,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
  right?: ReactNode;
}) {
  return (
    <View className={cn('gap-3 rounded-card border border-line bg-surface p-5', className)}>
      {title || right ? (
        <View className="flex-row items-center justify-between gap-3">
          {title ? (
            <Text className="font-sans-medium text-[15px] text-ink">{title}</Text>
          ) : (
            <View />
          )}
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Pill({
  label,
  onPress,
  active,
  icon: Icon,
  tone = 'plain',
  disabled,
}: {
  label: string;
  onPress?: () => void;
  active?: boolean;
  icon?: ComponentType<{ size?: number; color?: string }>;
  tone?: 'plain' | 'primary' | 'danger';
  disabled?: boolean;
}) {
  const primary = tone === 'primary' || active;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || !onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      className={cn(
        'flex-row items-center gap-1.5 rounded-full px-3 py-1.5 active:opacity-75',
        primary ? 'bg-primary' : 'bg-tab-card',
        disabled && 'opacity-50',
      )}
    >
      {Icon ? (
        <Icon size={14} color={primary ? '#FFFFFF' : tone === 'danger' ? '#FF4A2A' : '#A3A3A3'} />
      ) : null}
      <Text
        className={cn(
          'text-[13px]',
          primary ? 'text-primary-ink' : tone === 'danger' ? 'text-danger' : 'text-ink',
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** One choice of several, with a blue underline. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View className="flex-row flex-wrap gap-x-5 gap-y-1">
      {options.map((o) => (
        <Pressable
          key={o.value}
          onPress={() => onChange(o.value)}
          accessibilityRole="tab"
          accessibilityState={{ selected: value === o.value }}
          className="pb-1.5"
        >
          <Text
            className={cn(
              'text-[14px]',
              value === o.value ? 'font-sans-medium text-ink' : 'text-muted',
            )}
          >
            {o.label}
          </Text>
          {value === o.value ? <View className="mt-1 h-0.5 rounded-full bg-primary" /> : null}
        </Pressable>
      ))}
    </View>
  );
}

export function SwitchRow({
  label,
  hint,
  value,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View className="flex-row items-center gap-3">
      <View className="flex-1 gap-0.5">
        <Text className="text-[15px] text-ink">{label}</Text>
        {hint ? <Text className="text-[13px] leading-5 text-muted">{hint}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: '#097BFF', false: undefined }}
        accessibilityLabel={label}
      />
    </View>
  );
}

export function Field({
  value,
  onChangeText,
  placeholder,
  multiline,
  mono,
  className,
  autoFocus,
  onSubmitEditing,
  label,
}: {
  value: string;
  onChangeText: (s: string) => void;
  placeholder?: string;
  multiline?: boolean;
  mono?: boolean;
  className?: string;
  autoFocus?: boolean;
  onSubmitEditing?: () => void;
  label?: string;
}) {
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor="#A3A3A3"
      multiline={multiline}
      autoFocus={autoFocus}
      onSubmitEditing={onSubmitEditing}
      accessibilityLabel={label ?? placeholder}
      className={cn(
        'rounded-tile border border-line bg-canvas px-3.5 py-2.5 text-[15px] text-ink',
        multiline && 'min-h-[88px]',
        className,
      )}
      style={[
        mono ? { fontFamily: 'ui-monospace, Menlo, monospace' } : null,
        multiline ? { textAlignVertical: 'top' } : null,
      ]}
    />
  );
}

/** A tappable row with a chevron, for links to detail. */
export function LinkRow({
  children,
  onPress,
  className,
}: {
  children: ReactNode;
  onPress: () => void;
  className?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      className={cn(
        'flex-row items-center gap-3 rounded-tile px-3 py-3 active:bg-tab-card',
        className,
      )}
    >
      <View className="flex-1 flex-row items-center gap-3">{children}</View>
      <ChevronRight size={16} color="#A3A3A3" />
    </Pressable>
  );
}

export function Loading() {
  return (
    <View className="items-center py-10">
      <ActivityIndicator color="#097BFF" />
    </View>
  );
}

export function Note({
  children,
  tone = 'muted',
}: {
  children: ReactNode;
  tone?: 'muted' | 'danger';
}) {
  return (
    <Text className={cn('text-[14px] leading-5', tone === 'danger' ? 'text-danger' : 'text-muted')}>
      {children}
    </Text>
  );
}

/** "in 12 min", "in 3 h", "tomorrow 08:00". */
export function untilText(at: number, now = Date.now()): string {
  const m = Math.round((at - now) / 60_000);
  if (m <= 0) return 'now';
  if (m < 60) return `in ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `in ${h} h`;
  return new Date(at).toLocaleString(undefined, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const OUTCOME_DOT: Record<string, string> = {
  done: 'bg-success',
  ok: 'bg-success',
  failed: 'bg-danger',
  not_run: 'bg-danger',
  uncertain: 'bg-orange',
  skipped: 'bg-muted',
  info: 'bg-primary',
};
