// Simulated plant (adaptor, charger, battery, load) plus the device logic the firmware runs
// (ATS, SOC estimator, alarms). Produces telemetry and event bodies (without envelope fields).
import {
  UTILITY_NOMINAL_V, LOAD_W, BATTERY_R_OHM, CHARGE_MAX_A, FLOAT_A, CHARGE_POLARIZATION_V, CAPACITY_AH,
  SUBSTEP_S, LOAD_LEVEL_THRESHOLD_W, DISCHARGING_I, KNEE_SOC_PCT, KNEE_SAG_V,
  WEAK_ADAPTOR_LOADED_V, WEAK_ADAPTOR_UNLOADED_V,
} from './constants.js';
import { ocvFromSoc } from './battery.js';
import { createAts } from './ats.js';
import { createAlarms } from './alarms.js';
import { createSocEstimator, energyWhRemaining, runtimeMinEst } from './soc.js';

const r3 = (x) => Math.round(x * 1000) / 1000 || 0;
const r2 = (x) => Math.round(x * 100) / 100 || 0;
const r1 = (x) => Math.round(x * 10) / 10 || 0;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export function chargeCurrent(soc) {
  if (soc >= 99.9) return FLOAT_A;
  return clamp((100 - soc) / 15, 0.1, CHARGE_MAX_A);
}

export function createDevice({ initialSoc = 95, random = Math.random } = {}) {
  const noise = (amp) => (random() * 2 - 1) * amp;
  const plant = {
    trueSoc: initialSoc,
    utilityPresent: true,
    weakAdaptor: false,
    utilityV: UTILITY_NOMINAL_V,
    loadLevel: 1,
    // last computed electrical values (noise free)
    battV: ocvFromSoc(initialSoc),
    battI: 0,
    utilI: 0,
  };
  const ats = createAts();
  const alarms = createAlarms();
  // At boot the estimator starts from the OCV table (battery assumed at rest before boot).
  const soc = createSocEstimator({ initialSoc });
  // Settle the electrical state so the boot snapshot shows real values.
  Object.assign(plant, (({ battI, battV, utilI }) => ({ battI, battV, utilI }))(electrical('utility')));

  function electrical(source) {
    const loadW = LOAD_W[plant.loadLevel];
    const chargerOn = plant.utilityPresent;
    const ocv = ocvFromSoc(plant.trueSoc);
    let chg = chargerOn ? chargeCurrent(plant.trueSoc) : 0;
    let utilI = 0;
    let loadFromBattery = 0;
    if (source === 'utility') {
      utilI = plant.utilityV > 1 ? loadW / plant.utilityV : 0; // load unpowered while adaptor is dead
    } else {
      const v0 = ocv - (loadW / ocv) * BATTERY_R_OHM;
      loadFromBattery = loadW / v0;
    }
    if (plant.trueSoc <= 0 && loadFromBattery > chg) {
      loadFromBattery = 0; // empty battery cannot deliver (simplification)
    }
    const battI = chg - loadFromBattery;
    const knee = battI < 0 ? KNEE_SAG_V * clamp((KNEE_SOC_PCT - plant.trueSoc) / KNEE_SOC_PCT, 0, 1) : 0;
    const battV = battI > 0 ? Math.min(13.8, ocv + CHARGE_POLARIZATION_V + battI * BATTERY_R_OHM) : ocv + battI * BATTERY_R_OHM - knee;
    return { battI, battV, utilI, chargerOn };
  }

  // Measured values with sensor noise, rounded to recommended precision.
  function measure() {
    const source = ats.source;
    const uv = plant.utilityV > 0.05 ? plant.utilityV + noise(0.02) : 0;
    const ui = plant.utilI > 0 ? plant.utilI + noise(0.005) : noise(0.002);
    const bv = plant.battV + noise(0.01);
    const bi = plant.battI + noise(0.005);
    const utility = { v: r3(clamp(uv, 0, 26)), i: r3(clamp(ui, -0.1, 3.2)) };
    utility.p = r2(clamp(utility.v * utility.i, -5, 85));
    const battery = { v: r3(clamp(bv, 0, 20)), i: r3(clamp(bi, -3.2, 3.2)) };
    battery.p = r2(clamp(battery.v * battery.i, -70, 70));
    const loadP = r2(clamp(source === 'utility' ? Math.max(0, utility.p) : Math.max(0, -battery.p), 0, 85));
    return { source, utility, battery, loadP };
  }

  return {
    setUtility(present) {
      plant.utilityPresent = present;
    },
    /** Weak adaptor: 10.3 V with the load on it, 12.1 V when relay CH1 is open. */
    setWeakAdaptor(weak) {
      plant.weakAdaptor = Boolean(weak);
    },
    setLoadLevel(level) {
      plant.loadLevel = level === 2 ? 2 : 1;
    },
    /** Advances physics by dtS seconds. Returns device events: [{ type, detail, snapshot }]. */
    step(dtS) {
      const events = [];
      const n = Math.max(1, Math.round(dtS / SUBSTEP_S));
      const h = dtS / n;
      for (let k = 0; k < n; k++) {
        let target = plant.utilityPresent ? UTILITY_NOMINAL_V : 0;
        if (plant.utilityPresent && plant.weakAdaptor) {
          target = ats.source === 'utility' ? WEAK_ADAPTOR_LOADED_V : WEAK_ADAPTOR_UNLOADED_V;
        }
        plant.utilityV += (target - plant.utilityV) * (1 - Math.exp(-h / 0.05));
        if (plant.utilityV < 0.01) plant.utilityV = 0;

        for (const t of ats.update(h * 1000, plant.utilityV)) {
          const e = electrical(t.source);
          Object.assign(plant, { battI: e.battI, battV: e.battV, utilI: e.utilI });
          const m = measure();
          events.push({ type: t.type, detail: t.detail, snapshot: snapshotOf(m, soc.soc, t.source) });
        }

        const e = electrical(ats.source);
        plant.battI = e.battI;
        plant.battV = e.battV;
        plant.utilI = e.utilI;
        plant.trueSoc = clamp(plant.trueSoc + ((e.battI * h) / 3600 / CAPACITY_AH) * 100, 0, 100);
        soc.update(h, { v: e.battV, i: e.battI, chargerOn: e.chargerOn });

        for (const t of alarms.update({ soc: soc.soc, v: e.battV, discharging: e.battI < DISCHARGING_I })) {
          events.push({ type: t.type, detail: t.detail, snapshot: snapshotOf(measure(), soc.soc, ats.source) });
        }
      }
      return events;
    },
    /** Telemetry body (without schema_version, ts, device_id, boot_id, seq, rssi, uptime_s). */
    reading() {
      const m = measure();
      const socPct = r1(soc.soc);
      const energy = r2(Math.min(84, energyWhRemaining(soc.soc)));
      const runtime = runtimeMinEst(energy, m.loadP);
      return {
        utility: m.utility,
        battery: m.battery,
        load_p: m.loadP,
        active_source: m.source,
        load_level: m.loadP < LOAD_LEVEL_THRESHOLD_W ? 1 : 2,
        soc_pct: socPct,
        energy_wh_remaining: energy,
        runtime_min_est: runtime === null ? null : r1(runtime),
        alarms: { utility_down: ats.utilityDown, battery_low: alarms.low, battery_critical: alarms.critical },
      };
    },
    /** State for scenario conditions. */
    view() {
      return {
        socPct: soc.soc,
        trueSoc: plant.trueSoc,
        source: ats.source,
        utilityPresent: plant.utilityPresent,
        weakAdaptor: plant.weakAdaptor,
        restoreWaitMs: ats.restoreWaitMs,
        loadLevel: plant.loadLevel,
        batteryV: plant.battV,
        alarms: { utility_down: ats.utilityDown, battery_low: alarms.low, battery_critical: alarms.critical },
      };
    },
  };
}

function snapshotOf(m, socPct, source) {
  return {
    utility_v: m.utility.v,
    battery_v: m.battery.v,
    battery_i: m.battery.i,
    load_p: source === 'utility' ? Math.max(0, m.utility.p) : Math.max(0, -m.battery.p),
    soc_pct: r1(socPct),
    active_source: source,
  };
}
