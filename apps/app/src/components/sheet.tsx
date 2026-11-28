import { router } from 'expo-router';
import { X } from 'lucide-react-native';
import { type ReactNode, useEffect } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { Text } from '@/components/ui/text';

/**
 * A detail sheet: a native form sheet on iOS and Android, a panel sliding over from the
 * right on the web. The title row carries the close button because Android
 * sheets have no header.
 */
/** Close a sheet: back where it was opened from, or Home when it was opened by its address. */
const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

/** Open sheets, newest last: Escape closes only the one on top. */
const open: number[] = [];
let nextId = 0;

export function Sheet({
  label,
  children,
  width = 640,
  scroll = true,
  action,
}: {
  label: string;
  children: ReactNode;
  width?: number;
  scroll?: boolean;
  /** Beside Close, e.g. Delete. */
  action?: ReactNode;
}) {
  // Escape closes it on the web, as any panel does.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const id = ++nextId;
    open.push(id);
    // Capture phase: a focused text field (search) must not swallow it first.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || open[open.length - 1] !== id) return;
      e.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      open.splice(open.indexOf(id), 1);
    };
  }, []);
  const head = (
    <View className="flex-row items-center justify-between">
      <Text className="text-[13px] text-muted">{label}</Text>
      <View className="flex-row items-center gap-1">
        {action}
        <Pressable
          onPress={close}
          hitSlop={12}
          accessibilityLabel="Close"
          className="h-9 w-9 items-center justify-center rounded-xl bg-tab-card"
        >
          <X size={18} color="#A3A3A3" />
        </Pressable>
      </View>
    </View>
  );
  const body = scroll ? (
    <ScrollView contentContainerClassName="gap-5 p-5 pb-12" keyboardShouldPersistTaps="handled">
      {head}
      {children}
    </ScrollView>
  ) : (
    <View className="flex-1 gap-4 p-5">
      {head}
      {children}
    </View>
  );
  if (Platform.OS !== 'web') return <View className="flex-1 bg-canvas">{body}</View>;
  return (
    <View className="flex-1 flex-row">
      <Pressable onPress={close} className="flex-1 bg-black/40" accessibilityLabel="Close" />
      <View
        className="w-full border-l border-line bg-canvas shadow-2xl"
        style={{ maxWidth: width }}
      >
        {body}
      </View>
    </View>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="flex-row items-start gap-3">
      <Text className="w-[96px] pt-0.5 text-[13px] text-muted">{label}</Text>
      <View className="flex-1">{children}</View>
    </View>
  );
}

export function Action({
  label,
  onPress,
  primary,
  disabled,
  danger,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      className={`rounded-xl px-4 py-2.5 active:opacity-80 ${primary ? 'bg-primary' : 'bg-tab-card'} ${disabled ? 'opacity-50' : ''}`}
    >
      <Text
        className={`font-sans-medium text-[14px] ${primary ? 'text-primary-ink' : danger ? 'text-danger' : 'text-ink'}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export const MONO = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
});
