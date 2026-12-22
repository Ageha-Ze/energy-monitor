'use client';
import { useMemo } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { FAN_OFF_C, FAN_ON_C } from 'energy-monitor-contract/core';
import { findExtremes } from '@/lib/extremes';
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
    title: 'Suhu rack',
    unit: '°C',
    decimalsAxis: 1,
    desc: 'Suhu rack 1 sampai 3',
    series: [
      { key: 't1', name: 'Rack 1', color: ROOM_COLORS[0], decimals: 1, band: 't1Band' },
      { key: 't2', name: 'Rack 2', color: ROOM_COLORS[1], decimals: 1, band: 't2Band' },
      { key: 't3', name: 'Rack 3', color: ROOM_COLORS[2], decimals: 1, band: 't3Band' },
    ],
    refs: [
      { y: FAN_ON_C, label: `Kipas ON ${FAN_ON_C} °C`, color: 'var(--crit)' },
      { y: FAN_OFF_C, label: `Kipas OFF ${FAN_OFF_C} °C`, color: 'var(--ok)' },
    ],
    domain: [(m) => Math.floor(Math.min(m, 33)), (m) => Math.ceil(Math.max(m, 38))],
  },
  {
    id: 'lembab',
    title: 'Kelembaban',
    unit: '%',
    decimalsAxis: 0,
    desc: 'Kelembaban relatif rack 1 sampai 3',
    series: [
      { key: 'h1', name: 'Rack 1', color: ROOM_COLORS[0], decimals: 1 },
      { key: 'h2', name: 'Rack 2', color: ROOM_COLORS[1], decimals: 1 },
      { key: 'h3', name: 'Rack 3', color: ROOM_COLORS[2], decimals: 1 },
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
    title: 'Energi PZEM',
    unit: 'Wh',
    decimalsAxis: 0,
    desc: 'Energi PZEM',
    series: [{ key: 'e_wh', name: 'Energi', color: ENERGY_COLOR, decimals: 0 }],
  },
];


const EXT_MAX = 'var(--ext-max)';
const EXT_MIN = 'var(--ext-min)';

interface Marker {
  key: string;
  kind: 'max' | 'min';
  ts: number;
  v: number;
  decimals: number;
  label: boolean;
}

/** Dot with a background ring, plus an optional value label above (max) or below (min). */
function ExtremeShape({ cx, cy, kind, text, anchor }: { cx?: number; cy?: number; kind: 'max' | 'min'; text: string | null; anchor: 'start' | 'end' | 'middle' }) {
  if (typeof cx !== 'number' || typeof cy !== 'number') return <g />;
  const above = kind === 'max' ? cy > 22 : cy > 165;
  const ty = above ? cy - 10 : cy + 17;
  return (
    <g>
      <circle cx={cx} cy={cy} r={5} fill={kind === 'max' ? EXT_MAX : EXT_MIN} stroke="var(--canvas, #fff)" strokeWidth={2} />
      {text ? (
        <text
          x={anchor === 'start' ? cx - 4 : anchor === 'end' ? cx + 4 : cx}
          y={ty}
          textAnchor={anchor}
          fontSize={11}
          fontWeight={700}
          fill={kind === 'max' ? EXT_MAX : EXT_MIN}
          stroke="var(--canvas, #fff)"
          strokeWidth={3}
          paintOrder="stroke"
          className="num"
        >
          {text}
        </text>
      ) : null}
    </g>
  );
}

function ChartTooltip({ active, payload, label, def, rows }: TooltipContentProps<number, string> & { def: ChartDef; rows: Map<number, ChartRow> }) {
  if (!active || !payload || payload.length === 0 || typeof label !== 'number') return null;
  const row = rows.get(label);
  return (
    <div className="r-btn border border-line bg-panel px-3 py-2 text-sm shadow-md">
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
  const markers = useMemo(() => {
    const out: Marker[] = [];
    for (const s of def.series) {
      const e = findExtremes(rowsByTs.size ? Array.from(rowsByTs.values()) : [], (r) => r[s.key]);
      if (!e || e.flat) continue;
      out.push({ key: `${s.key}-max`, kind: 'max', ...e.max, decimals: s.decimals, label: false });
      out.push({ key: `${s.key}-min`, kind: 'min', ...e.min, decimals: s.decimals, label: false });
    }
    // Several series: label only the overall highest and lowest so texts do not pile up.
    const multi = def.series.length > 1;
    const hi = out.filter((m) => m.kind === 'max').reduce<Marker | null>((a, m) => (a === null || m.v > a.v ? m : a), null);
    const lo = out.filter((m) => m.kind === 'min').reduce<Marker | null>((a, m) => (a === null || m.v < a.v ? m : a), null);
    for (const m of out) m.label = !multi || m === hi || m === lo;
    return out;
  }, [def, rowsByTs]);
  return (
    <div className="flex flex-col gap-2 r-card border border-line bg-canvas p-3">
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
          {markers.length > 0 ? (
            <li className="flex items-center gap-2">
              <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: EXT_MAX }} aria-hidden="true" />maks</span>
              <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: EXT_MIN }} aria-hidden="true" />min</span>
            </li>
          ) : null}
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
            {markers.map((m) => {
              const mid = (from + to) / 2;
              const anchor = m.ts > mid + (to - from) * 0.25 ? 'end' : m.ts < mid - (to - from) * 0.25 ? 'start' : 'middle';
              return (
                <ReferenceDot
                  key={m.key}
                  x={m.ts}
                  y={m.v}
                  ifOverflow="visible"
                  shape={(p: { cx?: number; cy?: number }) => (
                    <ExtremeShape cx={p.cx} cy={p.cy} kind={m.kind} anchor={anchor} text={m.label ? `${m.kind === 'max' ? 'maks' : 'min'} ${fmtNum(m.v, m.decimals)} ${def.unit}` : null} />
                  )}
                />
              );
            })}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

const TIMELINES: Array<{ key: TimelineKey; label: string; room?: boolean }> = [
  { key: 'fan1', label: 'Kipas rack 1' },
  { key: 'fan2', label: 'Kipas rack 2' },
  { key: 'fan3', label: 'Kipas rack 3' },
  { key: 'mcb', label: 'MCB kipas' },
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
        <p className="r-btn border border-line bg-panel-2 px-3 py-2 text-sm text-warn" role="status">
          {frozen.length} periode data beku (blok kuning)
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
