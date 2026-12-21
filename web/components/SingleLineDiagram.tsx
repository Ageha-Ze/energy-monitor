'use client';
// Single-line diagram of the datacenter panel (style of the earlier single-line view, new topology).
// Topology is an interpretation of the system picture: PLN, UPS, PZEM, then branch A (PS 24 VDC, Smart Edge Module
// with RS485 lines from the three MD02) and branch B (fan MCB feeding fans 1..3 directly).
// Wide drawing from 640 px, tall portrait drawing below that. Icons are /icons/*.webp; missing files just leave a gap.
import type { ReactNode } from 'react';
import type { Reading } from '@/lib/contract';
import { formatNumber } from '@/lib/format';
import { singleLineState, type Energy, type RoomLine, type SingleLineState, type WireKey } from '@/lib/single-line';
import type { Tone } from '@/lib/tone';
import { Panel } from './ui';

const FILL: Record<Tone, string> = { ok: 'fill-ok', warn: 'fill-warn', crit: 'fill-crit', idle: 'fill-muted' };
const ENERGY_COLOR: Record<Energy, string> = { on: 'var(--energy)', off: 'var(--idle)', unknown: 'var(--idle)' };

function Wire({ d, e, data = false }: { d: string; e: Energy; data?: boolean }) {
  if (data) {
    return <path d={d} fill="none" style={{ stroke: e === 'on' ? 'var(--wire-data)' : 'var(--idle)' }} strokeWidth={2.5} strokeDasharray="3 5" opacity={e === 'unknown' ? 0.5 : 1} />;
  }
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

/** Temperature and humidity of a room, centered at x. */
function RoomClimate({ room, x, y, anchor = 'middle' }: { room: RoomLine; x: number; y: number; anchor?: 'start' | 'middle' }) {
  return (
    <g>
      <text x={x} y={y} textAnchor={anchor} className={`num font-bold ${room.hot ? 'fill-warn' : 'fill-ink'}`} style={{ fontSize: 20 }}>
        {tempText(room.temp)} °C
      </text>
      <text x={anchor === 'start' ? x + 112 : x} y={anchor === 'start' ? y : y + 20} textAnchor={anchor} className="num fill-muted" style={{ fontSize: 15 }}>
        {tempText(room.hum)} % RH
      </text>
    </g>
  );
}

const COLS = [560, 720, 880];

function WideDiagram({ r, s }: { r: Reading | null; s: SingleLineState }) {
  const w = s.wires;
  const BUS = 340;
  const DATA_Y = 668;
  const paths: Partial<Record<WireKey, string>> = {
    plnUps: 'M100 80 H170',
    upsPzem: 'M250 80 H330',
    pzemPsu: 'M410 80 H560',
    psuGateway: 'M640 80 H740',
    pzemMcb: 'M470 80 V230',
    mcbBus: `M470 290 V${BUS} H${COLS[2]}`,
  };
  const colorOn = (e: Energy) => (e === 'on' ? 'var(--energy)' : 'var(--idle)');
  const dx = COLS.map((c) => c + 85);
  const dataPaths = [`M${dx[0]} 470 V${DATA_Y} H${dx[1]}`, `M${dx[1]} 470 V${DATA_Y} H${dx[2]}`, `M${dx[2]} 470 V${DATA_Y} H1010 V80 H822`];
  return (
    <svg viewBox="0 0 1040 700" className="h-auto w-full min-w-[640px] lg:absolute lg:inset-0 lg:h-full lg:min-w-0" preserveAspectRatio="xMidYMid meet" role="img" aria-label={s.summary}>
      <title>{s.summary}</title>

      {(Object.keys(paths) as WireKey[]).map((k) => (
        <Wire key={k} d={paths[k]!} e={w[k]} />
      ))}
      <circle cx={470} cy={80} r={5} style={{ fill: colorOn(w.pzemMcb) }} />

      <Equip name="pln" x={20} y={40} size={80} on={s.pln === 'on'} />
      <Txt x={60} y={146}>PLN</Txt>
      <State x={60} y={166} tone={s.plnTone}>{s.plnText}</State>
      <Equip name="ups" x={170} y={40} size={80} on={s.pln === 'on'} />
      <Txt x={210} y={146}>UPS</Txt>
      <Equip name="pzem" x={330} y={40} size={80} on={s.pln === 'on'} />
      <Txt x={370} y={146}>PZEM</Txt>
      <PzemReadings r={r} x={262} y={178} dim={s.dim} />

      <Equip name="psu24" x={560} y={40} size={80} on={s.psu === 'on'} />
      <Txt x={600} y={146}>PS 24 VDC</Txt>
      <Equip name="gateway" x={740} y={40} size={80} on={s.gateway === 'on'} />
      <Txt x={780} y={146}>Smart Edge Module</Txt>
      <State x={780} y={166} tone={s.gateway === 'on' ? 'ok' : 'idle'}>{s.gateway === 'on' ? 'Aktif' : s.gateway === 'off' ? 'Mati' : '-'}</State>

      <Switch x={470} y={230} closed={s.mcbClosed} color={mcbColor(s)} rotate={90} />
      <Equip name={s.mcbClosed || !s.known ? 'mcb-on' : 'mcb-off'} x={490} y={224} size={56} on={s.known} />
      <Txt x={558} y={246} anchor="start">MCB kipas</Txt>
      <State x={558} y={268} tone={s.mcbTone} anchor="start" size={15}>{s.mcbText}</State>

      {s.rooms.map((room, i) => (
        <Wire key={`d${room.n}`} d={dataPaths[i]} e={w[`data${room.n}` as 'data1']} data />
      ))}
      <text x={(dx[0] + dx[1]) / 2} y={DATA_Y - 8} textAnchor="middle" style={{ fontSize: 12, fill: 'var(--wire-data)' }}>
        RS485
      </text>

      {s.rooms.map((room, i) => {
        const cx = COLS[i];
        const m = dx[i];
        const key = `mcbFan${room.n}` as 'mcbFan1';
        return (
          <g key={room.n}>
            {room.hot ? <rect x={cx - 76} y={356} width={166} height={290} style={{ fill: 'var(--warn)' }} opacity={0.1} /> : null}
            <Wire d={`M${cx} ${BUS} V400`} e={w[key]} />

            <Fan cx={cx} y={400} size={80} room={room} />
            <Txt x={cx} y={502}>Kipas {room.n}</Txt>
            <State x={cx} y={524} tone={room.fanTone}>{room.fanText}</State>
            <RoomClimate room={room} x={cx} y={582} />
            {room.hot ? (
              <text x={cx} y={626} textAnchor="middle" className="fill-warn font-bold uppercase" style={{ fontSize: 13 }}>
                Panas
              </text>
            ) : null}

            <text x={m} y={406} textAnchor="middle" className="fill-muted" style={{ fontSize: 12 }}>
              MD02 rack {room.n}
            </text>
            <Equip name="md02" x={m - 26} y={412} size={52} on={s.known} />
          </g>
        );
      })}
    </svg>
  );
}

function PortraitDiagram({ r, s }: { r: Reading | null; s: SingleLineState }) {
  const w = s.wires;
  const X = 60;
  const LX = 116;
  const RAIL = 24;
  const MX = 300;
  const TOPS = [660, 810, 960];
  const BLOCK_H = 144;
  const colorOn = (e: Energy) => (e === 'on' ? 'var(--energy)' : 'var(--idle)');
  const dataPath = (i: number) => (i === 0 ? `M398 ${TOPS[0] + 124} H432 V612 H${X} V598` : `M398 ${TOPS[i] + 80} H432 V${TOPS[i - 1] + 80}`);
  return (
    <svg viewBox="0 0 450 1130" className="mx-auto h-auto w-full max-w-[450px]" role="img" aria-label={s.summary}>
      <title>{s.summary}</title>

      <Wire d={`M${X} 80 V112`} e={w.plnUps} />
      <Wire d={`M${X} 184 V216`} e={w.upsPzem} />
      <Wire d={`M${X} 288 V420`} e={w.pzemPsu} />
      <Wire d={`M${X} 380 H${MX} V420`} e={w.pzemMcb} />
      <Wire d={`M${X} 492 V524`} e={w.psuGateway} />
      <Wire d={`M${MX} 480 V640 H${RAIL} V${TOPS[2] + 34}`} e={w.mcbBus} />
      <circle cx={X} cy={380} r={5} style={{ fill: colorOn(w.pzemMcb) }} />

      <Equip name="pln" x={24} y={8} size={72} on={s.pln === 'on'} />
      <Txt x={LX} y={36} anchor="start">PLN</Txt>
      <State x={LX} y={58} tone={s.plnTone} anchor="start" size={15}>{s.plnText}</State>
      <Equip name="ups" x={24} y={112} size={72} on={s.pln === 'on'} />
      <Txt x={LX} y={152} anchor="start">UPS</Txt>
      <Equip name="pzem" x={24} y={216} size={72} on={s.pln === 'on'} />
      <Txt x={LX} y={238} anchor="start">PZEM</Txt>
      <PzemReadings r={r} x={LX} y={262} dim={s.dim} w={130} />

      <Equip name="psu24" x={24} y={420} size={72} on={s.psu === 'on'} />
      <Txt x={LX} y={460} anchor="start">PS 24 VDC</Txt>
      <Equip name="gateway" x={24} y={524} size={72} on={s.gateway === 'on'} />
      <Txt x={LX} y={554} anchor="start">Smart Edge Module</Txt>
      <State x={LX} y={576} tone={s.gateway === 'on' ? 'ok' : 'idle'} anchor="start">{s.gateway === 'on' ? 'Aktif' : s.gateway === 'off' ? 'Mati' : '-'}</State>

      <Switch x={MX} y={420} closed={s.mcbClosed} color={mcbColor(s)} rotate={90} />
      <Equip name={s.mcbClosed || !s.known ? 'mcb-on' : 'mcb-off'} x={MX + 16} y={414} size={44} on={s.known} />
      <Txt x={MX + 66} y={436} anchor="start">MCB kipas</Txt>
      <State x={MX + 66} y={458} tone={s.mcbTone} anchor="start" size={15}>{s.mcbText}</State>

      {s.rooms.map((room, i) => (
        <Wire key={`d${room.n}`} d={dataPath(i)} e={w[`data${room.n}` as 'data1']} data />
      ))}
      <text x={X + 10} y={606} style={{ fontSize: 12, fill: 'var(--wire-data)' }}>
        RS485
      </text>

      {s.rooms.map((room, i) => {
        const T = TOPS[i];
        const ry = T + 34;
        const key = `mcbFan${room.n}` as 'mcbFan1';
        return (
          <g key={room.n}>
            <rect x={8} y={T} width={434} height={BLOCK_H} style={{ stroke: 'var(--line)', fill: room.hot ? 'var(--warn)' : 'none', fillOpacity: 0.1 }} strokeWidth={1} />
            <text x={420} y={T + 18} textAnchor="end" className="fill-muted font-bold uppercase" style={{ fontSize: 12 }}>
              Rack {room.n}
            </text>
            {room.hot ? (
              <text x={420} y={T + 36} textAnchor="end" className="fill-warn font-bold uppercase" style={{ fontSize: 12 }}>
                Panas
              </text>
            ) : null}
            <Wire d={`M${RAIL} ${ry} H84 V${T + 56}`} e={w[key]} />
            <Fan cx={84} y={T + 56} size={64} room={room} />
            <Txt x={130} y={T + 84} anchor="start">Kipas {room.n}</Txt>
            <State x={130} y={T + 106} tone={room.fanTone} anchor="start">{room.fanText}</State>

            <Equip name="md02" x={350} y={T + 56} size={48} on={s.known} />
            <text x={374} y={T + 50} textAnchor="middle" className="fill-muted" style={{ fontSize: 11 }}>
              MD02 rack {room.n}
            </text>
            <RoomClimate room={room} x={374} y={T + 124} />
          </g>
        );
      })}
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
      <li className={item}>
        <svg width="28" height="8" aria-hidden="true">
          <line x1="0" y1="4" x2="28" y2="4" style={{ stroke: 'var(--wire-data)' }} strokeWidth="2.5" strokeDasharray="3 5" />
        </svg>
        Data RS485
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
