// Device constants, mirroring docs/assumptions.md (keep in sync with firmware).
export const UTILITY_DOWN_V = 10.5;
export const UTILITY_DOWN_MS = 300;
export const UTILITY_UP_V = 11.5;
export const UTILITY_UP_MS = 5000;
// Anti chatter (QA T-03): if utility drops again within RETRANSFER_WINDOW_MS after a transfer
// back, the restore wait doubles (5, 10, 20, ... s) up to UTILITY_UP_MAX_MS; it resets to
// UTILITY_UP_MS after utility stays up for UTILITY_STABLE_RESET_MS.
export const RETRANSFER_WINDOW_MS = 60000;
export const UTILITY_UP_MAX_MS = 300000;
export const UTILITY_STABLE_RESET_MS = 600000;

export const CAPACITY_AH = 7;
export const NOMINAL_V = 12;
export const DOD_PCT = 50;
export const CUTOFF_V = 11.0;
export const LOW_SOC_PCT = 60;
export const LOW_V = 11.5;

export const LOAD_LEVEL_THRESHOLD_W = 18;
export const RUNTIME_MIN_LOAD_W = 0.5;
export const RUNTIME_MAX_MIN = 10080;

// SOC corrections
export const FULL_V = 13.2;
export const FULL_I_MAX = 0.35; // 0.05C
export const FULL_HOLD_S = 600;
export const REST_I_MAX = 0.1;
export const REST_HOLD_S = 600;
export const DISCHARGING_I = -0.05; // battery.i below this counts as discharging

// Alarm clear hysteresis (docs/assumptions.md, same values in firmware).
// battery_critical clears only on voltage: V > CRITICAL_CLEAR_V.
export const LOW_CLEAR_SOC_PCT = 61;
export const LOW_CLEAR_V = 11.6;
export const CRITICAL_CLEAR_V = 11.1;

// Plant model (simulator only, illustrative numbers)
export const UTILITY_NOMINAL_V = 12.05;
export const LOAD_W = { 1: 12, 2: 24 };
export const BATTERY_R_OHM = 0.08;
export const CHARGE_MAX_A = 1.0;
export const FLOAT_A = 0.05;
export const CHARGE_POLARIZATION_V = 0.5;
export const SUBSTEP_S = 0.1;
// End of discharge knee: terminal voltage sags extra below this true SOC while discharging,
// so a deep drain reaches the 11.0 V cut-off (the shared OCV table stops at 11.31 V).
export const KNEE_SOC_PCT = 10;
export const KNEE_SAG_V = 0.6;
// Weak adaptor (scenario chatter, QA T-03): sags under load, recovers when the relay opens.
export const WEAK_ADAPTOR_LOADED_V = 10.3;
export const WEAK_ADAPTOR_UNLOADED_V = 12.1;
