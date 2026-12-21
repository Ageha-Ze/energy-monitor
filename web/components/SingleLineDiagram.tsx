'use client';
// Single-line diagram of the datacenter panel (style of the earlier single-line view, new topology).
// Topology: PLN, UPS, PZEM, breaker CB01 inline, then a bus feeding three rack cards (rack icon, MD02, fan).
// Wide drawing from 640 px, tall portrait drawing below that. Icons are /icons/*.webp; missing files just leave a gap.
import type { ReactNode } from 'react';
import type { Reading } from '@/lib/contract';
import { formatNumber } from '@/lib/format';
import { singleLineState, type Energy, type RoomLine, type SingleLineState, type WireKey } from '@/lib/single-line';
import type { Tone } from '@/lib/tone';
import { Panel } from './ui';

const FILL: Record<Tone, string> = { ok: 'fill-ok', warn: 'fill-warn', crit: 'fill-crit', idle: 'fill-muted' };
const ENERGY_COLOR: Record<Energy, string> = { on: 'var(--energy)', off: 'var(--idle)', unknown: 'var(--idle)' };

function Wire({ d, e }: { d: string; e: Energy }) {
  if (e === 'on') return <path d={d} fill="none" style={{ stroke: ENERGY_COLOR.on }} strokeWidth={3.5} strokeLinejoin="round" />;
  return <path d={d} fill="none" style={{ stroke: ENERGY_COLOR[e] }} strokeWidth={3} strokeDasharray="7 6" opacity={e === 'unknown' ? 0.5 : 1} strokeLinejoin="round" />;
}

function Equip({ name, x, y, size, on = true }: { name: string; x: number; y: number; size: number; on?: boolean }) {
  return <image href={`/icons/${name}.webp`} x={x} y={y} width={size} height={size} className={on ? undefined : 'equip-off'} aria-hidden="true" />;
}

function Txt({ x, y, anchor = 'middle', children, size = 13 }: { x: number; y: number; anchor?: 'start' | 'middle' | 'end'; children: ReactNode; size?: number }) {
  return (
    <text x={x} y={y} textAnchor={anchor} className="fill-ink font-bold uppercase tracking-wide" style={{ fontSize: size }}>
      {children}
    </text>
  );
}

function State({ x, y, tone, anchor = 'middle', children, size = 14 }: { x: number; y: number; tone: Tone; anchor?: 'start' | 'middle' | 'end'; children: ReactNode; size?: number }) {
  return (
    <text x={x} y={y} textAnchor={anchor} className={`font-bold ${FILL[tone]}`} style={{ fontSize: size }}>
      {children}
    </text>
  );
}

function Metric({ x, y, name, value, unit, w = 120, dim }: { x: number; y: number; name: string; value: string; unit: string; w?: number; dim: boolean }) {
  return (
    <g opacity={dim ? 0.7 : 1}>
      <text x={x} y={y} className="fill-muted" style={{ fontSize: 14 }}>
        {name}
      </text>
      <text x={x + w} y={y} textAnchor="end" className="num fill-ink font-bold" style={{ fontSize: 17 }}>
        {value}
      </text>
      <text x={x + w + 5} y={y} style={{ fill: 'var(--energy)', fontSize: 13 }} className="font-semibold">
        {unit}
      </text>
    </g>
  );
}

/**
 * Knife switch, pivot at (x, y), other contact 60 units along the direction. rotate 90 draws it downward.
 * Both contacts are hollow rings so a closed switch is still visible on top of its wire.
 * Open blade is tilted 24 degrees; computed here so no CSS transform is needed.
 */
function Switch({ x, y, closed, color, rotate = 0 }: { x: number; y: number; closed: boolean; color: string; rotate?: 0 | 90 }) {
  const a = closed ? 0 : (24 * Math.PI) / 180;
  return (
    <g transform={rotate === 0 ? undefined : `rotate(${rotate} ${x} ${y})`}>
      <line x1={x} y1={y} x2={x + 56 * Math.cos(a)} y2={y - 56 * Math.sin(a)} style={{ stroke: color }} strokeWidth={4} strokeLinecap="round" />
      <circle cx={x} cy={y} r={5} className="fill-panel" style={{ stroke: color }} strokeWidth={2.5} />
      <circle cx={x + 60} cy={y} r={5} className="fill-panel" style={{ stroke: color }} strokeWidth={2.5} />
    </g>
  );
}

function mcbColor(s: SingleLineState): string {
  return !s.known ? 'var(--idle)' : s.mcbClosed ? 'var(--energy)' : 'var(--crit)';
}

function Fan({ cx, y, size, room }: { cx: number; y: number; size: number; room: RoomLine }) {
  const blade = size * 0.62;
  return (
    <g>
      <Equip name="fan" x={cx - size / 2} y={y} size={size} on={room.fanSpinning} />
      <image
        href="/icons/fan-blade.webp"
        x={cx - blade / 2}
        y={y + (size - blade) / 2}
        width={blade}
        height={blade}
        className={room.fanSpinning ? 'fan-spin' : 'equip-off'}
        aria-hidden="true"
      />
    </g>
  );
}

function tempText(v: number | null): string {
  return v === null ? '-' : formatNumber(v, 1);
}

function PzemReadings({ r, x, y, dim, w = 120 }: { r: Reading | null; x: number; y: number; dim: boolean; w?: number }) {
  const rows: [string, string, string][] = [
    ['Tegangan', formatNumber(r?.v, 1), 'V'],
    ['Arus', formatNumber(r?.i, 3), 'A'],
    ['Daya', formatNumber(r?.p, 1), 'W'],
    ['Energi', formatNumber(r?.e_wh, 0), 'Wh'],
    ['Frekuensi', formatNumber(r?.f, 1), 'Hz'],
    ['Faktor daya', formatNumber(r?.pf, 2), ''],
  ];
  return (
    <>
      {rows.map(([n, v, u], i) => (
        <Metric key={n} x={x} y={y + i * 20} name={n} value={v} unit={u} w={w} dim={dim} />
      ))}
    </>
  );
}

const rackLabel = (n: number) => `RACK ${String(n).padStart(2, '0')}`;

/** One bordered rack card: header, rack icon, MD02 climate, fan. (x, y) is the top-left corner. */
function RackCard({ room, x, y, w, h, s, compact }: { room: RoomLine; x: number; y: number; w: number; h: number; s: SingleLineState; compact: boolean }) {
  const pad = compact ? 12 : 16;
  const ic = compact ? 60 : 90;
  const rowY = y + (compact ? 48 : 56);
  const md = x + (compact ? 188 : 218);
  const fan = x + (compact ? 318 : 360);
  const mdSize = compact ? 40 : 52;
  const fanSize = compact ? 52 : 64;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={4}
        fill={room.hot ? 'var(--warn)' : 'none'}
        fillOpacity={room.hot ? 0.14 : 0}
        style={{ stroke: 'var(--ink)' }}
        strokeWidth={2.5}
        strokeDasharray="9 6"
      />
      <text x={x + pad} y={y + 28} className="fill-ink font-bold" style={{ fontSize: 16, letterSpacing: '0.08em' }}>
        {rackLabel(room.n)}
      </text>
      {room.hot ? (
        <text x={x + w - pad} y={y + 28} textAnchor="end" className="fill-warn font-bold uppercase" style={{ fontSize: 14 }}>
          Panas
        </text>
      ) : null}

      <Equip name="rack" x={x + pad} y={rowY + (compact ? 6 : 12)} size={ic} />

      <Equip name="md02" x={md - mdSize / 2} y={rowY - 4} size={mdSize} on={s.known} />
      <text x={md} y={rowY + mdSize + (compact ? 18 : 22)} textAnchor="middle" className={`num font-bold ${room.hot ? 'fill-warn' : 'fill-ink'}`} style={{ fontSize: compact ? 19 : 23 }}>
        {tempText(room.temp)} °C
      </text>
      <text x={md} y={rowY + mdSize + (compact ? 38 : 44)} textAnchor="middle" className="num fill-muted" style={{ fontSize: compact ? 14 : 16 }}>
        {tempText(room.hum)} % RH
      </text>

      <Fan cx={fan} y={rowY - 4} size={fanSize} room={room} />
      <Txt x={fan} y={rowY + fanSize + (compact ? 18 : 22)} size={compact ? 12 : 14}>Kipas {room.n}</Txt>
      <State x={fan} y={rowY + fanSize + (compact ? 36 : 42)} tone={room.fanTone} size={compact ? 13 : 15}>{room.fanText}</State>
    </g>
  );
}

function Breaker({ s, x, y, vertical = false }: { s: SingleLineState; x: number; y: number; vertical?: boolean }) {
  return <Switch x={x} y={y} closed={s.mcbClosed} color={mcbColor(s)} rotate={vertical ? 90 : 0} />;
}

function WideDiagram({ r, s }: { r: Reading | null; s: SingleLineState }) {
  const w = s.wires;
  const Y = 115;
  const RX = 660;
  const RW = 430;
  const RH = 190;
  const TOPS = [20, 230, 440];
  const BUS_X = 620;
  const lastY = TOPS[2] + RH / 2;
  const paths: Record<WireKey, string> = {
    plnUps: `M100 ${Y} H180`,
    upsPzem: `M260 ${Y} H340`,
    pzemCb: `M420 ${Y} H465`,
    cbBus: `M535 ${Y} H${BUS_X} V${lastY}`,
    rack1: `M${BUS_X} ${TOPS[0] + RH / 2} H${RX}`,
    rack2: `M${BUS_X} ${TOPS[1] + RH / 2} H${RX}`,
    rack3: `M${BUS_X} ${TOPS[2] + RH / 2} H${RX}`,
  };
  return (
    <svg viewBox="0 0 1100 650" className="h-auto w-full min-w-[640px] lg:absolute lg:inset-0 lg:h-full lg:min-w-0" preserveAspectRatio="xMidYMid meet" role="img" aria-label={s.summary}>
      <title>{s.summary}</title>

      {(Object.keys(paths) as WireKey[]).map((k) => (
        <Wire key={k} d={paths[k]} e={w[k]} />
      ))}

      <Equip name="pln" x={20} y={Y - 40} size={80} on={s.pln === 'on'} />
      <Txt x={60} y={176}>PLN</Txt>
      <State x={60} y={196} tone={s.plnTone}>{s.plnText}</State>
      <Equip name="ups" x={180} y={Y - 40} size={80} on={s.pln === 'on'} />
      <Txt x={220} y={176}>UPS</Txt>
      <Equip name="pzem" x={340} y={Y - 40} size={80} on={s.pln === 'on'} />
      <Txt x={380} y={176}>PZEM</Txt>
      <PzemReadings r={r} x={306} y={208} dim={s.dim} />

      <Breaker s={s} x={465} y={Y} />
      <Equip name={s.mcbClosed || !s.known ? 'mcb-on' : 'mcb-off'} x={476} y={20} size={48} on={s.known} />
      <Txt x={500} y={150}>CB01</Txt>
      <State x={500} y={171} tone={s.mcbTone} size={15}>{s.mcbText}</State>

      {s.rooms.map((room, i) => (
        <RackCard key={room.n} room={room} x={RX} y={TOPS[i]} w={RW} h={RH} s={s} compact={false} />
      ))}
    </svg>
  );
}

function PortraitDiagram({ r, s }: { r: Reading | null; s: SingleLineState }) {
  const w = s.wires;
  const X = 60;
  const LX = 116;
  const RAIL = 20;
  const BX = 40;
  const BW = 402;
  const BH = 150;
  const TOPS = [640, 806, 972];
  const mid = (i: number) => TOPS[i] + BH / 2;
  const paths: Record<WireKey, string> = {
    plnUps: `M${X} 80 V112`,
    upsPzem: `M${X} 184 V216`,
    pzemCb: `M${X} 400 V440`,
    cbBus: `M${X} 500 V570 H${RAIL} V${mid(2)}`,
    rack1: `M${RAIL} ${mid(0)} H${BX}`,
    rack2: `M${RAIL} ${mid(1)} H${BX}`,
    rack3: `M${RAIL} ${mid(2)} H${BX}`,
  };
  return (
    <svg viewBox="0 0 450 1140" className="mx-auto h-auto w-full max-w-[450px]" role="img" aria-label={s.summary}>
      <title>{s.summary}</title>

      {(Object.keys(paths) as WireKey[]).map((k) => (
        <Wire key={k} d={paths[k]} e={w[k]} />
      ))}

      <Equip name="pln" x={24} y={8} size={72} on={s.pln === 'on'} />
      <Txt x={LX} y={36} anchor="start">PLN</Txt>
      <State x={LX} y={58} tone={s.plnTone} anchor="start" size={15}>{s.plnText}</State>
      <Equip name="ups" x={24} y={112} size={72} on={s.pln === 'on'} />
      <Txt x={LX} y={152} anchor="start">UPS</Txt>
      <Equip name="pzem" x={24} y={216} size={72} on={s.pln === 'on'} />
      <Txt x={LX} y={238} anchor="start">PZEM</Txt>
      <PzemReadings r={r} x={LX} y={262} dim={s.dim} w={130} />

      <Breaker s={s} x={X} y={440} vertical />
      <Equip name={s.mcbClosed || !s.known ? 'mcb-on' : 'mcb-off'} x={X + 56} y={424} size={44} on={s.known} />
      <Txt x={X + 112} y={466} anchor="start">CB01</Txt>
      <State x={X + 112} y={488} tone={s.mcbTone} anchor="start" size={15}>{s.mcbText}</State>

      {s.rooms.map((room, i) => (
        <RackCard key={room.n} room={room} x={BX} y={TOPS[i]} w={BW} h={BH} s={s} compact />
      ))}
    </svg>
  );
}

function Legend() {
  const item = 'flex items-center gap-2';
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
      <li className={item}>
        <svg width="28" height="8" aria-hidden="true">
          <line x1="0" y1="4" x2="28" y2="4" style={{ stroke: 'var(--energy)' }} strokeWidth="3.5" />
        </svg>
        Berenergi
      </li>
      <li className={item}>
        <svg width="28" height="8" aria-hidden="true">
          <line x1="0" y1="4" x2="28" y2="4" style={{ stroke: 'var(--idle)' }} strokeWidth="3" strokeDasharray="7 6" />
        </svg>
        Tidak berenergi
      </li>
    </ul>
  );
}

export function SingleLineDiagram({ r, stale, frozen }: { r: Reading | null; stale: boolean; frozen: boolean }) {
  const s = singleLineState(r, { stale, frozen });
  return (
    <Panel title="Diagram satu garis" id="single-line" right={<Legend />} bodyClassName="p-3 lg:flex lg:min-h-0 lg:flex-col lg:p-2" className="lg:min-h-0 lg:flex-1">
      <figure className="w-full lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
        {s.note ? <p className="mb-2 border border-warn px-2 py-1 text-sm font-semibold text-warn">{s.note}</p> : null}
        <div className={`${s.dim ? 'opacity-60' : ''} lg:flex lg:min-h-0 lg:flex-1 lg:flex-col`}>
          <div className="relative hidden overflow-x-auto sm:block lg:min-h-0 lg:flex-1 lg:overflow-hidden">
            <WideDiagram r={r} s={s} />
          </div>
          <div className="sm:hidden">
            <PortraitDiagram r={r} s={s} />
          </div>
        </div>
        <figcaption className="sr-only">{s.summary}</figcaption>
      </figure>
    </Panel>
  );
}
