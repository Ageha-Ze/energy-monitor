// Trend card configuration: default layout, validation of stored config, unit/axis planning.
import { getParam, type TrendParam } from './trend-params';

export interface TrendCardConfig {
  id: string;
  title?: string;
  params: string[];
}

export const TREND_CARDS_KEY = 'emon-trend-cards-v3';
/** Layout saved before the PUE card existed; read once and extended with it. */
export const TREND_CARDS_KEY_V2 = 'emon-trend-cards-v2';
export const MAX_UNITS_PER_CARD = 2;
export const MAX_CARDS = 12;
export const MAX_TITLE_LEN = 40;

const pueCard = (): TrendCardConfig => ({ id: 'pue', title: 'PUE', params: ['pue'] });

export function defaultCards(): TrendCardConfig[] {
  return [
    pueCard(),
    { id: 'suhu', title: 'Suhu rack', params: ['temp1', 'temp2', 'temp3'] },
    { id: 'lembab', title: 'Kelembaban', params: ['hum1', 'hum2', 'hum3'] },
    { id: 'tegangan-banding', title: 'Tegangan PLN vs PZEM', params: ['pln_v', 'pzem_v'] },
    { id: 'arus-banding', title: 'Arus PLN vs PZEM', params: ['pln_i', 'pzem_i'] },
  ];
}

/** Distinct units in order of first appearance; index 0 is the left axis, 1 the right axis. */
export function axisUnits(paramIds: readonly string[]): string[] {
  const units: string[] = [];
  for (const id of paramIds) {
    const prm = getParam(id);
    if (prm && !units.includes(prm.unit)) units.push(prm.unit);
  }
  return units;
}

/** Axis index (0 left, 1 right) of a param within a card, or -1 when unknown. */
export function axisIndexOf(paramIds: readonly string[], id: string): number {
  const prm = getParam(id);
  return prm ? axisUnits(paramIds).indexOf(prm.unit) : -1;
}

/** True when adding `id` keeps the card within the unit limit. Already selected params are always fine. */
export function canAddParam(paramIds: readonly string[], id: string): boolean {
  const prm = getParam(id);
  if (!prm) return false;
  if (paramIds.includes(id)) return true;
  const units = axisUnits(paramIds);
  return units.includes(prm.unit) || units.length < MAX_UNITS_PER_CARD;
}

/** Drops unknown/duplicate params and those of a third unit. Order is kept. */
export function sanitizeParams(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const id of raw) {
    if (typeof id !== 'string' || out.includes(id) || !getParam(id)) continue;
    if (canAddParam(out, id)) out.push(id);
  }
  return out;
}

/** Parses stored JSON. Returns null when it is broken so the caller falls back to the default. */
export function parseCards(json: string | null): TrendCardConfig[] | null {
  if (!json) return null;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const seen = new Set<string>();
  const out: TrendCardConfig[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== 'string' || o.id === '' || seen.has(o.id)) continue;
    seen.add(o.id);
    const card: TrendCardConfig = { id: o.id, params: sanitizeParams(o.params) };
    if (typeof o.title === 'string' && o.title.trim() !== '') card.title = o.title.trim().slice(0, MAX_TITLE_LEN);
    out.push(card);
    if (out.length >= MAX_CARDS) break;
  }
  // An empty list is a valid choice (user deleted every card) only if it was stored as such.
  if (out.length === 0 && data.length > 0) return null;
  return out;
}

/** Cards to show: saved layout, else an older saved layout with the PUE card in front, else the default. */
export function loadCards(json: string | null, jsonV2: string | null): TrendCardConfig[] {
  const saved = parseCards(json);
  if (saved) return saved;
  const old = json === null ? parseCards(jsonV2) : null;
  return old ? [pueCard(), ...old.filter((c) => c.id !== 'pue')].slice(0, MAX_CARDS) : defaultCards();
}

export function newCardId(existing: readonly TrendCardConfig[]): string {
  let n = existing.length + 1;
  const ids = new Set(existing.map((c) => c.id));
  while (ids.has(`kartu-${n}`)) n++;
  return `kartu-${n}`;
}

/** Title shown on a card: custom title, else the param labels, else a hint. */
export function cardTitle(card: TrendCardConfig): string {
  if (card.title) return card.title;
  const labels = card.params.map((id) => getParam(id)?.label).filter((x): x is string => !!x);
  if (labels.length === 0) return 'Kartu baru';
  if (labels.length <= 2) return labels.join(' dan ');
  return `${labels.length} parameter`;
}

export function moveCard(cards: readonly TrendCardConfig[], index: number, dir: -1 | 1): TrendCardConfig[] {
  const to = index + dir;
  if (index < 0 || index >= cards.length || to < 0 || to >= cards.length) return [...cards];
  const next = [...cards];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** Toggles a param, honouring the unit limit. Returns the same params when the change is not allowed. */
export function toggleParam(params: readonly string[], id: string): string[] {
  if (params.includes(id)) return params.filter((x) => x !== id);
  return canAddParam(params, id) ? [...params, id] : [...params];
}

export function hasTemperature(paramIds: readonly string[]): boolean {
  return paramIds.some((id) => getParam(id)?.unit === '°C');
}

export type { TrendParam };
