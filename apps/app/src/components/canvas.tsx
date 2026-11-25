import type { ReactNode } from 'react';
import { Platform, View, type ViewProps } from 'react-native';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';
import { cn } from '@/lib/cn';

/** The ChronoTask dotted canvas: CSS on web, an SVG pattern on iOS/Android. */
export function DottedCanvas({
  className,
  children,
  ...rest
}: ViewProps & { children?: ReactNode }) {
  if (Platform.OS === 'web') {
    return (
      <View className={cn('dotted-canvas flex-1', className)} {...rest}>
        {children}
      </View>
    );
  }
  return (
    <View className={cn('flex-1 bg-canvas', className)} {...rest}>
      <Svg
        style={{ position: 'absolute', inset: 0 }}
        width="100%"
        height="100%"
        pointerEvents="none"
      >
        <Defs>
          <Pattern id="dots" width="14" height="14" patternUnits="userSpaceOnUse">
            <Circle cx="1" cy="1" r="1" fill="rgba(163,163,163,0.28)" />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#dots)" />
      </Svg>
      {children}
    </View>
  );
}
