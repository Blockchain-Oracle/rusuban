import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import {
  type TableChart as Chart,
  cellText,
  contentKeys,
  sharedCurrency,
  type TableColumn,
  type TableRow,
} from '@/lib/tables';
import { useIcon } from '@/lib/theme';

/** Bars: the biggest groups first, at most this many. */
const MAX_BARS = 8;

interface Point {
  label: string;
  value: number;
}

/** Bars sum the measured column by label (biggest first); a line follows dates in order. */
function pointsOf(chart: Chart, columns: TableColumn[], rows: TableRow[]): Point[] {
  const xCol = columns.find((c) => c.key === chart.x);
  if (!xCol) return [];
  // Amounts in several currencies aren't added into one bar: no chart rather than a wrong one.
  const yCol = columns.find((c) => c.key === chart.y);
  if (yCol?.type === 'money' && new Set(rows.map((r) => r.currency ?? '')).size > 1) return [];
  if (chart.type === 'line') {
    return rows
      .filter((r) => typeof r[chart.y] === 'number' && r[chart.x] !== null)
      .map((r) => ({ x: r[chart.x], value: r[chart.y] as number }))
      .sort((a, b) => String(a.x).localeCompare(String(b.x)))
      .map((p) => ({ label: cellText(p.x, xCol.type), value: p.value }));
  }
  const sums = new Map<string, number>();
  for (const r of rows) {
    const v = r[chart.y];
    if (typeof v !== 'number') continue;
    const k = cellText(r[chart.x], xCol.type);
    sums.set(k, (sums.get(k) ?? 0) + v);
  }
  return [...sums]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, MAX_BARS);
}

/**
 * The table's chart on plain SVG (the same on web and phones): bars with their values, or a
 * line with its points. `compact` is the thread card's small version (no labels).
 */
export function TableChart({
  chart,
  columns,
  rows,
  height = 180,
  compact = false,
}: {
  chart: Chart;
  columns: TableColumn[];
  rows: TableRow[];
  height?: number;
  compact?: boolean;
}) {
  const icon = useIcon();
  const [width, setWidth] = useState(0);
  const points = pointsOf(chart, columns, rows);
  const pointKeys = contentKeys(points, (p) => `${p.label}:${p.value}`);
  const yType = columns.find((c) => c.key === chart.y)?.type ?? 'number';
  const currency = sharedCurrency(rows);
  // Pence on every label once any bar has them, as in the table.
  const cents = yType === 'money' && points.some((p) => !Number.isInteger(p.value));
  const max = Math.max(1, ...points.map((p) => p.value));
  const pad = compact ? 2 : 4;
  const bottom = compact ? 0 : 22;
  const top = compact ? 2 : 18;
  const plotH = height - bottom - top;
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height }}>
      {width > 0 && points.length ? (
        <Svg width={width} height={height}>
          <Line
            x1={0}
            x2={width}
            y1={top + plotH}
            y2={top + plotH}
            stroke={icon.muted}
            strokeOpacity={0.35}
            strokeWidth={1}
          />
          {chart.type === 'bar'
            ? points.map((p, i) => {
                const slot = width / points.length;
                const w = Math.max(4, slot - pad * 2 - (compact ? 2 : 10));
                const h = Math.max(2, (p.value / max) * plotH);
                const x = i * slot + (slot - w) / 2;
                return (
                  <SvgGroupBar
                    key={p.label}
                    x={x}
                    w={w}
                    h={h}
                    y={top + plotH - h}
                    color={icon.primary}
                    label={compact ? null : p.label}
                    value={compact ? null : cellText(p.value, yType, currency, cents)}
                    labelY={height - 6}
                    textColor={icon.muted}
                    valueColor={icon.ink}
                  />
                );
              })
            : (() => {
                const step = points.length > 1 ? width / (points.length - 1) : 0;
                const xy = points.map((p, i) => [
                  points.length > 1 ? i * step : width / 2,
                  top + plotH - (p.value / max) * plotH,
                ]);
                const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ');
                return (
                  <>
                    <Path d={d} stroke={icon.primary} strokeWidth={2} fill="none" />
                    {compact
                      ? null
                      : xy.map(([x, y], i) => (
                          <Circle key={pointKeys[i]} cx={x} cy={y} r={3} fill={icon.primary} />
                        ))}
                  </>
                );
              })()}
        </Svg>
      ) : null}
    </View>
  );
}

function SvgGroupBar(p: {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  label: string | null;
  value: string | null;
  labelY: number;
  textColor: string;
  valueColor: string;
}) {
  return (
    <>
      <Rect x={p.x} y={p.y} width={p.w} height={p.h} rx={4} fill={p.color} />
      {p.value ? (
        <SvgText
          x={p.x + p.w / 2}
          y={p.y - 5}
          fontSize={10}
          fill={p.valueColor}
          textAnchor="middle"
        >
          {p.value}
        </SvgText>
      ) : null}
      {p.label ? (
        <SvgText
          x={p.x + p.w / 2}
          y={p.labelY}
          fontSize={10}
          fill={p.textColor}
          textAnchor="middle"
        >
          {p.label.length > 10 ? `${p.label.slice(0, 9)}…` : p.label}
        </SvgText>
      ) : null}
    </>
  );
}
