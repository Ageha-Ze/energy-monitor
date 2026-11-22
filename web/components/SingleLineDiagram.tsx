import type { Telemetry } from '@/lib/contract';
import { batteryTone, diagramState, diagramSummary, type Tone, type WireKey, type WireState } from '@/lib/diagram';
import { formatNumber, formatRuntime, formatSigned } from '@/lib/format';
import { useFlash } from '@/hooks/useFlash';

// Single-line diagram of the prototype. Geometry in viewBox units; see docs/assumptions.md for topology.

const FILL: Record<Tone, string> = {
  ok: 'fill-ok',
  warn: 'fill-warn',
  crit: 'fill-crit',
  idle: 'fill-muted',
};

const WIRE_COLOR: Record<WireState, string> = {
  flow: 'var(--wire-flow)',
  live: 'var(--wire-live)',
  dead: 'var(--wire-dead)',
};

const PATHS: Record<WireKey, string> = {
  plnMain: 'M96 76 H140 V100 H170',
  plnAdaptor: 'M170 100 H220',
  adaptorIna: 'M300 100 H370',
  inaCh1: 'M430 100 H500',
  ch1Bus: 'M560 100 H650',
  plnCharger: 'M170 100 V340 H220',
  chargerJunction: 'M300 340 H400',
  junctionCh2: 'M400 340 H500',
  ch2Bus: 'M560 340 H650',
  junctionIna: 'M400 340 V400',
  inaBattery: 'M400 436 V464',
  busLoad: 'M654 220 H750',
};

function Wire({ d, state, reverse = false, animate }: { d: string; state: WireState; reverse?: boolean; animate: boolean }) {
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

function Reading({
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

function Title({ x, y, children, anchor = 'middle' }: { x: number; y: number; children: React.ReactNode; anchor?: 'start' | 'middle' | 'end' }) {
  return (
    <text x={x} y={y} textAnchor={anchor} className="fill-ink text-[13px] font-bold uppercase tracking-wide">
      {children}
    </text>
  );
}

/** Equipment picture rendered in Blender (assets/blender/build_icons.py); greyed out when not energized. */
function Equip({ name, x, y, size, on, active = false }: { name: string; x: number; y: number; size: number; on: boolean; active?: boolean }) {
  const cls = !on ? 'equip equip-off' : active ? 'equip equip-active' : 'equip';
  return <image href={`/icons/${name}.png`} x={x} y={y} width={size} height={size} className={cls} aria-hidden="true" />;
}

function Sensor({ x, y, address, on, addressRight = false }: { x: number; y: number; address: string; on: boolean; addressRight?: boolean }) {
  return (
    <g>
      <Equip name="ina219" x={x - 32} y={y - 32} size={64} on={on} />
      <text
        x={addressRight ? x + 40 : x}
        y={addressRight ? y + 20 : y + 44}
        textAnchor={addressRight ? 'start' : 'middle'}
        className="num fill-muted text-[11px]"
      >
        {address}
      </text>
    </g>
  );
}

/** Relay contact drawn as a knife switch; the blade pivots on the left contact. */
function RelaySwitch({ x, y, closed, energized }: { x: number; y: number; closed: boolean; energized: boolean }) {
  const color = closed && energized ? 'var(--wire-flow)' : 'var(--muted)';
  return (
    <g>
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

function Battery({ x, y, soc, tone, on, active }: { x: number; y: number; soc: number | null; tone: Tone; on: boolean; active: boolean }) {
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

export function SingleLineDiagram({ t, stale }: { t: Telemetry | null; stale: boolean }) {
  const s = diagramState(t, stale);
  const has = t !== null;
  const summary = diagramSummary(t);
  const utilTone: Tone = !has ? 'idle' : s.utilityUp ? 'ok' : 'crit';
  const battTone = batteryTone(t);
  const loadTone: Tone = !has ? 'idle' : s.loadOn ? 'ok' : 'idle';
  const w = s.wires;
  const loading = !has;
  // Glow marks the source that is feeding the load bus right now.
  const utilityFeeds = has && s.ch1Closed && s.utilityUp;
  const batteryFeeds = has && s.ch2Closed;

  const switchState = (closed: boolean): { text: string; tone: Tone } =>
    !has ? { text: '-', tone: 'idle' } : closed ? { text: 'Tertutup', tone: 'ok' } : { text: 'Terbuka', tone: 'idle' };
  const ch1 = switchState(s.ch1Closed);
  const ch2 = switchState(s.ch2Closed);
  const battState = !has ? '-' : s.battery === 'charging' ? 'Mengisi' : s.battery === 'discharging' ? 'Mengosongkan' : 'Diam';

  return (
    <figure className="w-full overflow-x-auto">
      <svg viewBox="20 30 960 560" className="h-auto w-full min-w-[680px]" role="img" aria-label={summary}>
        <title>{summary}</title>

        {(Object.keys(PATHS) as WireKey[]).map((k) => (
          <Wire
            key={k}
            d={PATHS[k]}
            state={w[k]}
            animate={s.animate}
            reverse={(k === 'junctionIna' || k === 'inaBattery') && s.batteryReverse}
          />
        ))}

        {/* PLN source */}
        <Equip name="pln" x={20} y={40} size={96} on={s.utilityUp} active={utilityFeeds} />
        <Title x={68} y={156}>PLN</Title>
        <text x={68} y={176} textAnchor="middle" className={`text-[15px] font-bold ${FILL[utilTone]}`}>
          {!has ? '-' : s.utilityUp ? 'Tersedia' : 'Padam'}
        </text>
        <circle cx={170} cy={100} r={4} style={{ fill: WIRE_COLOR[w.plnMain] }} />

        {/* Adaptor and INA219 utility */}
        <Title x={260} y={52}>Adaptor 12 V 3 A</Title>
        <Equip name="adaptor" x={216} y={58} size={88} on={s.utilityUp} active={utilityFeeds} />
        <Title x={400} y={60}>INA219 utility</Title>
        <Sensor x={400} y={100} address="0x40" on={has && s.utilityUp} />
        <Reading loading={loading} x={318} y={162} name="Tegangan" value={formatNumber(t?.utility.v, 2)} unit="V" tone={utilTone} />
        <Reading loading={loading} x={318} y={182} name="Arus" value={formatNumber(t?.utility.i, 2)} unit="A" tone={utilTone} />
        <Reading loading={loading} x={318} y={202} name="Daya" value={formatNumber(t?.utility.p, 1)} unit="W" tone={utilTone} />

        {/* Relay CH1 */}
        <Title x={530} y={62}>Relay CH1</Title>
        <RelaySwitch x={500} y={100} closed={s.ch1Closed} energized={s.utilityUp} />
        <text x={530} y={126} textAnchor="middle" className={`text-[14px] font-bold ${FILL[ch1.tone]}`}>
          {ch1.text}
        </text>

        <Equip name="relay" x={502} y={134} size={56} on={s.utilityUp} />

        {/* DC load bus */}
        <text x={650} y={56} textAnchor="middle" className="fill-ink text-[13px] font-bold uppercase tracking-wide">
          Bus beban
        </text>
        <text x={650} y={390} textAnchor="middle" className="fill-muted text-[13px]">
          DC 12 V
        </text>
        <rect x={645} y={68} width={10} height={304} style={{ fill: WIRE_COLOR[w.busLoad === 'dead' ? 'dead' : w.busLoad === 'flow' ? 'flow' : 'live'] }} />

        {/* Load */}
        <Title x={790} y={170}>Beban DC</Title>
        <Equip name={w.busLoad === 'flow' ? 'beban-on' : 'beban-off'} x={746} y={176} size={88} on={s.loadOn || w.busLoad !== 'dead'} />
        <Reading loading={loading} x={846} y={204} name="Daya" value={formatNumber(t?.load_p, 1)} unit="W" tone={loadTone} w={90} />
        <text x={846} y={228} className="fill-muted text-[14px]">
          Tingkat
        </text>
        {([1, 2] as const).map((lv, i) => {
          const on = has && s.loadOn && t.load_level >= lv;
          return (
            <g key={lv}>
              <rect x={846 + i * 52} y={234} width={48} height={20} className={on ? 'fill-ok' : 'fill-panel-2'} style={{ stroke: 'var(--line)' }} strokeWidth={1} />
              <text x={870 + i * 52} y={248} textAnchor="middle" className={`num text-[12px] font-bold ${on ? 'fill-panel' : 'fill-muted'}`}>
                {lv === 1 ? '12 W' : '24 W'}
              </text>
            </g>
          );
        })}

        {/* Charger */}
        <Equip name="charger" x={216} y={296} size={88} on={s.utilityUp} />
        <Title x={260} y={398}>Charger float</Title>
        <text x={260} y={420} textAnchor="middle" className={`text-[14px] font-bold ${FILL[!has ? 'idle' : s.charging ? 'ok' : 'idle']}`}>
          {!has ? '-' : s.charging ? 'Aktif' : s.utilityUp ? 'Siaga' : 'Mati'}
        </text>
        <circle cx={400} cy={340} r={5} style={{ fill: WIRE_COLOR[w.junctionCh2] }} />

        {/* Relay CH2 */}
        <Equip name="relay" x={502} y={238} size={56} on={has} />
        <Title x={530} y={308}>Relay CH2</Title>
        <RelaySwitch x={500} y={340} closed={s.ch2Closed} energized={has} />
        <text x={530} y={366} textAnchor="middle" className={`text-[14px] font-bold ${FILL[ch2.tone]}`}>
          {ch2.text}
        </text>

        {/* INA219 battery and battery */}
        <Sensor x={400} y={418} address="0x41" on={has} addressRight />
        <Title x={440} y={422} anchor="start">
          INA219 baterai
        </Title>
        <Battery x={360} y={470} soc={t?.soc_pct ?? null} tone={battTone} on={has} active={batteryFeeds} />
        <Title x={400} y={578}>VRLA 12 V 7 Ah</Title>
        <text x={480} y={454} className={`text-[14px] font-bold ${FILL[!has ? 'idle' : s.battery === 'discharging' ? 'warn' : 'ok']}`}>
          {battState}
        </text>
        <Reading loading={loading} x={480} y={476} name="Tegangan" value={formatNumber(t?.battery.v, 2)} unit="V" tone={battTone} />
        <Reading loading={loading} x={480} y={496} name="Arus" value={formatSigned(t?.battery.i, 2)} unit="A" tone={battTone} />
        <Reading loading={loading} x={480} y={516} name="Daya" value={formatSigned(t?.battery.p, 1)} unit="W" tone={battTone} />
        <Reading loading={loading} x={480} y={536} name="SOC" value={formatNumber(t?.soc_pct, 1)} unit="%" tone={battTone} />
        <Reading loading={loading} x={480} y={556} name="Energi" value={formatNumber(t?.energy_wh_remaining, 1)} unit="Wh" tone={battTone} />
        <Reading loading={loading} x={480} y={576} name="Runtime" value={has ? formatRuntime(t.runtime_min_est) : '-'} tone={has && t.runtime_min_est !== null ? battTone : 'idle'} w={170} />
      </svg>
      <figcaption className="sr-only">{summary}</figcaption>
    </figure>
  );
}

export function DiagramLegend({ stale }: { stale: boolean }) {
  const item = 'flex items-center gap-2';
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
      <li className={item}>
        <svg width="28" height="8" aria-hidden="true">
          <line x1="0" y1="4" x2="28" y2="4" style={{ stroke: 'var(--wire-flow)' }} strokeWidth="3" strokeDasharray="6 4" />
        </svg>
        Arus mengalir, garis bergerak searah arus
      </li>
      <li className={item}>
        <svg width="28" height="8" aria-hidden="true">
          <line x1="0" y1="4" x2="28" y2="4" style={{ stroke: 'var(--wire-live)' }} strokeWidth="3" />
        </svg>
        Bertegangan tanpa arus
      </li>
      <li className={item}>
        <svg width="28" height="8" aria-hidden="true">
          <line x1="0" y1="4" x2="28" y2="4" style={{ stroke: 'var(--wire-dead)' }} strokeWidth="3" />
        </svg>
        Tidak bertegangan
      </li>
      <li className={item}>Arus baterai positif berarti mengisi, negatif berarti mengosongkan</li>
      {stale ? <li className="font-semibold text-warn">Animasi berhenti karena data basi</li> : null}
    </ul>
  );
}
