// Pure state for the single-line diagram on the Panel page. No React, no DOM.
// Topology is an interpretation of the system picture; the fan MCB feeds the three fans directly.
import { FAN_ON_C, type Reading } from './contract';
import type { Tone } from './tone';

/** on: energized (solid blue). off: not energized (dashed). unknown: no usable data (dashed grey). */
export type Energy = 'on' | 'off' | 'unknown';
export type Room = 1 | 2 | 3;

export type WireKey =
  | 'plnUps'
  | 'upsPzem'
  | 'pzemPsu'
  | 'psuGateway'
  | 'pzemMcb'
  | 'mcbBus'
  | 'mcbFan1'
  | 'mcbFan2'
  | 'mcbFan3'
  | 'data1'
  | 'data2'
  | 'data3';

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
  /** RS485 line from this room's MD02 carries data. */
  dataOk: boolean;
}

export interface SingleLineState {
  /** Values are trustworthy enough to derive energy from. */
  known: boolean;
  /** Draw the picture faded (stale or frozen data). */
  dim: boolean;
  /** Caption shown with a faded picture, or null. */
  note: string | null;
  pln: Energy;
  plnText: string;
  plnTone: Tone;
  psu: Energy;
  gateway: Energy;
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

function isNum(x: number | null): x is number {
  return x !== null && Number.isFinite(x);
}

/**
 * Derives the drawing state from one reading.
 * `stale` comes from the live link (offline, broker down, frozen). Frozen data is still shown, faded;
 * other stale data is treated as unknown so nothing looks energized by accident.
 */
export function singleLineState(r: Reading | null, opts: { stale: boolean; frozen: boolean }): SingleLineState {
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
  const pln: Energy = !known ? unk : !isNum(r.v) ? unk : r.v > 0 ? 'on' : 'off';
  const mcbClosed = known && r.mcb === 1;
  const mcbEnergy: Energy = !known ? unk : pln === 'on' && mcbClosed ? 'on' : pln === 'unknown' ? unk : 'off';

  const roomLine = (n: Room): RoomLine => {
    const t = known ? (r[`t${n}` as 't1'] ?? null) : null;
    const h = known ? (r[`h${n}` as 'h1'] ?? null) : null;
    const cmd = known && r[`k${n}` as 'k1'] === 1;
    const spinning = known && r[`fan${n}` as 'fan1'] === 1;
    const blocked = known && cmd && !mcbClosed;
    const fanText = !known ? '-' : fanStatus(cmd, spinning, mcbClosed).text;
    return {
      n,
      temp: t,
      hum: h,
      hot: isNum(t) && t >= FAN_ON_C,
      cmd,
      fanSpinning: spinning,
      blocked,
      fanText,
      fanTone: !known ? 'idle' : fanStatus(cmd, spinning, mcbClosed).tone,
      dataOk: known && isNum(t) && isNum(h),
    };
  };
  const rooms: [RoomLine, RoomLine, RoomLine] = [roomLine(1), roomLine(2), roomLine(3)];

  // The fan segment is energized only with a closed MCB and the fan commanded on.
  const fanWire = (i: number): Energy => (!known ? unk : mcbEnergy === 'on' && rooms[i].cmd ? 'on' : mcbEnergy === 'unknown' ? unk : 'off');
  const data = (i: number): Energy => (!known ? unk : rooms[i].dataOk ? 'on' : 'off');

  const wires: Record<WireKey, Energy> = {
    plnUps: pln,
    upsPzem: pln,
    pzemPsu: pln,
    psuGateway: pln,
    pzemMcb: pln,
    mcbBus: mcbEnergy,
    mcbFan1: fanWire(0),
    mcbFan2: fanWire(1),
    mcbFan3: fanWire(2),
    data1: data(0),
    data2: data(1),
    data3: data(2),
  };

  const plnText = pln === 'on' ? 'Tersedia' : pln === 'off' ? 'Padam' : 'Tidak diketahui';
  const plnTone: Tone = pln === 'on' ? 'ok' : pln === 'off' ? 'crit' : 'idle';
  const mcbText = !known ? 'Tidak diketahui' : mcbClosed ? 'Terhubung' : 'Trip';
  const mcbTone: Tone = !known ? 'idle' : mcbClosed ? 'ok' : 'crit';

  const fans = rooms.filter((x) => x.fanSpinning).length;
  const summary = !known
    ? 'Diagram satu garis: status tidak diketahui.'
    : `Diagram satu garis: PLN ${plnText.toLowerCase()}, MCB ${mcbText.toLowerCase()}, ${fans} dari 3 kipas menyala.`;

  return { known, dim, note, pln, plnText, plnTone, psu: pln, gateway: pln, mcbClosed, mcbEnergy, mcbText, mcbTone, wires, rooms, summary };
}
