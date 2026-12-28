// Pure state for the single-line diagram on the Panel page. No React, no DOM.
// Topology: PLN, UPS, PZEM on one line, then breaker CB01, then a bus feeding three racks (grouped as Panel LVMDP, Panel UPS, Panel PDU, Server Room in the drawing).
import { HOT_ON_C, PLN_MIN_V, isSensorBad, type Reading } from './contract';
import { formatNumber } from './format';
import type { Tone } from './tone';

/** on: energized (solid blue). off: not energized (dashed). unknown: no usable data (dashed grey). */
export type Energy = 'on' | 'off' | 'unknown';
export type Room = 1 | 2 | 3;

export type WireKey = 'plnUps' | 'upsPzem' | 'pzemCb' | 'cbBus' | 'rack1' | 'rack2' | 'rack3';

export interface RoomLine {
  n: Room;
  temp: number | null;
  hum: number | null;
  hot: boolean;
  /** Fan command (kN) is on. */
  cmd: boolean;
  fanSpinning: boolean;
  /** Fan commanded on while the MCB is tripped. */
  blocked: boolean;
  fanText: string;
  fanTone: Tone;
}

export interface SingleLineState {
  /** Values are trustworthy enough to derive energy from. */
  known: boolean;
  /** Draw the picture faded (stale or frozen data). */
  dim: boolean;
  /** Caption shown with a faded picture, or null. */
  note: string | null;
  /** PLN supply, from the PLN meter. */
  pln: Energy;
  /** UPS output, measured by the PZEM. */
  load: Energy;
  plnText: string;
  plnTone: Tone;
  /** "Backup" while the PLN alarm is on and the UPS still feeds the load, else null. */
  upsText: string | null;
  mcbClosed: boolean;
  mcbEnergy: Energy;
  mcbText: string;
  mcbTone: Tone;
  wires: Record<WireKey, Energy>;
  rooms: [RoomLine, RoomLine, RoomLine];
  summary: string;
}

/** Fan label: Menyala when spinning, MCB trip when commanded on but the MCB is open, else Mati. */
export function fanStatus(cmd: boolean, spinning: boolean, mcbClosed: boolean): { text: 'Menyala' | 'Mati' | 'MCB trip'; tone: Tone } {
  if (spinning) return { text: 'Menyala', tone: 'ok' };
  if (cmd && !mcbClosed) return { text: 'MCB trip', tone: 'crit' };
  return { text: 'Mati', tone: 'idle' };
}

/** Below this a meter reading counts as no supply (stray voltage on a dead line is not zero). */
export const LIVE_MIN_V = PLN_MIN_V;

function isNum(x: number | null): x is number {
  return x !== null && Number.isFinite(x);
}

/**
 * Derives the drawing state from one reading.
 * `stale` comes from the live link (offline, broker down, frozen). Frozen data is still shown, faded;
 * other stale data is treated as unknown so nothing looks energized by accident.
 * `plnDown` is the live PLN alarm, so "Backup" appears together with the banner; without it, the PLN voltage is used.
 * `hot` is the hysteresis state of the live feed (same as the alarm banner); without it, a running fan or HOT_ON_C is used.
 */
export function singleLineState(r: Reading | null, opts: { stale: boolean; frozen: boolean; hot?: readonly boolean[] | null; plnDown?: boolean }): SingleLineState {
  const known = r !== null && (!opts.stale || opts.frozen);
  const dim = r === null || opts.stale || opts.frozen;
  const note = opts.frozen
    ? 'Data tidak update'
    : opts.stale && r !== null
      ? 'Data tidak segar'
      : r === null
        ? 'Menunggu data'
        : null;

  const unk: Energy = 'unknown';
  const level = (v: number | null | undefined): Energy => (!known || !isNum(v ?? null) ? unk : (v as number) >= LIVE_MIN_V ? 'on' : 'off');
  // PLN comes from its own meter. PZEM sits after the UPS, so it stays live during a PLN outage.
  const pln = level(r?.pm_v);
  const load = level(r?.v);
  const mcbClosed = known && r.mcb === 1;
  const mcbEnergy: Energy = !known ? unk : load === 'on' && mcbClosed ? 'on' : load === 'unknown' ? unk : 'off';

  const roomLine = (n: Room): RoomLine => {
    // An unreadable sensor sends 0: show "-" rather than a false 0 °C.
    const readable = known && !isSensorBad(r[`t${n}` as 't1']);
    const t = readable ? (r[`t${n}` as 't1'] ?? null) : null;
    const h = readable ? (r[`h${n}` as 'h1'] ?? null) : null;
    const cmd = known && r[`k${n}` as 'k1'] === 1;
    const spinning = known && r[`fan${n}` as 'fan1'] === 1;
    const blocked = known && cmd && !mcbClosed;
    const fanText = !known ? '-' : fanStatus(cmd, spinning, mcbClosed).text;
    return {
      n,
      temp: t,
      hum: h,
      hot: known && (opts.hot ? opts.hot[n - 1] === true : spinning || (isNum(t) && t >= HOT_ON_C)),
      cmd,
      fanSpinning: spinning,
      blocked,
      fanText,
      fanTone: !known ? 'idle' : fanStatus(cmd, spinning, mcbClosed).tone,
    };
  };
  const rooms: [RoomLine, RoomLine, RoomLine] = [roomLine(1), roomLine(2), roomLine(3)];

  // Rack branches are energized whenever CB01 passes power; the fan relay does not change the wiring.
  const wires: Record<WireKey, Energy> = {
    plnUps: pln,
    upsPzem: load,
    pzemCb: load,
    cbBus: mcbEnergy,
    rack1: mcbEnergy,
    rack2: mcbEnergy,
    rack3: mcbEnergy,
  };

  const plnText = pln === 'on' ? 'Tersedia' : pln === 'off' ? 'Padam' : 'Tidak diketahui';
  const plnTone: Tone = pln === 'on' ? 'ok' : pln === 'off' ? 'crit' : 'idle';
  const upsText = known && (opts.plnDown ?? pln === 'off') && load === 'on' ? 'Backup' : null;
  const mcbText = !known ? 'Tidak diketahui' : mcbClosed ? 'Terhubung' : 'Terputus';
  const mcbTone: Tone = !known ? 'idle' : mcbClosed ? 'ok' : 'crit';

  const fans = rooms.filter((x) => x.fanSpinning).length;
  const summary = !known
    ? 'Diagram satu garis: status tidak diketahui.'
    : `Diagram satu garis: PLN ${plnText.toLowerCase()}, ${upsText ? 'UPS backup, ' : ''}CB01 ${mcbText.toLowerCase()}, ${fans} dari 3 kipas menyala.`;

  return { known, dim, note, pln, load, plnText, plnTone, upsText, mcbClosed, mcbEnergy, mcbText, mcbTone, wires, rooms, summary };
}

/** One meter table row: name, formatted value, unit. */
export type MeterRow = [name: string, value: string, unit: string];

/** V x I. Shown as "Daya aktif" (W) on request, i.e. assuming power factor 1; the measured one was 0.12 to 0.44, so real watts are lower. */
export function apparentPower(v: number | null | undefined, i: number | null | undefined): number | null {
  return isNum(v ?? null) && isNum(i ?? null) ? (v as number) * (i as number) : null;
}

/**
 * Panel UPS table. The UPS has no data port: input voltage is the PLN meter (before the UPS), output voltage and
 * frequency are the PZEM (after it). Load, battery and runtime need the UPS rating and battery specs, so they stay null.
 */
export function upsRows(r: Reading | null): MeterRow[] {
  return [
    ['Tegangan in', formatNumber(r?.pm_v, 1), 'V'],
    ['Tegangan out', formatNumber(r?.v, 1), 'V'],
    ['Beban', formatNumber(null, 0), '%'],
    ['Baterai', formatNumber(null, 0), '%'],
    ['Sisa waktu', formatNumber(null, 0), 'mnt'],
    ['Frekuensi', formatNumber(r?.f, 1), 'Hz'],
  ];
}

/** Panel LVMDP table: the PLN meter only reports voltage, current and frequency. */
export function plnRows(r: Reading | null): MeterRow[] {
  const rows: MeterRow[] = [
    ['Tegangan', formatNumber(r?.pm_v, 1), 'V'],
    ['Arus', formatNumber(r?.pm_i, 3), 'A'],
    ['Daya aktif', formatNumber(apparentPower(r?.pm_v, r?.pm_i), 1), 'W'],
  ];
  // The gateway dropped pm.f on 2026-12-25; show the row only when it is sent.
  if (isNum(r?.pm_f ?? null)) rows.push(['Frekuensi', formatNumber(r?.pm_f, 1), 'Hz']);
  return rows;
}

/** PZEM table: power, energy and power factor only appear when the data carries them (older payloads). */
export function pzemRows(r: Reading | null): MeterRow[] {
  const rows: MeterRow[] = [
    ['Tegangan', formatNumber(r?.v, 1), 'V'],
    ['Arus', formatNumber(r?.i, 3), 'A'],
  ];
  if (isNum(r?.p ?? null)) rows.push(['Daya aktif', formatNumber(r?.p, 1), 'W']);
  else rows.push(['Daya aktif', formatNumber(apparentPower(r?.v, r?.i), 1), 'W']);
  if (isNum(r?.e_wh ?? null)) rows.push(['Energi', formatNumber(r?.e_wh, 0), 'Wh']);
  rows.push(['Frekuensi', formatNumber(r?.f, 1), 'Hz']);
  if (isNum(r?.pf ?? null)) rows.push(['Faktor daya', formatNumber(r?.pf, 2), '']);
  return rows;
}
