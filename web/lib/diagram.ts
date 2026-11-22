// Pure state for the single-line diagram and the status table on the power system page.
import type { Telemetry } from './contract';
import { formatAge, formatNumber, formatSigned } from './format';
import { batteryFlow, type BatteryFlow, type LinkInfo } from './live';

/** Load below this is treated as no load (same threshold as runtime_min_est in the contract). */
export const LOAD_ON_W = 0.5;

/** flow: current passes (animated). live: energized without current. dead: no voltage or unknown. */
export type WireState = 'flow' | 'live' | 'dead';

export type Tone = 'ok' | 'warn' | 'crit' | 'idle';

export type WireKey =
  | 'plnMain'
  | 'plnAdaptor'
  | 'adaptorIna'
  | 'inaCh1'
  | 'ch1Bus'
  | 'plnCharger'
  | 'chargerJunction'
  | 'junctionIna'
  | 'inaBattery'
  | 'junctionCh2'
  | 'ch2Bus'
  | 'busLoad';

export interface DiagramState {
  hasData: boolean;
  utilityUp: boolean;
  ch1Closed: boolean;
  ch2Closed: boolean;
  charging: boolean;
  battery: BatteryFlow;
  loadOn: boolean;
  wires: Record<WireKey, WireState>;
  /** Battery branch is drawn junction to battery; true means current flows battery to junction. */
  batteryReverse: boolean;
  /** Animation stops when data is stale so a frozen picture does not look live. */
  animate: boolean;
}

const ALL_DEAD: Record<WireKey, WireState> = {
  plnMain: 'dead',
  plnAdaptor: 'dead',
  adaptorIna: 'dead',
  inaCh1: 'dead',
  ch1Bus: 'dead',
  plnCharger: 'dead',
  chargerJunction: 'dead',
  junctionIna: 'dead',
  inaBattery: 'dead',
  junctionCh2: 'dead',
  ch2Bus: 'dead',
  busLoad: 'dead',
};

function pick(flow: boolean, live: boolean): WireState {
  return flow ? 'flow' : live ? 'live' : 'dead';
}

/**
 * Derives wire and switch states from one telemetry sample.
 * Topology (docs/assumptions.md): PLN feeds the adaptor and the float charger; adaptor goes through
 * INA219 utility to relay CH1; charger and battery (through INA219 battery) meet at a junction that
 * feeds relay CH2; both relays feed the DC load bus.
 */
export function diagramState(t: Telemetry | null, stale: boolean): DiagramState {
  if (t === null) {
    return {
      hasData: false,
      utilityUp: false,
      ch1Closed: false,
      ch2Closed: false,
      charging: false,
      battery: 'idle',
      loadOn: false,
      wires: { ...ALL_DEAD },
      batteryReverse: false,
      animate: false,
    };
  }
  const utilityUp = !t.alarms.utility_down;
  const ch1Closed = t.active_source === 'utility';
  const ch2Closed = t.active_source === 'battery';
  const battery = batteryFlow(t.battery.i);
  const charging = utilityUp && battery === 'charging';
  const loadOn = t.load_p >= LOAD_ON_W;

  const busLive = (ch1Closed && utilityUp) || ch2Closed;
  const viaCh1 = ch1Closed && utilityUp && loadOn;
  const viaCh2 = ch2Closed && loadOn;
  const batteryMoving = battery !== 'idle';

  return {
    hasData: true,
    utilityUp,
    ch1Closed,
    ch2Closed,
    charging,
    battery,
    loadOn,
    wires: {
      plnMain: pick(utilityUp && (viaCh1 || charging), utilityUp),
      plnAdaptor: pick(viaCh1, utilityUp),
      adaptorIna: pick(viaCh1, utilityUp),
      inaCh1: pick(viaCh1, utilityUp),
      ch1Bus: pick(viaCh1, busLive),
      plnCharger: pick(charging, utilityUp),
      chargerJunction: pick(charging, utilityUp),
      // The battery always holds the junction at its voltage.
      junctionIna: pick(batteryMoving, true),
      inaBattery: pick(batteryMoving, true),
      junctionCh2: pick(viaCh2, true),
      ch2Bus: pick(viaCh2, busLive),
      busLoad: pick(viaCh1 || viaCh2, busLive),
    },
    batteryReverse: battery === 'discharging',
    animate: !stale,
  };
}

/** Tone for battery readings: alarm flags first, then nothing special. */
export function batteryTone(t: Telemetry | null): Tone {
  if (t === null) return 'idle';
  if (t.alarms.battery_critical) return 'crit';
  if (t.alarms.battery_low) return 'warn';
  return 'ok';
}

export interface StatusRow {
  key: 'source' | 'utility' | 'battery' | 'load' | 'link';
  label: string;
  value: string;
  detail: string;
  tone: Tone;
}

const LINK_TONE: Record<LinkInfo['state'], Tone> = {
  online: 'ok',
  stale: 'warn',
  waiting: 'idle',
  offline: 'crit',
  'broker-down': 'crit',
};

export function linkTone(link: LinkInfo): Tone {
  return LINK_TONE[link.state];
}

/** Rows of the compact status table: active source, PLN, battery, load, device link. */
export function statusRows(t: Telemetry | null, link: LinkInfo): StatusRow[] {
  const linkRow: StatusRow = {
    key: 'link',
    label: 'Koneksi perangkat',
    value: link.label,
    detail: link.state === 'broker-down' || link.state === 'offline' ? link.detail : `Data terakhir ${formatAge(link.ageS)}`,
    tone: linkTone(link),
  };
  if (t === null) {
    const empty = (key: StatusRow['key'], label: string): StatusRow => ({ key, label, value: '-', detail: 'Menunggu data', tone: 'idle' });
    return [empty('source', 'Sumber aktif'), empty('utility', 'PLN'), empty('battery', 'Baterai'), empty('load', 'Beban'), linkRow];
  }

  const onBattery = t.active_source === 'battery';
  const utilityUp = !t.alarms.utility_down;
  const flow = batteryFlow(t.battery.i);
  const bTone = batteryTone(t);
  const loadOn = t.load_p >= LOAD_ON_W;

  const batteryValue = t.alarms.battery_critical
    ? 'Kritis'
    : t.alarms.battery_low
      ? 'Lemah'
      : flow === 'charging'
        ? 'Mengisi'
        : flow === 'discharging'
          ? 'Mengosongkan'
          : 'Diam';

  return [
    {
      key: 'source',
      label: 'Sumber aktif',
      value: onBattery ? 'Baterai' : 'PLN',
      detail: onBattery ? 'Relay CH2 tertutup' : 'Relay CH1 tertutup',
      tone: onBattery ? 'warn' : 'ok',
    },
    {
      key: 'utility',
      label: 'PLN',
      value: utilityUp ? 'Tersedia' : 'Padam',
      detail: `Adaptor ${formatNumber(t.utility.v, 2)} V`,
      tone: utilityUp ? 'ok' : 'crit',
    },
    {
      key: 'battery',
      label: 'Baterai',
      value: batteryValue,
      detail: `SOC ${formatNumber(t.soc_pct, 1)} %, ${formatSigned(t.battery.i, 2)} A`,
      tone: bTone === 'ok' && flow === 'discharging' ? 'warn' : bTone,
    },
    {
      key: 'load',
      label: 'Beban',
      value: loadOn ? `Tingkat ${t.load_level}` : 'Tanpa beban',
      detail: loadOn ? (t.load_level === 1 ? 'Kelas beban 12 W' : 'Kelas beban 24 W') : `${formatNumber(t.load_p, 1)} W`,
      tone: loadOn ? 'ok' : 'idle',
    },
    linkRow,
  ];
}

/** One-sentence description of the diagram for screen readers. */
export function diagramSummary(t: Telemetry | null): string {
  if (t === null) return 'Diagram satu garis, belum ada data.';
  const flow = batteryFlow(t.battery.i);
  const src = t.active_source === 'battery' ? 'baterai melalui relay CH2' : 'PLN melalui adaptor dan relay CH1';
  const batt = flow === 'charging' ? 'mengisi' : flow === 'discharging' ? 'mengosongkan' : 'diam';
  return (
    `Beban ${formatNumber(t.load_p, 1)} W disuplai ${src}. ` +
    `PLN ${t.alarms.utility_down ? 'padam' : 'tersedia'}. ` +
    `Baterai ${batt} ${formatSigned(t.battery.i, 2)} A, SOC ${formatNumber(t.soc_pct, 1)} %.`
  );
}

export interface LabeledState {
  text: string;
  tone: Tone;
}

/** Everything both diagram layouts (wide and portrait) draw, derived once from diagramState. */
export interface DiagramView {
  state: DiagramState;
  has: boolean;
  summary: string;
  utilTone: Tone;
  battTone: Tone;
  loadTone: Tone;
  /** Glow marks the source that is feeding the load bus right now. */
  utilityFeeds: boolean;
  batteryFeeds: boolean;
  pln: LabeledState;
  ch1: LabeledState;
  ch2: LabeledState;
  charger: LabeledState;
  battery: LabeledState;
  loadIcon: 'beban-on' | 'beban-off';
  loadPictureOn: boolean;
  runtimeTone: Tone;
}

function switchLabel(has: boolean, closed: boolean): LabeledState {
  if (!has) return { text: '-', tone: 'idle' };
  return closed ? { text: 'Tertutup', tone: 'ok' } : { text: 'Terbuka', tone: 'idle' };
}

export function diagramView(t: Telemetry | null, stale: boolean): DiagramView {
  const s = diagramState(t, stale);
  const has = t !== null;
  const w = s.wires;
  return {
    state: s,
    has,
    summary: diagramSummary(t),
    utilTone: !has ? 'idle' : s.utilityUp ? 'ok' : 'crit',
    battTone: batteryTone(t),
    loadTone: !has ? 'idle' : s.loadOn ? 'ok' : 'idle',
    utilityFeeds: has && s.ch1Closed && s.utilityUp,
    batteryFeeds: has && s.ch2Closed,
    pln: !has ? { text: '-', tone: 'idle' } : s.utilityUp ? { text: 'Tersedia', tone: 'ok' } : { text: 'Padam', tone: 'crit' },
    ch1: switchLabel(has, s.ch1Closed),
    ch2: switchLabel(has, s.ch2Closed),
    charger: !has
      ? { text: '-', tone: 'idle' }
      : s.charging
        ? { text: 'Aktif', tone: 'ok' }
        : { text: s.utilityUp ? 'Siaga' : 'Mati', tone: 'idle' },
    battery: !has
      ? { text: '-', tone: 'idle' }
      : s.battery === 'charging'
        ? { text: 'Mengisi', tone: 'ok' }
        : s.battery === 'discharging'
          ? { text: 'Mengosongkan', tone: 'warn' }
          : { text: 'Diam', tone: 'ok' },
    loadIcon: w.busLoad === 'flow' ? 'beban-on' : 'beban-off',
    loadPictureOn: s.loadOn || w.busLoad !== 'dead',
    runtimeTone: has && t.runtime_min_est !== null ? batteryTone(t) : 'idle',
  };
}

/** Battery branch wires run junction to battery; their dashes reverse while the battery discharges. */
export function wireReversed(key: WireKey, s: DiagramState): boolean {
  return (key === 'junctionIna' || key === 'inaBattery') && s.batteryReverse;
}
