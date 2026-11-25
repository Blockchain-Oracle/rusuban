import Svg, { Circle, Path, Rect } from 'react-native-svg';

/**
 * The Rusuban mark: a white app tile holding a blue door with a keyhole — the one who minds the
 * house while you're away (留守番). Drawn here; not taken from any reference.
 */
export function Mark({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" accessibilityLabel="Rusuban">
      <Rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="16"
        fill="#FFFFFF"
        stroke="#ECECEC"
        strokeWidth="1.5"
      />
      <Path d="M20 50V24a12 12 0 0 1 24 0v26z" fill="#097BFF" />
      <Circle cx="32" cy="31" r="4.2" fill="#FFFFFF" />
      <Path d="M30 33.5h4l1.4 8.5h-6.8z" fill="#FFFFFF" />
      <Circle cx="46" cy="16" r="4" fill="#1EC7FA" />
    </Svg>
  );
}
