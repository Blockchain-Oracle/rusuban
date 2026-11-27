import { create } from 'qrcode/lib/core/qrcode';

/**
 * A QR code drawn as one SVG path (built at render time; the site is static), with a white quiet
 * zone so phone cameras read it on dark backgrounds too.
 */
export function Qr({ value, size = 150, label }: { value: string; size?: number; label: string }) {
  const m = create(value, { errorCorrectionLevel: 'M' }).modules;
  let d = '';
  for (let r = 0; r < m.size; r++)
    for (let c = 0; c < m.size; c++) if (m.get(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
  const n = m.size + 8;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${n} ${n}`} role="img" aria-label={label}>
      <rect width={n} height={n} rx={2} fill="#FFFFFF" />
      <path d={d} fill="#000000" shapeRendering="crispEdges" />
    </svg>
  );
}
