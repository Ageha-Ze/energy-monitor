import type { Telemetry } from '@/lib/contract';
import { wireReversed, type DiagramView, type WireKey } from '@/lib/diagram';
import { formatNumber, formatRuntime, formatSigned } from '@/lib/format';
import { Battery, Equip, LoadLevels, Reading, RelaySwitch, StateText, Title, WIRE_COLOR, Wire } from './diagram-parts';

// Portrait single-line diagram for phones: utility chain on top, load bus in the middle, battery chain below.
// Same wire keys and drawing direction (source to sink) as the wide diagram, so dashes move the same way.

/** Main spine of equipment and the left edge of the label column. */
const X = 150;
const LX = 210;

const PATHS: Record<WireKey, string> = {
  plnMain: `M${X} 90 V116`,
  plnAdaptor: `M${X} 116 V136`,
  adaptorIna: `M${X} 216 V240`,
  inaCh1: `M${X} 304 V344`,
  ch1Bus: `M${X} 404 V475`,
  plnCharger: `M${X} 116 H24 V720 H40`,
  chargerJunction: `M112 720 H${X}`,
  junctionCh2: `M${X} 720 V660`,
  ch2Bus: `M${X} 600 V475`,
  junctionIna: `M${X} 720 V810`,
  inaBattery: `M${X} 874 V896`,
  busLoad: 'M258 475 H300',
};

export function PortraitDiagram({ v, t }: { v: DiagramView; t: Telemetry | null }) {
  const s = v.state;
  const w = s.wires;
  const loading = !v.has;

  return (
    <svg viewBox="0 0 420 1030" className="mx-auto h-auto w-full max-w-[420px]" role="img" aria-label={v.summary}>
      <title>{v.summary}</title>

      {(Object.keys(PATHS) as WireKey[]).map((k) => (
        <Wire key={k} d={PATHS[k]} state={w[k]} animate={s.animate} reverse={wireReversed(k, s)} />
      ))}

      {/* PLN source */}
      <Equip name="pln" x={X - 40} y={10} size={80} on={s.utilityUp} active={v.utilityFeeds} />
      <Title x={LX} y={42} anchor="start">
        PLN
      </Title>
      <StateText x={LX} y={64} tone={v.pln.tone} anchor="start" size={15}>
        {v.pln.text}
      </StateText>
      <circle cx={X} cy={116} r={4} style={{ fill: WIRE_COLOR[w.plnMain] }} />

      {/* Adaptor */}
      <Equip name="adaptor" x={X - 40} y={136} size={80} on={s.utilityUp} active={v.utilityFeeds} />
      <Title x={LX} y={182} anchor="start">
        Adaptor 12 V 3 A
      </Title>

      {/* INA219 utility */}
      <Equip name="ina219" x={X - 32} y={240} size={64} on={v.has && s.utilityUp} />
      <text x={X - 40} y={276} textAnchor="end" className="num fill-muted text-[11px]">
        0x40
      </text>
      <Title x={LX} y={256} anchor="start">
        INA219 utility
      </Title>
      <Reading loading={loading} x={LX} y={278} name="Tegangan" value={formatNumber(t?.utility.v, 2)} unit="V" tone={v.utilTone} w={120} />
      <Reading loading={loading} x={LX} y={298} name="Arus" value={formatNumber(t?.utility.i, 2)} unit="A" tone={v.utilTone} w={120} />
      <Reading loading={loading} x={LX} y={318} name="Daya" value={formatNumber(t?.utility.p, 1)} unit="W" tone={v.utilTone} w={120} />

      {/* Relay CH1, pivot on the utility side, drawn downward */}
      <RelaySwitch x={X} y={344} closed={s.ch1Closed} energized={s.utilityUp} rotate={90} />
      <Title x={LX} y={366} anchor="start">
        Relay CH1
      </Title>
      <StateText x={LX} y={388} tone={v.ch1.tone} anchor="start">
        {v.ch1.text}
      </StateText>
      <Equip name="relay" x={340} y={340} size={52} on={s.utilityUp} />

      {/* DC load bus */}
      <Title x={258} y={460} anchor="end">
        Bus beban
      </Title>
      <rect x={60} y={470} width={200} height={10} style={{ fill: WIRE_COLOR[w.busLoad] }} />
      <text x={258} y={500} textAnchor="end" className="fill-muted text-[13px]">
        DC 12 V
      </text>

      {/* Load */}
      <Title x={344} y={424}>Beban DC</Title>
      <Equip name={v.loadIcon} x={300} y={431} size={88} on={v.loadPictureOn} />
      <Reading loading={loading} x={286} y={546} name="Daya" value={formatNumber(t?.load_p, 1)} unit="W" tone={v.loadTone} w={84} />
      <LoadLevels x={286} y={556} level={t?.load_level ?? null} on={v.has && s.loadOn} />

      {/* Relay CH2, pivot on the battery side, drawn upward */}
      <RelaySwitch x={X} y={660} closed={s.ch2Closed} energized={v.has} rotate={-90} />
      <Title x={LX} y={622} anchor="start">
        Relay CH2
      </Title>
      <StateText x={LX} y={644} tone={v.ch2.tone} anchor="start">
        {v.ch2.text}
      </StateText>
      <Equip name="relay" x={340} y={616} size={52} on={v.has} />

      {/* Charger and junction */}
      <Equip name="charger" x={40} y={684} size={72} on={s.utilityUp} />
      <circle cx={X} cy={720} r={5} style={{ fill: WIRE_COLOR[w.junctionCh2] }} />
      <Title x={24} y={778} anchor="start">
        Charger float
      </Title>
      <StateText x={24} y={798} tone={v.charger.tone} anchor="start">
        {v.charger.text}
      </StateText>

      {/* INA219 battery */}
      <Equip name="ina219" x={X - 32} y={810} size={64} on={v.has} />
      <text x={X - 40} y={846} textAnchor="end" className="num fill-muted text-[11px]">
        0x41
      </text>
      <Title x={LX} y={832} anchor="start">
        INA219 baterai
      </Title>

      {/* Battery */}
      <Battery x={X - 40} y={906} soc={t?.soc_pct ?? null} tone={v.battTone} on={v.has} active={v.batteryFeeds} />
      <Title x={X} y={1016}>VRLA 12 V 7 Ah</Title>
      <StateText x={LX} y={866} tone={v.battery.tone} anchor="start">
        {v.battery.text}
      </StateText>
      <Reading loading={loading} x={LX} y={888} name="Tegangan" value={formatNumber(t?.battery.v, 2)} unit="V" tone={v.battTone} w={120} />
      <Reading loading={loading} x={LX} y={908} name="Arus" value={formatSigned(t?.battery.i, 2)} unit="A" tone={v.battTone} w={120} />
      <Reading loading={loading} x={LX} y={928} name="Daya" value={formatSigned(t?.battery.p, 1)} unit="W" tone={v.battTone} w={120} />
      <Reading loading={loading} x={LX} y={948} name="SOC" value={formatNumber(t?.soc_pct, 1)} unit="%" tone={v.battTone} w={120} />
      <Reading loading={loading} x={LX} y={968} name="Energi" value={formatNumber(t?.energy_wh_remaining, 1)} unit="Wh" tone={v.battTone} w={120} />
      <Reading loading={loading} x={LX} y={988} name="Runtime" value={t ? formatRuntime(t.runtime_min_est) : '-'} tone={v.runtimeTone} w={170} />
    </svg>
  );
}
