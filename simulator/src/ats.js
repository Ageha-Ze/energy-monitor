// ATS state machine with debounce (down) and hysteresis plus stable time (restore).
import { UTILITY_DOWN_V, UTILITY_DOWN_MS, UTILITY_UP_V, UTILITY_UP_MS } from './constants.js';

export function createAts({
  downV = UTILITY_DOWN_V,
  downMs = UTILITY_DOWN_MS,
  upV = UTILITY_UP_V,
  upMs = UTILITY_UP_MS,
} = {}) {
  let utilityDown = false;
  let timerMs = 0;

  return {
    /**
     * Feeds one sample. Returns transitions in order, each { type, source, detail }
     * where source is active_source after that transition.
     */
    update(dtMs, utilityV) {
      if (!utilityDown) {
        timerMs = utilityV < downV ? timerMs + dtMs : 0;
        if (timerMs >= downMs) {
          utilityDown = true;
          timerMs = 0;
          return [
            { type: 'utility_down', source: 'utility', detail: `V adaptor < ${downV} V selama ${downMs} ms` },
            { type: 'ats_transfer', source: 'battery', detail: 'utility->battery' },
          ];
        }
      } else {
        // Between downV and upV nothing changes (hysteresis); the stable timer restarts.
        timerMs = utilityV > upV ? timerMs + dtMs : 0;
        if (timerMs >= upMs) {
          utilityDown = false;
          timerMs = 0;
          return [
            { type: 'utility_restored', source: 'battery', detail: `V adaptor > ${upV} V stabil ${upMs / 1000} s` },
            { type: 'ats_transfer', source: 'utility', detail: 'battery->utility' },
          ];
        }
      }
      return [];
    },
    get utilityDown() {
      return utilityDown;
    },
    get source() {
      return utilityDown ? 'battery' : 'utility';
    },
  };
}
