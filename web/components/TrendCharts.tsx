'use client';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { axisFormatterFor, formatDateTime, formatNumber } from '@/lib/format';
import type { ChartPoint } from '@/lib/series';

type SeriesKey = Exclude<keyof ChartPoint, 'ts'>;

interface SeriesDef {
  key: SeriesKey;
  name: string;
  color: string;
  decimals: number;
}

interface ChartDef {
  title: string;
  unit: string;
  series: SeriesDef[];
  zeroLine?: boolean;
  domain?: [number | 'auto', number | 'auto'];
}

const CHARTS: ChartDef[] = [
  {
    title: 'Tegangan',
    unit: 'V',
    series: [
      { key: 'utility_v', name: 'Utility', color: 'var(--util)', decimals: 2 },
      { key: 'battery_v', name: 'Baterai', color: 'var(--batt)', decimals: 2 },
    ],
  },
  {
    title: 'Arus',
    unit: 'A',
    zeroLine: true,
    series: [
      { key: 'utility_i', name: 'Utility', color: 'var(--util)', decimals: 3 },
      { key: 'battery_i', name: 'Baterai (+ isi, - kosong)', color: 'var(--batt)', decimals: 3 },
    ],
  },
  {
    title: 'Daya',
    unit: 'W',
    zeroLine: true,
    series: [
      { key: 'utility_p', name: 'Utility', color: 'var(--util)', decimals: 1 },
      { key: 'battery_p', name: 'Baterai', color: 'var(--batt)', decimals: 1 },
      { key: 'load_p', name: 'Beban', color: 'var(--load)', decimals: 1 },
    ],
  },
  {
    title: 'SOC baterai',
    unit: '%',
    domain: [0, 100],
    series: [{ key: 'soc_pct', name: 'SOC', color: 'var(--ok)', decimals: 1 }],
  },
];

function ChartTooltip({ active, payload, label, def }: TooltipContentProps<number, string> & { def: ChartDef }) {
  if (!active || !payload || payload.length === 0 || typeof label !== 'number') return null;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-sm shadow-lg">
      <div className="num mb-1 text-xs text-muted">{formatDateTime(label)}</div>
      {def.series.map((s) => {
        const item = payload.find((p) => p.dataKey === s.key);
        const v = item?.value;
        return (
          <div key={s.key} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
              {s.name}
            </span>
            <span className="num font-semibold">
              {typeof v === 'number' ? formatNumber(v, s.decimals) : '-'} {def.unit}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function OneChart({ def, points, from, to }: { def: ChartDef; points: ChartPoint[]; from: number; to: number }) {
  const fmt = axisFormatterFor(to - from);
  return (
    <div className="flex flex-col gap-2 rounded-md bg-panel-2 p-3 ring-1 ring-line">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {def.title} <span className="font-normal text-muted">({def.unit})</span>
        </h3>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          {def.series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 rounded" style={{ background: s.color }} aria-hidden="true" />
              {s.name}
            </li>
          ))}
        </ul>
      </div>
      <div className="h-52 w-full" role="img" aria-label={`Grafik ${def.title.toLowerCase()} utility dan baterai`}>
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height: 208 }}>
          <LineChart data={points} margin={{ top: 6, right: 8, bottom: 0, left: -8 }}>
            <CartesianGrid stroke="var(--grid)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="ts"
              type="number"
              scale="time"
              domain={[from, to]}
              allowDataOverflow
              tickFormatter={fmt}
              stroke="var(--muted)"
              tick={{ fill: 'var(--muted)', fontSize: 12 }}
              minTickGap={40}
            />
            <YAxis
              stroke="var(--muted)"
              tick={{ fill: 'var(--muted)', fontSize: 12 }}
              width={48}
              domain={def.domain ?? ['auto', 'auto']}
              tickFormatter={(v: number) => formatNumber(v, def.unit === 'A' ? 1 : 0)}
            />
            {def.zeroLine ? <ReferenceLine y={0} stroke="var(--muted)" strokeOpacity={0.6} /> : null}
            <Tooltip content={(p) => <ChartTooltip {...(p as TooltipContentProps<number, string>)} def={def} />} />
            {def.series.map((s) => (
              <Line
                key={s.key}
                dataKey={s.key}
                name={s.name}
                stroke={s.color}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
                type="linear"
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function TrendCharts({ points, from, to }: { points: ChartPoint[]; from: number; to: number }) {
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {CHARTS.map((def) => (
        <OneChart key={def.title} def={def} points={points} from={from} to={to} />
      ))}
    </div>
  );
}
