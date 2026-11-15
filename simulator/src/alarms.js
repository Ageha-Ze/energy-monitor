// Battery alarms (level) with edge detection.
import { LOW_SOC_PCT, LOW_V, CUTOFF_V, LOW_CLEAR_SOC_PCT, LOW_CLEAR_V, CRITICAL_CLEAR_V } from './constants.js';

export function createAlarms() {
  let low = false;
  let critical = false;

  return {
    /** Returns transitions: [{ type, detail }]. */
    update({ soc, v, discharging }) {
      const out = [];
      if (!low) {
        const bySoc = soc <= LOW_SOC_PCT;
        const byV = discharging && v < LOW_V;
        if (bySoc || byV) {
          low = true;
          out.push({ type: 'battery_low', detail: bySoc ? `SOC <= ${LOW_SOC_PCT} %` : `V baterai < ${LOW_V} V` });
        }
      } else if (soc > LOW_CLEAR_SOC_PCT && !(discharging && v < LOW_CLEAR_V)) {
        low = false;
        out.push({ type: 'battery_low_cleared', detail: '' });
      }
      if (!critical) {
        if (discharging && v < CUTOFF_V) {
          critical = true;
          out.push({ type: 'battery_critical', detail: `V baterai < ${CUTOFF_V} V` });
        }
      } else if (!discharging || v >= CRITICAL_CLEAR_V) {
        critical = false;
        out.push({ type: 'battery_critical_cleared', detail: '' });
      }
      return out;
    },
    get low() {
      return low;
    },
    get critical() {
      return critical;
    },
  };
}
