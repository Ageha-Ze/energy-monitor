// Catalog of every series the Tren page can plot. A new data source (PLN meter, smart UPS)
// only needs new entries here; cards and charts read everything from this list.
import type { ChartRow } from './series';

export type NumKey = 't1' | 't2' | 't3' | 'h1' | 'h2' | 'h3' | 'v' | 'i' | 'f' | 'pm_v' | 'pm_i' | 'pm_f' | 'p' | 'e_wh' | 'pf' | 'pue';
export type BandKey = 't1Band' | 't2Band' | 't3Band';
export type ParamGroup = 'pue' | 'pln' | 'pzem' | 'suhu' | 'lembab';
/** How the Y axis range is chosen for a unit. */
export type DomainHint = 'temp' | 'zero' | 'auto';

export interface TrendParam {
  id: string;
  group: ParamGroup;
  label: string;
  unit: string;
  /** Mid-tone colour, readable on light and dark panels, unique per param. */
  color: string;
  decimals: number;
  /** Decimals on the axis ticks. */
  axisDecimals: number;
  domain: DomainHint;
  key: NumKey;
  band?: BandKey;
  accessor: (row: ChartRow) => number | null;
}

export const GROUP_LABELS: Record<ParamGroup, string> = {
  pue: 'PUE',
  pln: 'PLN',
  pzem: 'PZEM',
  suhu: 'Suhu',
  lembab: 'Kelembaban',
};

function p(def: Omit<TrendParam, 'accessor'>): TrendParam {
  return { ...def, accessor: (row) => row[def.key] };
}

export const TREND_PARAMS: readonly TrendParam[] = [
  p({ id: 'pue', group: 'pue', label: 'PUE', unit: '', color: '#7048e8', decimals: 2, axisDecimals: 1, domain: 'auto', key: 'pue' }),
  p({ id: 'pln_v', group: 'pln', label: 'Tegangan PLN', unit: 'V', color: '#d9480f', decimals: 1, axisDecimals: 0, domain: 'auto', key: 'pm_v' }),
  p({ id: 'pln_i', group: 'pln', label: 'Arus PLN', unit: 'A', color: '#0b8fa3', decimals: 2, axisDecimals: 1, domain: 'zero', key: 'pm_i' }),
  p({ id: 'pzem_v', group: 'pzem', label: 'Tegangan PZEM', unit: 'V', color: '#2fa36b', decimals: 1, axisDecimals: 0, domain: 'auto', key: 'v' }),
  p({ id: 'pzem_i', group: 'pzem', label: 'Arus PZEM', unit: 'A', color: '#3b5bdb', decimals: 2, axisDecimals: 1, domain: 'zero', key: 'i' }),
  p({ id: 'pzem_f', group: 'pzem', label: 'Frekuensi PZEM', unit: 'Hz', color: '#5c940d', decimals: 1, axisDecimals: 0, domain: 'auto', key: 'f' }),
  p({ id: 'pzem_p', group: 'pzem', label: 'Daya PZEM', unit: 'W', color: '#c4478a', decimals: 1, axisDecimals: 0, domain: 'zero', key: 'p' }),
  p({ id: 'pzem_e', group: 'pzem', label: 'Energi PZEM', unit: 'Wh', color: '#8a7a2a', decimals: 0, axisDecimals: 0, domain: 'auto', key: 'e_wh' }),
  p({ id: 'pzem_pf', group: 'pzem', label: 'Faktor daya PZEM', unit: '', color: '#607d8b', decimals: 2, axisDecimals: 1, domain: 'auto', key: 'pf' }),
  p({ id: 'temp1', group: 'suhu', label: 'Suhu Rack 01', unit: '°C', color: '#2f8fd8', decimals: 1, axisDecimals: 1, domain: 'temp', key: 't1', band: 't1Band' }),
  p({ id: 'temp2', group: 'suhu', label: 'Suhu Rack 02', unit: '°C', color: '#e08a00', decimals: 1, axisDecimals: 1, domain: 'temp', key: 't2', band: 't2Band' }),
  p({ id: 'temp3', group: 'suhu', label: 'Suhu Rack 03', unit: '°C', color: '#9b6bd6', decimals: 1, axisDecimals: 1, domain: 'temp', key: 't3', band: 't3Band' }),
  p({ id: 'hum1', group: 'lembab', label: 'Kelembaban Rack 01', unit: '%', color: '#12a39a', decimals: 1, axisDecimals: 0, domain: 'auto', key: 'h1' }),
  p({ id: 'hum2', group: 'lembab', label: 'Kelembaban Rack 02', unit: '%', color: '#a3b020', decimals: 1, axisDecimals: 0, domain: 'auto', key: 'h2' }),
  p({ id: 'hum3', group: 'lembab', label: 'Kelembaban Rack 03', unit: '%', color: '#d067b0', decimals: 1, axisDecimals: 0, domain: 'auto', key: 'h3' }),
];

const BY_ID = new Map(TREND_PARAMS.map((x) => [x.id, x]));

export function getParam(id: string): TrendParam | undefined {
  return BY_ID.get(id);
}

export function paramsByGroup(): Array<{ group: ParamGroup; label: string; params: TrendParam[] }> {
  return (Object.keys(GROUP_LABELS) as ParamGroup[]).map((group) => ({
    group,
    label: GROUP_LABELS[group],
    params: TREND_PARAMS.filter((x) => x.group === group),
  }));
}
