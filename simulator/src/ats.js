// ATS state machine with debounce (down), hysteresis plus stable time (restore), and anti
// chatter backoff on the restore wait (docs/assumptions.md, QA T-03).
import {
  UTILITY_DOWN_V, UTILITY_DOWN_MS, UTILITY_UP_V, UTILITY_UP_MS,
  RETRANSFER_WINDOW_MS, UTILITY_UP_MAX_MS, UTILITY_STABLE_RESET_MS,
} from './constants.js';

export function createAts({
  downV = UTILITY_DOWN_V,
  downMs = UTILITY_DOWN_MS,
  upV = UTILITY_UP_V,
  upMs = UTILITY_UP_MS,
  upMaxMs = UTILITY_UP_MAX_MS,
  retransferWindowMs = RETRANSFER_WINDOW_MS,
  stableResetMs = UTILITY_STABLE_RESET_MS,
} = {}) {
  let utilityDown = false;
  let timerMs = 0;
  let clockMs = 0;
  let waitMs = upMs; // current restore wait, grows on chatter
  let lastRestoreMs = null; // clock at the last transfer back to utility

  return {
    /**
     * Feeds one sample. Returns transitions in order, each { type, source, detail }
     * where source is active_source after that transition.
     */
    update(dtMs, utilityV) {
      clockMs += dtMs;
      if (!utilityDown) {
        // Utility stable long enough after the last restore: forget earlier chatter.
        if (lastRestoreMs !== null && clockMs - lastRestoreMs >= stableResetMs) {
          waitMs = upMs;
          lastRestoreMs = null;
        }
        timerMs = utilityV < downV ? timerMs + dtMs : 0;
        if (timerMs >= downMs) {
          utilityDown = true;
          timerMs = 0;
          if (lastRestoreMs !== null && clockMs - lastRestoreMs <= retransferWindowMs) {
            waitMs = Math.min(waitMs * 2, upMaxMs);
          }
          return [
            { type: 'utility_down', source: 'utility', detail: `V adaptor < ${downV} V selama ${downMs} ms` },
            { type: 'ats_transfer', source: 'battery', detail: 'utility->battery' },
          ];
        }
      } else {
        // Between downV and upV nothing changes (hysteresis); the stable timer restarts.
        timerMs = utilityV > upV ? timerMs + dtMs : 0;
        if (timerMs >= waitMs) {
          utilityDown = false;
          timerMs = 0;
          lastRestoreMs = clockMs;
          return [
            { type: 'utility_restored', source: 'battery', detail: `V adaptor > ${upV} V stabil ${waitMs / 1000} s` },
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
    /** Current restore wait in ms (5000 normally, larger after chatter). */
    get restoreWaitMs() {
      return waitMs;
    },
  };
}
