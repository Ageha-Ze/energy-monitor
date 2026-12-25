'use client';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { FAN_OFF_C, FAN_ON_C, HOT_ON_C } from 'energy-monitor-contract/core';
import { findExtremes } from '@/lib/extremes';
import { axisFormatter, fmtNum, formatWibFull, niceTicks, yAxisWidth } from '@/lib/history-format';
import {
  buildTimeline,
  emptyKeys,
  frozenSpans,
  insertGaps,
  type ChartRow,
  type FrozenSpan,
  type SeriesData,
  type TimelineKey,
} from '@/lib/series';
import { axisUnits, cardTitle, type TrendCardConfig } from '@/lib/trend-cards';
import { getParam, type BandKey, type DomainHint, type NumKey, type TrendParam } from '@/lib/trend-params';
import { CardEditor } from './TrendCardEditor';
import { StatusTimeline, type TimelineRow } from './StatusTimeline';

interface SeriesDef {
  id: string;
  key: NumKey;
  name: string;
  unit: string;
  color: string;
  decimals: number;
  axis: number;
  band?: BandKey;
}

type Bound = number | 'auto' | ((d: number) => number);

interface AxisDef {
  /** Numeric id so the default (0) of reference lines/areas matches the left axis. */
  id: number;
  unit: string;
  decimalsAxis: number;
  domain: [Bound, Bound];
}

interface ChartDef {
  id: string;
  title: string;
  series: SeriesDef[];
  axes: AxisDef[];
  /** Y of the temperature axis when the card has a temperature param (fan reference lines). */
  tempAxis: number | null;
  desc: string;
}

// A line outside the axis domain is not drawn, so the 40 °C alarm line never stretches the axis by itself.
const REFS = [
  { y: HOT_ON_C, label: `Alarm ${HOT_ON_C} °C`, color: 'var(--warn)', dash: '10 3 2 3', width: 2.5, border: 'border-t-2 border-dotted' },
  { y: FAN_ON_C, label: `Kipas ON ${FAN_ON_C} °C`, color: 'var(--crit)', dash: '5 4', width: 1.5, border: 'border-t border-dashed' },
  { y: FAN_OFF_C, label: `Kipas OFF ${FAN_OFF_C} °C`, color: 'var(--ok)', dash: '5 4', width: 1.5, border: 'border-t border-dashed' },
];

function domainFor(hint: DomainHint): [Bound, Bound] {
  if (hint === 'temp') return [(m) => Math.floor(Math.min(m, 33)), (m) => Math.ceil(Math.max(m, 38))];
  if (hint === 'zero') return [0, 'auto'];
  return ['auto', 'auto'];
}

function unitSuffix(units: string[]): string {
  const u = units.filter((x) => x !== '');
  return u.length ? ` (${u.join(' / ')})` : '';
}

/** Turns a card config into everything the chart needs. */
function buildDef(card: TrendCardConfig): ChartDef {
  const params = card.params.map(getParam).filter((x): x is TrendParam => !!x);
  const units = axisUnits(card.params);
  const axes: AxisDef[] = units.map((unit, id) => {
    const first = params.find((x) => x.unit === unit)!;
    return { id, unit, decimalsAxis: first.axisDecimals, domain: domainFor(first.domain) };
  });
  const series: SeriesDef[] = params.map((x) => ({
    id: x.id, key: x.key, band: x.band, name: x.label, unit: x.unit, color: x.color, decimals: x.decimals, axis: units.indexOf(x.unit),
  }));
  const tempIdx = units.indexOf('°C');
  return {
    id: card.id,
    title: cardTitle(card),
    series,
    axes,
    tempAxis: tempIdx >= 0 ? tempIdx : null,
    desc: params.map((x) => x.label).join(', '),
  };
}

const unitText = (unit: string) => (unit ? ` ${unit}` : '');

const EXT_MAX = 'var(--ext-max)';
const EXT_MIN = 'var(--ext-min)';

interface Marker {
  key: string;
  axis: number;
  unit: string;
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
          strokeWidth={5}
          strokeLinejoin="round"
          style={{ paintOrder: 'stroke' }}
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
              {fmtNum(v, s.decimals)}{unitText(s.unit)}
              {b ? <span className="ml-1 font-normal text-muted">({fmtNum(b[0], 1)} sampai {fmtNum(b[1], 1)})</span> : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

interface Hover {
  chart: string;
  ts: number;
}

/** Row nearest to ts (rows sorted by ts), or null when ts is farther than maxGap from it. */
function nearestRow(rows: ChartRow[], ts: number, maxGap: number): ChartRow | null {
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].ts < ts) lo = mid + 1;
    else hi = mid;
  }
  let best = rows[lo];
  if (!best) return null;
  const prev = rows[lo - 1];
  if (prev && Math.abs(prev.ts - ts) < Math.abs(best.ts - ts)) best = prev;
  return Math.abs(best.ts - ts) <= maxGap ? best : null;
}

const OneChart = memo(function OneChart({
  def, data, rowsByTs, from, to, frozen, showBand, hoverTs, onHover,
}: {
  def: ChartDef;
  data: ChartRow[];
  rowsByTs: Map<number, ChartRow>;
  from: number;
  to: number;
  frozen: FrozenSpan[];
  showBand: boolean;
  /** Timestamp hovered on ANOTHER chart (null when this chart is hovered or none is). */
  hoverTs: number | null;
  onHover: (chart: string, ts: number | null) => void;
}) {
  const fmt = axisFormatter(to - from);
  const yScales = useMemo(() => {
    return def.axes.map((axis) => {
      let min = Infinity;
      let max = -Infinity;
      const keys: string[] = [];
      for (const s of def.series) {
        if (s.axis !== axis.id) continue;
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
      const [d0, d1] = axis.domain;
      const lo = typeof d0 === 'number' ? d0 : typeof d0 === 'function' ? d0(min) : min;
      const hi = typeof d1 === 'number' ? d1 : typeof d1 === 'function' ? d1(max) : max;
      const t = niceTicks(lo, hi);
      const dec = Math.max(axis.decimalsAxis, t.decimals);
      const labels = t.ticks.map((v) => fmtNum(v, dec));
      return { ticks: t.ticks, decimals: dec, width: yAxisWidth(labels), domain: [t.ticks[0], t.ticks[t.ticks.length - 1]] as [number, number] };
    });
  }, [data, def]);
  const markers = useMemo(() => {
    const out: Marker[] = [];
    for (const s of def.series) {
      const e = findExtremes(rowsByTs.size ? Array.from(rowsByTs.values()) : [], (r) => r[s.key]);
      if (!e || e.flat) continue;
      out.push({ key: `${s.key}-max`, axis: s.axis, unit: s.unit, kind: 'max', ...e.max, decimals: s.decimals, label: false });
      out.push({ key: `${s.key}-min`, axis: s.axis, unit: s.unit, kind: 'min', ...e.min, decimals: s.decimals, label: false });
    }
    // Label only one max and one min per card, taken from the left-axis series (values of
    // different units are not comparable), so texts do not pile up
    // (the right axis takes over when the left one has no data in this range).
    const labelAxis = out.some((m) => m.axis === 0) ? 0 : 1;
    const left = out.filter((m) => m.axis === labelAxis);
    const multi = def.series.filter((s) => s.axis === labelAxis).length > 1;
    const hi = left.filter((m) => m.kind === 'max').reduce<Marker | null>((a, m) => (a === null || m.v > a.v ? m : a), null);
    const lo = left.filter((m) => m.kind === 'min').reduce<Marker | null>((a, m) => (a === null || m.v < a.v ? m : a), null);
    for (const m of left) m.label = !multi || m === hi || m === lo;
    return out;
  }, [def, rowsByTs]);
  const sourceRows = useMemo(() => Array.from(rowsByTs.values()), [rowsByTs]);
  const empty = useMemo(() => new Set(emptyKeys(sourceRows, def.series.map((s) => s.key))), [sourceRows, def]);
  const syncRow = hoverTs === null ? null : nearestRow(sourceRows, hoverTs, Math.max((to - from) / 40, 1));
  const handleMove = (state: { activeLabel?: unknown }) => {
    const l = state?.activeLabel;
    onHover(def.id, typeof l === 'number' ? l : typeof l === 'string' && l !== '' && Number.isFinite(Number(l)) ? Number(l) : null);
  };
  return (
    <div className="flex flex-1 flex-col gap-2 r-card border border-line bg-canvas p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {def.title} <span className="font-normal text-muted">{unitSuffix(def.axes.map((a) => a.unit))}</span>
        </h3>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          {def.series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 rounded" style={{ background: s.color }} aria-hidden="true" />
              {s.name}{s.unit ? <span className="opacity-80"> ({s.unit})</span> : null}
              {empty.has(s.key) ? <span className="italic">: Tidak ada data</span> : null}
            </li>
          ))}
          {markers.length > 0 ? (
            <li className="flex items-center gap-2">
              <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: EXT_MAX }} aria-hidden="true" />maks</span>
              <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: EXT_MIN }} aria-hidden="true" />min</span>
            </li>
          ) : null}
          {(def.tempAxis !== null ? REFS : []).map((r) => (
            <li key={r.y} className="flex items-center gap-1.5">
              <span className={`inline-block w-4 ${r.border}`} style={{ borderColor: r.color }} aria-hidden="true" />
              {r.label}
            </li>
          ))}
        </ul>
      </div>
      {def.series.length === 0 ? (
        <div className="flex h-56 items-center justify-center r-btn border border-dashed border-line text-sm text-muted">Pilih parameter</div>
      ) : empty.size === def.series.length ? (
        <div className="flex h-56 items-center justify-center r-btn border border-dashed border-line text-sm text-muted">Tidak ada data</div>
      ) : (
      <div className="h-56 w-full [&_*:focus]:outline-none [&_*:focus-visible]:outline-none" role="img" aria-label={`Grafik ${def.desc}`}>
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height: 224 }}>
          <ComposedChart
            data={data}
            margin={{ top: 6, right: 8, bottom: 0, left: 0 }}
            onMouseMove={handleMove}
            onTouchMove={handleMove}
            onClick={handleMove}
            onMouseLeave={() => onHover(def.id, null)}
          >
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
            {def.axes.map((axis, k) => {
              const ys = yScales[k];
              return (
                <YAxis
                  key={axis.id}
                  yAxisId={axis.id}
                  orientation={k === 0 ? 'left' : 'right'}
                  stroke="var(--muted)"
                  tick={{ fill: 'var(--muted)', fontSize: 12 }}
                  width={ys?.width ?? 48}
                  domain={ys?.domain ?? axis.domain}
                  ticks={ys?.ticks}
                  tickFormatter={(v: number) => fmtNum(v, ys?.decimals ?? axis.decimalsAxis)}
                />
              );
            })}
            {frozen.map((f) => (
              <ReferenceArea key={f.from} yAxisId={0} x1={f.from} x2={Math.max(f.to, f.from + 1)} fill="var(--warn)" fillOpacity={0.18} stroke="none" ifOverflow="hidden" />
            ))}
            {def.tempAxis !== null
              ? REFS.map((r) => <ReferenceLine key={r.y} yAxisId={def.tempAxis!} y={r.y} stroke={r.color} strokeDasharray={r.dash} strokeWidth={r.width} />)
              : null}
            <Tooltip content={(p) => <ChartTooltip {...(p as TooltipContentProps<number, string>)} def={def} rows={rowsByTs} />} />
            {showBand
              ? def.series.map((s) =>
                  s.band ? (
                    <Area key={s.band} yAxisId={s.axis} dataKey={s.band} stroke="none" fill={s.color} fillOpacity={0.16} isAnimationActive={false} connectNulls={false} legendType="none" />
                  ) : null,
                )
              : null}
            {def.series.map((s) => (
              <Line key={s.key} yAxisId={s.axis} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} type="linear" />
            ))}
            {syncRow ? (
              <ReferenceLine yAxisId={0} x={syncRow.ts} stroke="var(--muted)" strokeOpacity={0.7} strokeDasharray="3 3" strokeWidth={1} ifOverflow="hidden" />
            ) : null}
            {syncRow
              ? def.series.map((s) => {
                  const v = syncRow[s.key];
                  return typeof v === 'number' && Number.isFinite(v) ? (
                    <ReferenceDot key={`sync-${s.key}`} yAxisId={s.axis} x={syncRow.ts} y={v} r={4} fill={s.color} stroke="var(--canvas, #fff)" strokeWidth={2} ifOverflow="hidden" />
                  ) : null;
                })
              : null}
            {markers.map((m) => {
              const mid = (from + to) / 2;
              const anchor = m.ts > mid + (to - from) * 0.25 ? 'end' : m.ts < mid - (to - from) * 0.25 ? 'start' : 'middle';
              return (
                <ReferenceDot
                  key={m.key}
                  yAxisId={m.axis}
                  x={m.ts}
                  y={m.v}
                  ifOverflow="visible"
                  shape={(p: { cx?: number; cy?: number }) => (
                    <ExtremeShape cx={p.cx} cy={p.cy} kind={m.kind} anchor={anchor} text={m.label ? `${m.kind === 'max' ? 'maks' : 'min'} ${fmtNum(m.v, m.decimals)}${unitText(m.unit)}` : null} />
                  )}
                />
              );
            })}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      )}
    </div>
  );
});

const TIMELINES: Array<{ key: TimelineKey; label: string; room?: boolean }> = [
  { key: 'fan1', label: 'Kipas 1' },
  { key: 'fan2', label: 'Kipas 2' },
  { key: 'fan3', label: 'Kipas 3' },
  { key: 'mcb', label: 'CB01' },
];

export function TrendCharts({
  series, from, to, cards, editing, onChange,
}: {
  series: SeriesData;
  from: number;
  to: number;
  cards: TrendCardConfig[];
  editing: boolean;
  onChange: (next: TrendCardConfig[]) => void;
}) {
  const defs = useMemo(() => cards.map(buildDef), [cards]);
  const { data, rowsByTs, frozen, timelines } = useMemo(() => {
    const data = insertGaps(series.rows, series.bucketS);
    const rowsByTs = new Map(series.rows.map((r) => [r.ts, r]));
    const frozen = frozenSpans(series.rows, series.bucketS);
    const timelines: TimelineRow[] = TIMELINES.map((t) => ({
      key: t.key,
      label: t.label,
      segments: buildTimeline(series.rows, t.key, series.bucketS, from, to),
      onLabel: t.key === 'mcb' ? 'terhubung' : 'menyala',
      offLabel: t.key === 'mcb' ? 'terputus' : 'mati',
      offColor: t.key === 'mcb' ? 'var(--crit)' : 'var(--idle)',
    }));
    return { data, rowsByTs, frozen, timelines };
  }, [series, from, to]);

  // Shared hover: the hovered chart shows its tooltip, all others a cursor line at the same timestamp.
  const [hover, setHover] = useState<Hover | null>(null);
  const pending = useRef<Hover | null>(null);
  const raf = useRef<number | null>(null);
  const onHover = useCallback((chart: string, ts: number | null) => {
    pending.current = ts === null ? null : { chart, ts };
    if (ts === null) {
      // Leaving chart A must not clear a hover that already moved to chart B.
      if (raf.current !== null) cancelAnimationFrame(raf.current);
      raf.current = null;
      setHover((h) => (h && h.chart !== chart ? h : null));
      return;
    }
    if (raf.current !== null) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = null;
      const n = pending.current;
      if (n) setHover((h) => (h && h.chart === n.chart && h.ts === n.ts ? h : n));
    });
  }, []);
  useEffect(() => () => { if (raf.current !== null) cancelAnimationFrame(raf.current); }, []);

  return (
    <div className="flex flex-col gap-3">
      {frozen.length > 0 ? (
        <p className="r-btn border border-line bg-panel-2 px-3 py-2 text-sm text-warn" role="status">
          {frozen.length} periode data beku (blok kuning)
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {defs.map((def, k) => (
          <div key={def.id} className="flex min-w-0 flex-col gap-2">
            {editing ? <CardEditor cards={cards} index={k} onChange={onChange} /> : null}
            <OneChart def={def} data={data} rowsByTs={rowsByTs} from={from} to={to} frozen={frozen} showBand={series.hasBand} hoverTs={hover && hover.chart !== def.id ? hover.ts : null} onHover={onHover} />
          </div>
        ))}
        {defs.length === 0 ? (
          <p className="r-card border border-dashed border-line bg-panel-2 p-4 text-sm text-muted lg:col-span-2">Belum ada kartu. Pilih Atur kartu lalu Tambah kartu.</p>
        ) : null}
      </div>
      <StatusTimeline rows={timelines} from={from} to={to} hoverTs={hover?.ts ?? null} />
    </div>
  );
}
