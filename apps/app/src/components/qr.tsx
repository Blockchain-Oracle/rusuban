import { create } from 'qrcode/lib/core/qrcode';
import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

/**
 * A QR code drawn with react-native-svg (surfaces §6, Add device): one path for every dark module,
 * a white quiet zone so phone cameras read it in dark mode too.
 */
export function QrCode({ value, size = 180 }: { value: string; size?: number }) {
  const { path, n } = useMemo(() => {
    const m = create(value, { errorCorrectionLevel: 'M' }).modules;
    let d = '';
    for (let r = 0; r < m.size; r++)
      for (let c = 0; c < m.size; c++) if (m.get(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { path: d, n: m.size + 8 };
  }, [value]);
  return (
    <View style={{ width: size, height: size }} accessibilityLabel="QR code to pair the device">
      <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
        <Rect x={0} y={0} width={n} height={n} fill="#FFFFFF" />
        <Path d={path} fill="#000000" />
      </Svg>
    </View>
  );
}
