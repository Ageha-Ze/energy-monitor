// PUE = total facility power / IT power. Total is V x I of the Panel LVMDP meter, IT is the PZEM.
// The LVMDP meter reads 0 A at the present small load; until it gives a usable value, PUE is simulated.
import type { Reading } from './contract';
import { apparentPower } from './single-line';

/** Simulated PUE with every fan off, and the rise per running fan (more cooling, less efficient). */
export const PUE_BASE = 1.3;
export const PUE_PER_FAN = 0.1;

export interface Pue {
  pue: number;
  /** IT load in W, from the PZEM. */
  itW: number;
  totalW: number;
  /** True when totalW is itW x a simulated PUE instead of the LVMDP meter. */
  simulated: boolean;
}

/** Null when there is no IT load to compare with (no data, or PZEM at 0). */
export type PueInput = Pick<Reading, 'v' | 'i' | 'p' | 'pm_v' | 'pm_i'> & Record<'fan1' | 'fan2' | 'fan3', number | null>;

export function computePue(r: PueInput | null): Pue | null {
  if (r === null) return null;
  const itW = r.p ?? apparentPower(r.v, r.i);
  if (itW === null || itW <= 0) return null;
  const meterW = apparentPower(r.pm_v, r.pm_i);
  // Total power can never be below IT power, so a lower meter value is not usable.
  if (meterW !== null && meterW >= itW) return { pue: meterW / itW, itW, totalW: meterW, simulated: false };
  const fans = [r.fan1, r.fan2, r.fan3].filter((f) => f === 1).length;
  const pue = Math.round((PUE_BASE + PUE_PER_FAN * fans) * 100) / 100;
  return { pue, itW, totalW: itW * pue, simulated: true };
}
