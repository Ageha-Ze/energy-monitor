// SOC estimator: coulomb counting with voltage based corrections (docs/assumptions.md).
import {
  CAPACITY_AH, FULL_V, FULL_I_MAX, FULL_HOLD_S, REST_I_MAX, REST_HOLD_S, DOD_PCT, NOMINAL_V,
  RUNTIME_MIN_LOAD_W, RUNTIME_MAX_MIN,
} from './constants.js';
import { socFromOcv } from './battery.js';

export function createSocEstimator({ initialSoc, capacityAh = CAPACITY_AH } = {}) {
  let soc = initialSoc;
  let fullS = 0;
  let restS = 0;

  return {
    /** i: battery current (A, + charging). chargerOn: utility present. */
    update(dtS, { v, i, chargerOn }) {
      soc += ((i * dtS) / 3600 / capacityAh) * 100;
      soc = Math.min(100, Math.max(0, soc));

      fullS = chargerOn && v >= FULL_V && i >= 0 && i < FULL_I_MAX ? fullS + dtS : 0;
      if (fullS >= FULL_HOLD_S) soc = 100;

      restS = !chargerOn && Math.abs(i) < REST_I_MAX ? restS + dtS : 0;
      if (restS >= REST_HOLD_S) {
        // Pull gradually toward the OCV table (time constant REST_HOLD_S).
        const target = socFromOcv(v);
        soc += (target - soc) * Math.min(1, dtS / REST_HOLD_S);
      }
      return soc;
    },
    get soc() {
      return soc;
    },
  };
}

export function energyWhRemaining(socPct, { dodPct = DOD_PCT, capacityAh = CAPACITY_AH, nominalV = NOMINAL_V } = {}) {
  return Math.max(0, (socPct - (100 - dodPct)) / 100) * capacityAh * nominalV;
}

export function runtimeMinEst(energyWh, loadW) {
  if (loadW < RUNTIME_MIN_LOAD_W) return null;
  return Math.min(RUNTIME_MAX_MIN, (energyWh / loadW) * 60);
}
