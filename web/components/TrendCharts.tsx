'use client';
import { useMemo } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { FAN_OFF_C, FAN_ON_C } from 'energy-monitor-contract/core';
import { axisFormatter, fmtNum, formatWibFull, niceTicks, yAxisWidth } from '@/lib/history-format';
import {
  buildTimeline,
  frozenSpans,
  insertGaps,
  type ChartRow,
  type FrozenSpan,
  type SeriesData,
  type TimelineKey,
} from '@/lib/series';
import { StatusTimeline, type TimelineRow } from './StatusTimeline';

// Mid-tone colors that stay readable on both the light and dark panel.
const ROOM_COLORS = ['#2f8fd8', '#e08a00', '#9b6bd6'] as const;
const POWER_COLOR = '#c4478a';
const VOLT_COLOR = '#2fa36b';
const ENERGY_COLOR = '#8a7a2a';

type NumKey = 't1' | 't2' | 't3' | 'h1' | 'h2' | 'h3' | 'v' | 'p' | 'e_wh';
type BandKey = 't1Band' | 't2Band' | 't3Band';

interface SeriesDef {
  key: NumKey;
  name: string;
  color: string;
  decimals: number;
  band?: BandKey;
}

interface ChartDef {
  id: string;
  title: string;
  unit: string;
  series: SeriesDef[];
  refs?: Array<{ y: number; label: string; color: string }>;
  domain?: [number | 'auto' | ((d: number) => number), number | 'auto' | ((d: number) => number)];
  decimalsAxis: number;
  desc: string;
}

const CHARTS: ChartDef[] = [
  {
    id: 'suhu',
    title: 'Suhu ruang',
    unit: '°C',
    decimalsAxis: 1,
    desc: 'Suhu ruang 1 sampai 3 dengan garis acuan 36 derajat (kipas menyala) dan 35 derajat (kipas mati)',
    series: [
      { key: 't1', name: 'Ruang 1', color: ROOM_COLORS[0], decimals: 1, band: 't1Band' },
      { key: 't2', name: 'Ruang 2', color: ROOM_COLORS[1], decimals: 1, band: 't2Band' },
      { key: 't3', name: 'Ruang 3', color: ROOM_COLORS[2], decimals: 1, band: 't3Band' },
    ],
    refs: [
      { y: FAN_ON_C, label: `Kipas menyala ${FAN_ON_C} °C`, color: 'var(--crit)' },
      { y: FAN_OFF_C, label: `Kipas mati ${FAN_OFF_C} °C`, color: 'var(--ok)' },
    ],
    domain: [(m) => Math.floor(Math.min(m, 33)), (m) => Math.ceil(Math.max(m, 38))],
  },
  {
    id: 'lembab',
    title: 'Kelembaban',
    unit: '%',
    decimalsAxis: 0,
    desc: 'Kelembaban relatif ruang 1 sampai 3',
    series: [
      { key: 'h1', name: 'Ruang 1', color: ROOM_COLORS[0], decimals: 1 },
      { key: 'h2', name: 'Ruang 2', color: ROOM_COLORS[1], decimals: 1 },
      { key: 'h3', name: 'Ruang 3', color: ROOM_COLORS[2], decimals: 1 },
    ],
  },
  {
    id: 'daya',
    title: 'Daya PZEM',
    unit: 'W',
    decimalsAxis: 0,
    desc: 'Daya aktif pada jalur UPS',
    series: [{ key: 'p', name: 'Daya', color: POWER_COLOR, decimals: 1 }],
    domain: [0, 'auto'],
  },
  {
    id: 'tegangan',
    title: 'Tegangan PZEM',
    unit: 'V',
    decimalsAxis: 0,
    desc: 'Tegangan jalur UPS',
    series: [{ key: 'v', name: 'Tegangan', color: VOLT_COLOR, decimals: 1 }],
  },
  {
    id: 'energi',
    title: 'Energi kumulatif PZEM',
    unit: 'Wh',
    decimalsAxis: 0,
    desc: 'Pembacaan energi kumulatif PZEM',
    series: [{ key: 'e_wh', name: 'Energi', color: ENERGY_COLOR, decimals: 0 }],
  },
];

function ChartTooltip({ active, payload, label, def, rows }: TooltipContentProps<number, string> & { def: ChartDef; rows: Map<number, ChartRow> }) {
  if (!active || !payload || payload.length === 0 || typeof label !== 'number') return null;
  const row = rows.get(label);
  return (
    <div className="border border-line bg-panel px-3 py-2 text-sm shadow-md">
      <div className="num mb-1 text-xs text-muted">{formatWibFull(label)} WIB</div>
      {def.series.map((s) => {
        const v = row ? row[s.key] : null;
        const b = s.band && row ? row[s.band] : null;
        return (
          <div key={s.key} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
              {s.name}
            </span>
            <span className="num font-semibold">
              {fmtNum(v, s.decimals)} {def.unit}
              {b ? <span className="ml-1 font-normal text-muted">({fmtNum(b[0], 1)} sampai {fmtNum(b[1], 1)})</span> : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function OneChart({
  def, data, rowsByTs, from, to, frozen, showBand,
}: {
  def: ChartDef;
  data: ChartRow[];
  rowsByTs: Map<number, ChartRow>;
  from: number;
  to: number;
  frozen: FrozenSpan[];
  showBand: boolean;
}) {
  const fmt = axisFormatter(to - from);
  const yScale = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    const keys: string[] = [];
    for (const s of def.series) {
      keys.push(s.key);
      if (s.band) keys.push(s.band);
    }
    const take = (v: unknown) => {
      if (typeof v === 'number' && Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    };
    for (const r of data) {
      for (const k of keys) {
        const v = (r as unknown as Record<string, unknown>)[k];
        if (Array.isArray(v)) v.forEach(take);
        else take(v);
      }
    }
    if (!Number.isFinite(min)) return null;
    const [d0, d1] = def.domain ?? ['auto', 'auto'];
    const lo = typeof d0 === 'number' ? d0 : typeof d0 === 'function' ? d0(min) : min;
    const hi = typeof d1 === 'number' ? d1 : typeof d1 === 'function' ? d1(max) : max;
    const t = niceTicks(lo, hi);
    const dec = Math.max(def.decimalsAxis, t.decimals);
    const labels = t.ticks.map((v) => fmtNum(v, dec));
    return { ticks: t.ticks, decimals: dec, width: yAxisWidth(labels), domain: [t.ticks[0], t.ticks[t.ticks.length - 1]] as [number, number] };
  }, [data, def]);
  return (
    <div className="flex flex-col gap-2 border border-line bg-canvas p-3">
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
          {def.refs?.map((r) => (
            <li key={r.y} className="flex items-center gap-1.5">
              <span className="inline-block w-4 border-t border-dashed" style={{ borderColor: r.color }} aria-hidden="true" />
              {r.label}
            </li>
          ))}
        </ul>
      </div>
      <div className="h-56 w-full" role="img" aria-label={`Grafik ${def.desc}`}>
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height: 224 }}>
          <ComposedChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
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
              width={yScale?.width ?? 48}
              domain={yScale?.domain ?? def.domain ?? ['auto', 'auto']}
              ticks={yScale?.ticks}
              tickFormatter={(v: number) => fmtNum(v, yScale?.decimals ?? def.decimalsAxis)}
            />
            {frozen.map((f) => (
              <ReferenceArea key={f.from} x1={f.from} x2={Math.max(f.to, f.from + 1)} fill="var(--warn)" fillOpacity={0.18} stroke="none" ifOverflow="hidden" />
            ))}
            {def.refs?.map((r) => (
              <ReferenceLine key={r.y} y={r.y} stroke={r.color} strokeDasharray="5 4" strokeWidth={1.5} />
            ))}
            <Tooltip content={(p) => <ChartTooltip {...(p as TooltipContentProps<number, string>)} def={def} rows={rowsByTs} />} />
            {showBand
              ? def.series.map((s) =>
                  s.band ? (
                    <Area key={s.band} dataKey={s.band} stroke="none" fill={s.color} fillOpacity={0.16} isAnimationActive={false} connectNulls={false} legendType="none" />
                  ) : null,
                )
              : null}
            {def.series.map((s) => (
              <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} type="linear" />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

const TIMELINES: Array<{ key: TimelineKey; label: string; room?: boolean }> = [
  { key: 'fan1', label: 'Kipas ruang 1' },
  { key: 'fan2', label: 'Kipas ruang 2' },
  { key: 'fan3', label: 'Kipas ruang 3' },
  { key: 'mcb', label: 'MCB (jalur kipas)' },
];

export function TrendCharts({ series, from, to }: { series: SeriesData; from: number; to: number }) {
  const { data, rowsByTs, frozen, timelines } = useMemo(() => {
    const data = insertGaps(series.rows, series.bucketS);
    const rowsByTs = new Map(series.rows.map((r) => [r.ts, r]));
    const frozen = frozenSpans(series.rows, series.bucketS);
    const timelines: TimelineRow[] = TIMELINES.map((t) => ({
      key: t.key,
      label: t.label,
      segments: buildTimeline(series.rows, t.key, series.bucketS, from, to),
      onLabel: t.key === 'mcb' ? 'terhubung' : 'menyala',
      offLabel: t.key === 'mcb' ? 'trip' : 'mati',
      offColor: t.key === 'mcb' ? 'var(--crit)' : 'var(--idle)',
    }));
    return { data, rowsByTs, frozen, timelines };
  }, [series, from, to]);

  return (
    <div className="flex flex-col gap-3">
      {frozen.length > 0 ? (
        <p className="border border-line bg-panel-2 px-3 py-2 text-sm text-warn" role="status">
          Ada {frozen.length} periode data beku pada rentang ini (nilai sensor dan PZEM sama selama 2 menit atau lebih), diberi blok kuning pada grafik.
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {CHARTS.map((def) => (
          <OneChart key={def.id} def={def} data={data} rowsByTs={rowsByTs} from={from} to={to} frozen={frozen} showBand={series.hasBand} />
        ))}
      </div>
      <StatusTimeline rows={timelines} from={from} to={to} />
    </div>
  );
}
