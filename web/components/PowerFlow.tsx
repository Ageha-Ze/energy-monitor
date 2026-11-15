import type { Telemetry } from '@/lib/contract';
import { formatNumber, formatSigned } from '@/lib/format';
import { batteryFlow } from '@/lib/live';

const BLADE_DEG = 26.57; // atan(24 / 48): pivot to CH1 or CH2 contact

type Tone = 'util' | 'batt' | 'ok' | 'idle';

const STROKE: Record<Tone, string> = {
  util: 'stroke-util',
  batt: 'stroke-batt',
  ok: 'stroke-ok',
  idle: 'stroke-idle',
};

function Wire({ d, active, tone }: { d: string; active: boolean; tone: Tone }) {
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} className={active ? STROKE[tone] : 'stroke-idle'} strokeWidth={active ? 5 : 3} opacity={active ? 0.28 : 0.6} />
      {active ? <path d={d} className={`${STROKE[tone]} flow-active`} strokeWidth={5} /> : null}
    </g>
  );
}

function Node({
  x,
  y,
  w = 120,
  h = 64,
  title,
  value,
  tone,
  active,
}: {
  x: number;
  y: number;
  w?: number;
  h?: number;
  title: string;
  value: string;
  tone: Tone;
  active: boolean;
}) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={8}
        className={`fill-panel-2 ${active ? STROKE[tone] : 'stroke-line'}`}
        strokeWidth={active ? 2.5 : 1.5}
      />
      <text x={x + w / 2} y={y + 24} textAnchor="middle" className="fill-muted text-[13px] font-semibold uppercase tracking-wider">
        {title}
      </text>
      <text x={x + w / 2} y={y + 50} textAnchor="middle" className="num fill-ink text-[19px] font-semibold">
        {value}
      </text>
    </g>
  );
}

export function PowerFlow({ t, stale }: { t: Telemetry | null; stale: boolean }) {
  const has = t !== null;
  const utilityUp = has && !t.alarms.utility_down;
  const onUtility = has && t.active_source === 'utility';
  const onBattery = has && t.active_source === 'battery';
  const flow = has ? batteryFlow(t.battery.i) : 'idle';
  const charging = utilityUp && flow === 'charging';
  const discharging = flow === 'discharging';
  const loadOn = has && t.load_p >= 0.5;
  const bladeDeg = onBattery ? -BLADE_DEG : BLADE_DEG;

  const summary = !has
    ? 'Diagram aliran daya, belum ada data.'
    : `Beban ${formatNumber(t.load_p, 1)} W disuplai ${onBattery ? 'baterai' : 'PLN melalui adaptor'}. ` +
      `Baterai ${flow === 'charging' ? 'mengisi' : flow === 'discharging' ? 'mengosongkan' : 'diam'} ${formatSigned(t.battery.i, 2)} A.`;

  const battStatus =
    flow === 'charging' ? `Mengisi ${formatSigned(t?.battery.i, 2)} A` : flow === 'discharging' ? `Mengosongkan ${formatNumber(Math.abs(t?.battery.i ?? 0), 2)} A` : 'Diam';

  return (
    <figure className={`w-full ${stale ? 'opacity-60' : ''}`}>
      <svg viewBox="0 0 720 320" className="h-auto w-full" role="img" aria-label={summary}>
        <title>{summary}</title>

        {/* PLN feeds the adaptor and, separately, the float charger. */}
        <Wire d="M120 150 H144 V68 H168" active={utilityUp} tone="util" />
        <Wire d="M120 170 H144 V252 H168" active={charging} tone="ok" />
        <Wire d="M288 68 H470 V136 H500" active={onUtility && utilityUp} tone="util" />
        <Wire d="M288 252 H336" active={charging} tone="ok" />
        {/* Battery wire direction: towards the ATS when discharging. */}
        <Wire d="M456 252 H470 V184 H500" active={onBattery && discharging} tone="batt" />
        <Wire d="M590 160 H616" active={loadOn} tone={onBattery ? 'batt' : 'util'} />

        <Node x={16} y={128} w={104} title="PLN" value={!has ? '-' : utilityUp ? 'Tersedia' : 'Padam'} tone="util" active={utilityUp} />
        <Node x={168} y={36} title="Adaptor" value={has ? `${formatNumber(t.utility.v, 2)} V` : '-'} tone="util" active={onUtility} />
        <Node x={168} y={220} title="Charger" value={!has ? '-' : charging ? 'Aktif' : 'Mati'} tone="ok" active={charging} />
        <Node x={336} y={220} title="Baterai" value={has ? `${formatNumber(t.battery.v, 2)} V` : '-'} tone="batt" active={onBattery} />
        <Node x={616} y={128} w={96} title="Beban" value={has ? `${formatNumber(t.load_p, 1)} W` : '-'} tone={onBattery ? 'batt' : 'util'} active={loadOn} />

        {/* ATS relay with a switch blade that rotates to the active input. */}
        <g>
          <rect x={500} y={104} width={90} height={112} rx={8} className="fill-panel-2 stroke-line" strokeWidth={1.5} />
          <text x={545} y={124} textAnchor="middle" className="fill-muted text-[13px] font-semibold uppercase tracking-wider">
            ATS
          </text>
          <line x1={500} y1={136} x2={520} y2={136} className={onUtility ? 'stroke-util' : 'stroke-idle'} strokeWidth={3} />
          <line x1={500} y1={184} x2={520} y2={184} className={onBattery ? 'stroke-batt' : 'stroke-idle'} strokeWidth={3} />
          <circle cx={522} cy={136} r={4} className={onUtility ? 'fill-util' : 'fill-idle'} />
          <circle cx={522} cy={184} r={4} className={onBattery ? 'fill-batt' : 'fill-idle'} />
          <text x={530} y={140} className="fill-muted text-[11px] font-semibold">CH1</text>
          <text x={530} y={198} className="fill-muted text-[11px] font-semibold">CH2</text>
          <g
            style={{
              transform: `rotate(${has ? bladeDeg : 0}deg)`,
              transformOrigin: '570px 160px',
              transition: 'transform 450ms cubic-bezier(.5,0,.2,1)',
            }}
          >
            <line x1={570} y1={160} x2={516.3} y2={160} className={has ? (onBattery ? 'stroke-batt' : 'stroke-util') : 'stroke-idle'} strokeWidth={4} strokeLinecap="round" />
          </g>
          <circle cx={570} cy={160} r={5} className="fill-ink" />
          <line x1={570} y1={160} x2={590} y2={160} className="stroke-ink" strokeWidth={3} />
        </g>

        {/* Readings along the wires. */}
        {has ? (
          <>
            <text x={380} y={58} textAnchor="middle" className={`num text-[15px] font-semibold ${onUtility ? 'fill-util' : 'fill-muted'}`}>
              {formatNumber(t.utility.p, 1)} W
            </text>
            <text x={396} y={306} textAnchor="middle" className={`num text-[15px] font-semibold ${flow === 'charging' ? 'fill-ok' : flow === 'discharging' ? 'fill-batt' : 'fill-muted'}`}>
              {battStatus}
            </text>
            <text x={396} y={208} textAnchor="middle" className="fill-muted text-[13px]">
              SOC {formatNumber(t.soc_pct, 1)} %
            </text>
          </>
        ) : null}
      </svg>
      <figcaption className="sr-only">{summary}</figcaption>
    </figure>
  );
}
