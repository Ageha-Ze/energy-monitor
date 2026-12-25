// Simulated PUE (total facility power / IT power). Not measured: the PLN meter reads 0 A at this load.
import type { Reading } from './contract';
import { apparentPower } from './single-line';

/** PUE with every fan off, and the rise per running fan (more cooling, less efficient). */
export const PUE_BASE = 1.3;
export const PUE_PER_FAN = 0.1;

export interface PueSim {
  pue: number;
  /** IT load in W, from the PZEM. */
  itW: number;
  /** itW x pue, simulated. */
  totalW: number;
}

/** Null when there is no IT load to compare with (no data, or PZEM at 0). */
export function simulatePue(r: Reading | null): PueSim | null {
  if (r === null) return null;
  const itW = r.p ?? apparentPower(r.v, r.i);
  if (itW === null || itW <= 0) return null;
  const fans = [r.fan1, r.fan2, r.fan3].filter((f) => f === 1).length;
  const pue = Math.round((PUE_BASE + PUE_PER_FAN * fans) * 100) / 100;
  return { pue, itW, totalW: itW * pue };
}
