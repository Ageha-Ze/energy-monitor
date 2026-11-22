import type { ReactNode } from 'react';
import type { Tone, WireState } from '@/lib/diagram';
import { useFlash } from '@/hooks/useFlash';

// SVG building blocks shared by the wide and the portrait single-line diagram.

export const FILL: Record<Tone, string> = {
  ok: 'fill-ok',
  warn: 'fill-warn',
  crit: 'fill-crit',
  idle: 'fill-muted',
};

export const WIRE_COLOR: Record<WireState, string> = {
  flow: 'var(--wire-flow)',
  live: 'var(--wire-live)',
  dead: 'var(--wire-dead)',
};

export function Wire({ d, state, reverse = false, animate }: { d: string; state: WireState; reverse?: boolean; animate: boolean }) {
  const color = WIRE_COLOR[state];
  if (state !== 'flow') {
    return <path d={d} fill="none" style={{ stroke: color }} strokeWidth={3} strokeLinejoin="round" />;
  }
  return (
    <g fill="none" strokeLinejoin="round">
      <path d={d} style={{ stroke: color }} strokeWidth={5} opacity={0.22} />
      <path d={d} style={{ stroke: color }} strokeWidth={3.5} className={`wire-flow ${reverse ? 'wire-rev' : ''} ${animate ? '' : 'wire-paused'}`} />
    </g>
  );
}

export function Reading({
  x,
  y,
  name,
  value,
  unit,
  tone,
  w = 130,
  loading = false,
}: {
  x: number;
  y: number;
  name: string;
  value: string;
  unit?: string;
  tone: Tone;
  w?: number;
  /** No telemetry yet: draw a skeleton bar instead of the placeholder. */
  loading?: boolean;
}) {
  const flash = useFlash(loading ? null : value);
  return (
    <g>
      <text x={x} y={y} className="fill-muted text-[14px]">
        {name}
      </text>
      {loading ? (
        <rect x={x + w - 54} y={y - 13} width={54} height={14} className="skel-svg" aria-hidden="true" />
      ) : (
        <text key={flash} x={x + w} y={y} textAnchor="end" className={`num text-[17px] font-bold ${FILL[tone]} ${flash > 0 ? 'flash-svg' : ''}`}>
          {value}
        </text>
      )}
      {unit ? (
        <text x={x + w + 5} y={y} className="text-[13px] font-semibold" style={{ fill: 'var(--accent)' }}>
          {unit}
        </text>
      ) : null}
    </g>
  );
}

export function Title({ x, y, children, anchor = 'middle' }: { x: number; y: number; children: ReactNode; anchor?: 'start' | 'middle' | 'end' }) {
  return (
    <text x={x} y={y} textAnchor={anchor} className="fill-ink text-[13px] font-bold uppercase tracking-wide">
      {children}
    </text>
  );
}

/** Short status word under or beside a piece of equipment. */
export function StateText({
  x,
  y,
  tone,
  children,
  anchor = 'middle',
  size = 14,
}: {
  x: number;
  y: number;
  tone: Tone;
  children: ReactNode;
  anchor?: 'start' | 'middle' | 'end';
  size?: 14 | 15;
}) {
  return (
    <text x={x} y={y} textAnchor={anchor} className={`${size === 15 ? 'text-[15px]' : 'text-[14px]'} font-bold ${FILL[tone]}`}>
      {children}
    </text>
  );
}

/** Equipment picture rendered in Blender (assets/blender/build_icons.py); greyed out when not energized. */
export function Equip({ name, x, y, size, on, active = false }: { name: string; x: number; y: number; size: number; on: boolean; active?: boolean }) {
  const cls = !on ? 'equip equip-off' : active ? 'equip equip-active' : 'equip';
  return <image href={`/icons/${name}.webp`} x={x} y={y} width={size} height={size} className={cls} aria-hidden="true" />;
}

/**
 * Relay contact drawn as a knife switch; the blade pivots on the contact at (x, y) and the other contact
 * sits 60 units along the drawing direction. `rotate` turns the whole switch for vertical layouts.
 */
export function RelaySwitch({ x, y, closed, energized, rotate = 0 }: { x: number; y: number; closed: boolean; energized: boolean; rotate?: 0 | 90 | -90 }) {
  const color = closed && energized ? 'var(--wire-flow)' : 'var(--muted)';
  return (
    <g transform={rotate === 0 ? undefined : `rotate(${rotate} ${x} ${y})`}>
      <circle cx={x} cy={y} r={4} style={{ fill: color }} />
      <circle cx={x + 60} cy={y} r={4} className="fill-panel" style={{ stroke: color }} strokeWidth={2} />
      <line
        x1={x}
        y1={y}
        x2={x + 58}
        y2={y}
        style={{ stroke: color, transform: `rotate(${closed ? 0 : -24}deg)` }}
        strokeWidth={3.5}
        strokeLinecap="round"
        className="switch-blade"
      />
    </g>
  );
}

export function Battery({ x, y, soc, tone, on, active }: { x: number; y: number; soc: number | null; tone: Tone; on: boolean; active: boolean }) {
  const pct = Math.max(0, Math.min(100, soc ?? 0));
  const fill = tone === 'crit' ? 'fill-crit' : tone === 'warn' ? 'fill-warn' : tone === 'ok' ? 'fill-ok' : 'fill-idle';
  return (
    <g>
      <Equip name="baterai" x={x - 2} y={y - 10} size={84} on={on} active={active} />
      <rect x={x} y={y + 78} width={80} height={10} className="fill-panel-2" style={{ stroke: 'var(--line)' }} strokeWidth={1} />
      <rect x={x + 1} y={y + 79} width={(78 * pct) / 100} height={8} className={fill} />
      {/* DoD floor at 50 %. */}
      <line x1={x + 40} y1={y + 75} x2={x + 40} y2={y + 91} className="stroke-crit" strokeWidth={1.5} />
    </g>
  );
}

/** Two load level chips (12 W and 24 W) starting at (x, y). */
export function LoadLevels({ x, y, level, on }: { x: number; y: number; level: number | null; on: boolean }) {
  return (
    <>
      {([1, 2] as const).map((lv, i) => {
        const lit = on && level !== null && level >= lv;
        return (
          <g key={lv}>
            <rect x={x + i * 52} y={y} width={48} height={20} className={lit ? 'fill-ok' : 'fill-panel-2'} style={{ stroke: 'var(--line)' }} strokeWidth={1} />
            <text x={x + 24 + i * 52} y={y + 14} textAnchor="middle" className={`num text-[12px] font-bold ${lit ? 'fill-panel' : 'fill-muted'}`}>
              {lv === 1 ? '12 W' : '24 W'}
            </text>
          </g>
        );
      })}
    </>
  );
}
