'use client';
// Single-line diagram of the datacenter panel (style of the earlier single-line view, new topology).
// Topology: Panel LVMDP (PLN), Panel UPS, Panel PDU (PZEM, CB01 inline), Server Room (bus, three rack cards with MD02 and fan).
// Wide drawing from 1024 px (fits the card, no scroll), tall portrait drawing below that. Icons are /icons/*.webp; missing files just leave a gap.
import type { ReactNode } from 'react';
import type { Reading } from '@/lib/contract';
import { formatNumber } from '@/lib/format';
import { singleLineState, type Energy, type RoomLine, type SingleLineState, type WireKey } from '@/lib/single-line';
import type { Tone } from '@/lib/tone';
import { Panel } from './ui';

const FILL: Record<Tone, string> = { ok: 'fill-ok', warn: 'fill-warn', crit: 'fill-crit', idle: 'fill-muted' };
const ENERGY_COLOR: Record<Energy, string> = { on: 'var(--energy)', off: 'var(--idle)', unknown: 'var(--idle)' };

/** Energized wire plus a moving-dash overlay; each path's `d` starts at the source side, so the flow runs source to load. */
function Wire({ d, e, flow }: { d: string; e: Energy; flow: boolean }) {
  if (e === 'on') {
    return (
      <>
        <path d={d} fill="none" style={{ stroke: ENERGY_COLOR.on }} strokeWidth={3.5} strokeLinejoin="round" />
        {flow ? <path d={d} fill="none" className="wire-flow" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" /> : null}
      </>
    );
  }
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

/**
 * UPS parameters. The current UPS has no data port, so every value is null and shows "-".
 * The rows are there so a smart UPS can be wired in later without a layout change.
 */
const UPS_ROWS: [string, number | null, number, string][] = [
  ['Tegangan in', null, 1, 'V'],
  ['Tegangan out', null, 1, 'V'],
  ['Beban', null, 0, '%'],
  ['Baterai', null, 0, '%'],
  ['Sisa waktu', null, 0, 'mnt'],
  ['Frekuensi', null, 1, 'Hz'],
];

function UpsReadings({ x, y, dim, w = 120 }: { x: number; y: number; dim: boolean; w?: number }) {
  return (
    <>
      {UPS_ROWS.map(([n, v, d, u], i) => (
        <Metric key={n} x={x} y={y + i * 20} name={n} value={formatNumber(v, d)} unit={u} w={w} dim={dim} />
      ))}
    </>
  );
}

const rackLabel =(n: number) => `Rack ${String(n).padStart(2, '0')}`;

/** Rounded outline with a bold title; draws a panel or room on the diagram. */
function Group({ x, y, w, h, title, titleX }: { x: number; y: number; w: number; h: number; title: string; titleX?: number }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={8} fill="none" style={{ stroke: 'var(--ink)' }} strokeWidth={2} />
      <text x={titleX ?? x + 16} y={y + 26} className="fill-ink font-bold" style={{ fontSize: 16 }}>
        {title}
      </text>
    </g>
  );
}

/** One bordered rack card: header, rack icon, MD02 climate, fan. (x, y) is the top-left corner. */
function RackCard({ room, x, y, w, h, s, compact }: { room: RoomLine; x: number; y: number; w: number; h: number; s: SingleLineState; compact: boolean }) {
  const pad = compact ? 12 : 16;
  const ic = compact ? 60 : 90;
  const rowY = y + (compact ? 46 : 52);
  const md = x + (compact ? 180 : 218);
  const fan = x + (compact ? 304 : 360);
  const mdSize = compact ? 40 : 52;
  const fanSize = compact ? 52 : 64;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={6}
        fill={room.hot ? 'var(--warn)' : 'none'}
        fillOpacity={room.hot ? 0.14 : 0}
        style={{ stroke: 'var(--ink)' }}
        strokeWidth={2.5}
        strokeDasharray="9 6"
      />
      <text x={x + pad} y={y + 28} className="fill-ink font-bold" style={{ fontSize: 16 }}>
        {rackLabel(room.n)}
      </text>
      {room.hot ? (
        <text x={x + w - pad} y={y + 28} textAnchor="end" className="fill-warn font-bold uppercase" style={{ fontSize: 14 }}>
          Panas
        </text>
      ) : null}

      <Equip name="rack" x={x + pad} y={rowY + (compact ? 6 : 8)} size={ic} />

      <Equip name="md02" x={md - mdSize / 2} y={rowY - 4} size={mdSize} on={s.known} />
      <text x={md} y={rowY + mdSize + (compact ? 18 : 20)} textAnchor="middle" className={`num font-bold ${room.hot ? 'fill-warn' : 'fill-ink'}`} style={{ fontSize: compact ? 19 : 23 }}>
        {tempText(room.temp)} °C
      </text>
      <text x={md} y={rowY + mdSize + (compact ? 38 : 40)} textAnchor="middle" className="num fill-muted" style={{ fontSize: compact ? 14 : 16 }}>
        {tempText(room.hum)} % RH
      </text>

      <Fan cx={fan} y={rowY - 4} size={fanSize} room={room} />
      <Txt x={fan} y={rowY + fanSize + (compact ? 16 : 18)} size={compact ? 12 : 14}>Kipas {room.n}</Txt>
      <State x={fan} y={rowY + fanSize + (compact ? 33 : 36)} tone={room.fanTone} size={compact ? 13 : 15}>{room.fanText}</State>
    </g>
  );
}

function Breaker({ s, x, y, vertical = false }: { s: SingleLineState; x: number; y: number; vertical?: boolean }) {
  return <Switch x={x} y={y} closed={s.mcbClosed} color={mcbColor(s)} rotate={vertical ? 90 : 0} />;
}

function WideDiagram({ r, s }: { r: Reading | null; s: SingleLineState }) {
  const w = s.wires;
  const Y = 324;
  const RX = 1015;
  const RW = 430;
  const RH = 176;
  const TOPS = [48, 236, 424];
  const BUS_X = 975;
  const R = 8;
  const c = (i: number) => TOPS[i] + RH / 2;
  const paths: Record<WireKey, string> = {
    plnUps: `M190 ${Y} H420`,
    upsPzem: `M500 ${Y} H650`,
    pzemCb: `M730 ${Y} H810`,
    cbBus: `M870 ${Y} H${BUS_X} M${BUS_X} ${Y} V${c(0) + R} M${BUS_X} ${Y} V${c(2) - R}`,
    rack1: `M${BUS_X} ${c(0) + R} Q${BUS_X} ${c(0)} ${BUS_X + R} ${c(0)} H${RX}`,
    rack2: `M${BUS_X} ${c(1)} H${RX}`,
    rack3: `M${BUS_X} ${c(2) - R} Q${BUS_X} ${c(2)} ${BUS_X + R} ${c(2)} H${RX}`,
  };
  return (
    <svg viewBox="0 0 1470 624" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid meet" role="img" aria-label={s.summary}>
      <title>{s.summary}</title>

      <Group x={10} y={190} w={280} h={362} title="Panel LVMDP" />
      <Group x={320} y={190} w={280} h={362} title="Panel UPS" />
      <Group x={630} y={190} w={280} h={362} title="Panel PDU" />
      <Group x={940} y={8} w={520} h={604} title="Server Room" />

      {(Object.keys(paths) as WireKey[]).map((k) => (
        <Wire key={k} d={paths[k]} e={w[k]} flow={s.known && !s.dim} />
      ))}

      <Equip name="pln" x={110} y={Y - 40} size={80} on={s.pln === 'on'} />
      <Txt x={150} y={386}>PLN</Txt>
      <State x={150} y={406} tone={s.plnTone}>{s.plnText}</State>
      {/* PLN meter not installed yet: show "-" until its data arrives. */}
      <PzemReadings r={null} x={75} y={436} dim={s.dim} />

      <Equip name="ups" x={420} y={Y - 40} size={80} on={s.pln === 'on'} />
      <Txt x={460} y={386}>UPS</Txt>
      <UpsReadings x={385} y={436} dim={s.dim} />

      <Equip name="pzem" x={650} y={Y - 40} size={80} on={s.pln === 'on'} />
      <text x={646} y={386} className="fill-ink font-bold" style={{ fontSize: 14 }}>Power Meter (PZEM)</text>
      <PzemReadings r={r} x={646} y={436} dim={s.dim} />

      <Breaker s={s} x={810} y={Y} />
      <Txt x={840} y={266}>CB01</Txt>
      <State x={840} y={287} tone={s.mcbTone} size={15}>{s.mcbText}</State>

      {s.rooms.map((room, i) => (
        <RackCard key={room.n} room={room} x={RX} y={TOPS[i]} w={RW} h={RH} s={s} compact={false} />
      ))}
    </svg>
  );
}

function PortraitDiagram({ r, s }: { r: Reading | null; s: SingleLineState }) {
  const w = s.wires;
  const X = 44;
  const LX = 92;
  const BX = 72;
  const BW = 374;
  const BH = 150;
  const TOPS = [828, 990, 1152];
  const mid = (i: number) => TOPS[i] + BH / 2;
  const R = 8;
  const paths: Record<WireKey, string> = {
    plnUps: `M${X} 108 V276`,
    upsPzem: `M${X} 332 V544`,
    pzemCb: `M${X} 600 V676`,
    cbBus: `M${X} 736 V${mid(2) - R}`,
    rack1: `M${X} ${mid(0)} H${BX}`,
    rack2: `M${X} ${mid(1)} H${BX}`,
    rack3: `M${X} ${mid(2) - R} Q${X} ${mid(2)} ${X + R} ${mid(2)} H${BX}`,
  };
  return (
    <svg viewBox="0 0 460 1322" className="mx-auto h-auto w-full max-w-[460px]" role="img" aria-label={s.summary}>
      <title>{s.summary}</title>

      <Group x={4} y={8} w={452} h={240} title="Panel LVMDP" titleX={72} />
      <Group x={4} y={262} w={452} h={230} title="Panel UPS" titleX={72} />
      <Group x={4} y={508} w={452} h={254} title="Panel PDU" titleX={72} />
      <Group x={4} y={788} w={452} h={526} title="Server Room" titleX={72} />

      {(Object.keys(paths) as WireKey[]).map((k) => (
        <Wire key={k} d={paths[k]} e={w[k]} flow={s.known && !s.dim} />
      ))}

      <Equip name="pln" x={16} y={52} size={56} on={s.pln === 'on'} />
      <Txt x={LX} y={76} anchor="start">PLN</Txt>
      <State x={LX} y={98} tone={s.plnTone} anchor="start" size={15}>{s.plnText}</State>
      <PzemReadings r={null} x={LX} y={132} dim={s.dim} w={130} />

      <Equip name="ups" x={16} y={290} size={56} on={s.pln === 'on'} />
      <Txt x={LX} y={322} anchor="start">UPS</Txt>
      <UpsReadings x={LX} y={356} dim={s.dim} w={130} />

      <Equip name="pzem" x={16} y={544} size={56} on={s.pln === 'on'} />
      <text x={LX} y={570} className="fill-ink font-bold" style={{ fontSize: 14 }}>Power Meter (PZEM)</text>
      <PzemReadings r={r} x={LX} y={598} dim={s.dim} w={130} />

      <Breaker s={s} x={X} y={676} vertical />
      <Txt x={LX} y={720} anchor="start">CB01</Txt>
      <State x={LX} y={742} tone={s.mcbTone} anchor="start" size={15}>{s.mcbText}</State>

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
          <div className="relative hidden lg:block lg:min-h-0 lg:flex-1 lg:overflow-hidden">
            <WideDiagram r={r} s={s} />
          </div>
          <div className="lg:hidden">
            <PortraitDiagram r={r} s={s} />
          </div>
        </div>
        <figcaption className="sr-only">{s.summary}</figcaption>
      </figure>
    </Panel>
  );
}
