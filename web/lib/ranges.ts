// Time range presets shared by Tren, Kejadian, and Ekspor.

export type RangeKey = '1h' | '6h' | '24h' | '7d';
export type RangeChoice = RangeKey | 'custom';

export interface RangePreset {
  key: RangeKey;
  label: string;
  spanS: number;
  /** How often the request is repeated while the page is open. */
  refreshS: number;
  /** Rounding step for `to` so repeated requests share the server cache. */
  alignS: number;
}

export const RANGE_PRESETS: readonly RangePreset[] = [
  { key: '1h', label: '1 jam', spanS: 3600, refreshS: 30, alignS: 10 },
  { key: '6h', label: '6 jam', spanS: 6 * 3600, refreshS: 60, alignS: 60 },
  { key: '24h', label: '24 jam', spanS: 86400, refreshS: 120, alignS: 60 },
  { key: '7d', label: '7 hari', spanS: 7 * 86400, refreshS: 300, alignS: 300 },
];

export const DEFAULT_RANGE: RangeKey = '24h';

/** Options for the range picker: presets plus a custom range. */
export const RANGE_CHOICES: ReadonlyArray<{ key: RangeChoice; label: string }> = [
  ...RANGE_PRESETS.map((p) => ({ key: p.key as RangeChoice, label: p.label })),
  { key: 'custom', label: 'Kustom' },
];

export function presetFor(key: RangeKey): RangePreset {
  return RANGE_PRESETS.find((p) => p.key === key) ?? RANGE_PRESETS[2];
}

/** Request window [from, to) for a preset. `to` is rounded up to alignS for cache hits. */
export function windowFor(key: RangeKey, nowS: number): { from: number; to: number } {
  const p = presetFor(key);
  const to = Math.ceil((nowS + 1) / p.alignS) * p.alignS;
  return { from: to - p.spanS, to };
}
