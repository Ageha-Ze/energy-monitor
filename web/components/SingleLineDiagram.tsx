import type { Telemetry } from '@/lib/contract';
import { diagramView, wireReversed, type DiagramView, type WireKey } from '@/lib/diagram';
import { formatNumber, formatRuntime, formatSigned } from '@/lib/format';
import { Battery, Equip, LoadLevels, Reading, RelaySwitch, StateText, Title, WIRE_COLOR, Wire } from './diagram-parts';
import { PortraitDiagram } from './PortraitDiagram';

// Single-line diagram of the prototype. Geometry in viewBox units; see docs/assumptions.md for topology.
// Wide screens get the landscape drawing below, narrow screens (under 640 px) the portrait one.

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

function WideDiagram({ v, t, fit }: { v: DiagramView; t: Telemetry | null; fit: boolean }) {
  const s = v.state;
  const w = s.wires;
  const loading = !v.has;

  return (
    <svg
      viewBox="20 30 960 560"
      className={`h-auto w-full min-w-[600px] ${fit ? 'lg:h-full lg:max-h-full' : ''}`}
      role="img"
      aria-label={v.summary}
    >
      <title>{v.summary}</title>

      {(Object.keys(PATHS) as WireKey[]).map((k) => (
        <Wire key={k} d={PATHS[k]} state={w[k]} animate={s.animate} reverse={wireReversed(k, s)} />
      ))}

      {/* PLN source */}
      <Equip name="pln" x={20} y={40} size={96} on={s.utilityUp} active={v.utilityFeeds} />
      <Title x={68} y={156}>PLN</Title>
      <StateText x={68} y={176} tone={v.pln.tone} size={15}>
        {v.pln.text}
      </StateText>
      <circle cx={170} cy={100} r={4} style={{ fill: WIRE_COLOR[w.plnMain] }} />

      {/* Adaptor and INA219 utility */}
      <Title x={260} y={52}>Adaptor 12 V 3 A</Title>
      <Equip name="adaptor" x={216} y={58} size={88} on={s.utilityUp} active={v.utilityFeeds} />
      <Title x={400} y={60}>INA219 utility</Title>
      <Sensor x={400} y={100} address="0x40" on={v.has && s.utilityUp} />
      <Reading loading={loading} x={318} y={162} name="Tegangan" value={formatNumber(t?.utility.v, 2)} unit="V" tone={v.utilTone} />
      <Reading loading={loading} x={318} y={182} name="Arus" value={formatNumber(t?.utility.i, 2)} unit="A" tone={v.utilTone} />
      <Reading loading={loading} x={318} y={202} name="Daya" value={formatNumber(t?.utility.p, 1)} unit="W" tone={v.utilTone} />

      {/* Relay CH1 */}
      <Title x={530} y={62}>Relay CH1</Title>
      <RelaySwitch x={500} y={100} closed={s.ch1Closed} energized={s.utilityUp} />
      <StateText x={530} y={126} tone={v.ch1.tone}>
        {v.ch1.text}
      </StateText>

      <Equip name="relay" x={502} y={134} size={56} on={s.utilityUp} />

      {/* DC load bus */}
      <Title x={650} y={56}>Bus beban</Title>
      <text x={650} y={390} textAnchor="middle" className="fill-muted text-[13px]">
        DC 12 V
      </text>
      <rect x={645} y={68} width={10} height={304} style={{ fill: WIRE_COLOR[w.busLoad] }} />

      {/* Load */}
      <Title x={790} y={170}>Beban DC</Title>
      <Equip name={v.loadIcon} x={746} y={176} size={88} on={v.loadPictureOn} />
      <Reading loading={loading} x={846} y={204} name="Daya" value={formatNumber(t?.load_p, 1)} unit="W" tone={v.loadTone} w={90} />
      <text x={846} y={228} className="fill-muted text-[14px]">
        Tingkat
      </text>
      <LoadLevels x={846} y={234} level={t?.load_level ?? null} on={v.has && s.loadOn} />

      {/* Charger */}
      <Equip name="charger" x={216} y={296} size={88} on={s.utilityUp} />
      <Title x={260} y={398}>Charger float</Title>
      <StateText x={260} y={420} tone={v.charger.tone}>
        {v.charger.text}
      </StateText>
      <circle cx={400} cy={340} r={5} style={{ fill: WIRE_COLOR[w.junctionCh2] }} />

      {/* Relay CH2 */}
      <Equip name="relay" x={502} y={238} size={56} on={v.has} />
      <Title x={530} y={308}>Relay CH2</Title>
      <RelaySwitch x={500} y={340} closed={s.ch2Closed} energized={v.has} />
      <StateText x={530} y={366} tone={v.ch2.tone}>
        {v.ch2.text}
      </StateText>

      {/* INA219 battery and battery */}
      <Sensor x={400} y={418} address="0x41" on={v.has} addressRight />
      <Title x={440} y={422} anchor="start">
        INA219 baterai
      </Title>
      <Battery x={360} y={470} soc={t?.soc_pct ?? null} tone={v.battTone} on={v.has} active={v.batteryFeeds} />
      <Title x={400} y={578}>VRLA 12 V 7 Ah</Title>
      <StateText x={480} y={454} tone={v.battery.tone} anchor="start">
        {v.battery.text}
      </StateText>
      <Reading loading={loading} x={480} y={476} name="Tegangan" value={formatNumber(t?.battery.v, 2)} unit="V" tone={v.battTone} />
      <Reading loading={loading} x={480} y={496} name="Arus" value={formatSigned(t?.battery.i, 2)} unit="A" tone={v.battTone} />
      <Reading loading={loading} x={480} y={516} name="Daya" value={formatSigned(t?.battery.p, 1)} unit="W" tone={v.battTone} />
      <Reading loading={loading} x={480} y={536} name="SOC" value={formatNumber(t?.soc_pct, 1)} unit="%" tone={v.battTone} />
      <Reading loading={loading} x={480} y={556} name="Energi" value={formatNumber(t?.energy_wh_remaining, 1)} unit="Wh" tone={v.battTone} />
      <Reading loading={loading} x={480} y={576} name="Runtime" value={t ? formatRuntime(t.runtime_min_est) : '-'} tone={v.runtimeTone} w={170} />
    </svg>
  );
}

/**
 * `fit` (kiosk mode): on large screens the drawing scales to the height of its container instead of its width,
 * so the whole diagram stays visible on a TV without scrolling.
 */
export function SingleLineDiagram({ t, stale, fit = false }: { t: Telemetry | null; stale: boolean; fit?: boolean }) {
  const v = diagramView(t, stale);
  return (
    <figure className={`w-full ${fit ? 'flex min-h-0 flex-1 flex-col' : ''}`}>
      <div className={`hidden overflow-x-auto sm:block ${fit ? 'lg:flex lg:min-h-0 lg:flex-1 lg:justify-center lg:overflow-hidden' : ''}`}>
        <WideDiagram v={v} t={t} fit={fit} />
      </div>
      <div className="sm:hidden">
        <PortraitDiagram v={v} t={t} />
      </div>
      <figcaption className="sr-only">{v.summary}</figcaption>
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
