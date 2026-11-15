// Deterministic demo data seeded from contract fixtures. Used when MQTT or Apps Script env is not set,
// so the UI can be reviewed without hardware or backend. Same ts always gives the same sample,
// which keeps server history and browser live stream consistent.
import normal from 'energy-monitor-contract/fixtures/valid/telemetry.utility-normal.json';
import level2 from 'energy-monitor-contract/fixtures/valid/telemetry.utility-level2-charging.json';
import discharging from 'energy-monitor-contract/fixtures/valid/telemetry.battery-discharging.json';
import statusOnline from 'energy-monitor-contract/fixtures/valid/status.online.json';
import type {
  DeviceEvent,
  EventType,
  RangePoint,
  RangeResult,
  ResolvedDownsample,
  StatusOnline,
  StoredEvent,
  Telemetry,
} from 'energy-monitor-contract';
import { DOWNSAMPLE_BUCKET_S, EVENT_SEVERITY } from './contract';

// Distinct id so demo data can never be mistaken for a real device.
export const DEMO_DEVICE_ID = 'em-demo-01';
export const DEMO_BOOT_ID = normal.boot_id;
/** Fixed fake boot time (2026-01-01T00:00:00Z) so seq and uptime are deterministic. */
const DEMO_BOOT_TS = 1767225600;

/** One demo cycle: 150 s on utility, then 90 s on battery. */
export const DEMO_CYCLE_S = 240;
const UTILITY_PHASE_S = 150;

const BATTERY_CAPACITY_WH = 84;
const DOD_FLOOR_PCT = 50;

interface CycleProfile {
  socStart: number;
  level: 1 | 2;
  /** SOC drop per second on battery, accelerated for demo. */
  rate: number;
}

const PROFILES: readonly CycleProfile[] = [
  { socStart: normal.soc_pct, level: 1, rate: 0.05 },
  { socStart: level2.soc_pct, level: 2, rate: 0.12 },
  { socStart: 70, level: 2, rate: 0.12 },
];

function profile(cycle: number): CycleProfile {
  return PROFILES[((cycle % PROFILES.length) + PROFILES.length) % PROFILES.length];
}

/** Small deterministic noise in [-1, 1]. */
function noise(ts: number, salt: number): number {
  const x = Math.sin(ts * 12.9898 + salt * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

const r = (v: number, d: number) => Number(v.toFixed(d));

function socAt(cycle: number, phase: number): number {
  const p = profile(cycle);
  if (phase >= UTILITY_PHASE_S) return p.socStart - p.rate * (phase - UTILITY_PHASE_S);
  const prev = profile(cycle - 1);
  const prevEnd = prev.socStart - prev.rate * (DEMO_CYCLE_S - UTILITY_PHASE_S);
  return prevEnd + (p.socStart - prevEnd) * (phase / UTILITY_PHASE_S);
}

export function demoTelemetryAt(ts: number): Telemetry {
  const cycle = Math.floor(ts / DEMO_CYCLE_S);
  const phase = ts - cycle * DEMO_CYCLE_S;
  const p = profile(cycle);
  const onBattery = phase >= UTILITY_PHASE_S;
  const soc = Math.min(100, Math.max(0, socAt(cycle, phase)));
  const nominalLoad = p.level === 1 ? normal.load_p : level2.load_p;
  const loadP = Math.max(0, nominalLoad + noise(ts, 1) * 0.15);

  let utility: Telemetry['utility'];
  let battery: Telemetry['battery'];
  if (onBattery) {
    const sag = p.level === 2 ? 0.3 : 0.15;
    const bv = discharging.battery.v - 0.8 + ((soc - 50) / 50) * 1.6 - sag + noise(ts, 2) * 0.01;
    const bi = -loadP / bv;
    utility = { v: r(Math.abs(noise(ts, 3)) * 0.03, 3), i: 0, p: 0 };
    battery = { v: r(bv, 3), i: r(bi, 3), p: r(bv * bi, 2) };
  } else {
    const uv = (p.level === 1 ? normal.utility.v : level2.utility.v) + noise(ts, 4) * 0.03;
    const ui = loadP / uv;
    const chargeI = Math.min(0.8, Math.max(0.05, ((100 - soc) / 40) * 0.8)) + noise(ts, 5) * 0.01;
    const bv = normal.battery.v + (chargeI - 0.2) * 0.4 + noise(ts, 6) * 0.01;
    utility = { v: r(uv, 3), i: r(ui, 3), p: r(uv * ui, 2) };
    battery = { v: r(bv, 3), i: r(chargeI, 3), p: r(bv * chargeI, 2) };
  }

  const load = r(onBattery ? Math.max(0, -battery.p) : Math.max(0, utility.p), 2);
  const energy = r(Math.max(0, (soc - DOD_FLOOR_PCT) / 100) * BATTERY_CAPACITY_WH, 2);
  const runtime = load < 0.5 ? null : r(Math.min(10080, (energy / load) * 60), 1);

  return {
    schema_version: 1,
    ts,
    device_id: DEMO_DEVICE_ID,
    boot_id: DEMO_BOOT_ID,
    seq: Math.floor((ts - DEMO_BOOT_TS) / 2),
    utility,
    battery,
    load_p: load,
    active_source: onBattery ? 'battery' : 'utility',
    load_level: load >= 18 ? 2 : 1,
    soc_pct: r(soc, 1),
    energy_wh_remaining: energy,
    runtime_min_est: runtime,
    alarms: {
      utility_down: onBattery,
      battery_low: soc <= 60 || (onBattery && battery.v < 11.5),
      battery_critical: onBattery && battery.v < 11.0,
    },
    rssi: Math.round(normal.rssi + noise(ts, 7) * 3),
    uptime_s: ts - DEMO_BOOT_TS,
  };
}

export function demoStatus(): StatusOnline {
  return { ...(statusOnline as StatusOnline), device_id: DEMO_DEVICE_ID, boot_id: DEMO_BOOT_ID, ts: DEMO_BOOT_TS };
}

function makeEvent(ts: number, seq: number, type: EventType, detail: string, sourceOverride?: 'utility'): DeviceEvent {
  const t = demoTelemetryAt(ts);
  return {
    schema_version: 1,
    ts,
    device_id: DEMO_DEVICE_ID,
    boot_id: DEMO_BOOT_ID,
    seq,
    type,
    detail,
    snapshot: {
      utility_v: t.utility.v,
      battery_v: t.battery.v,
      battery_i: t.battery.i,
      load_p: t.load_p,
      soc_pct: t.soc_pct,
      active_source: sourceOverride ?? t.active_source,
    },
  };
}

/** Events of one cycle, ascending by ts. Seq is cycle * 8 + slot so it rises with ts. */
export function demoCycleEvents(cycle: number): DeviceEvent[] {
  const base = cycle * DEMO_CYCLE_S;
  const seqBase = (cycle - Math.floor(DEMO_BOOT_TS / DEMO_CYCLE_S)) * 8;
  const out: DeviceEvent[] = [
    makeEvent(base, seqBase, 'utility_restored', 'V adaptor > 11.5 V stabil 5 s', 'utility'),
    makeEvent(base + 1, seqBase + 1, 'ats_transfer', 'battery->utility'),
  ];
  // Alarm edges, found by scanning the cycle at telemetry resolution.
  let prev = demoTelemetryAt(base - 2);
  for (let ts = base; ts < base + DEMO_CYCLE_S; ts += 2) {
    if (ts === base + UTILITY_PHASE_S) {
      out.push(makeEvent(ts, seqBase + 3, 'utility_down', 'V adaptor < 10.5 V selama 300 ms', 'utility'));
      out.push(makeEvent(ts + 1, seqBase + 4, 'ats_transfer', 'utility->battery'));
    }
    const cur = demoTelemetryAt(ts);
    if (!prev.alarms.battery_low && cur.alarms.battery_low) {
      out.push(makeEvent(ts, seqBase + 5, 'battery_low', 'SOC <= 60 %'));
    } else if (prev.alarms.battery_low && !cur.alarms.battery_low) {
      out.push(makeEvent(ts, seqBase + 2, 'battery_low_cleared', ''));
    }
    prev = cur;
  }
  return out.sort((a, b) => a.ts - b.ts || a.seq - b.seq);
}

/** Events in [from, to), newest first, at most `limit`, never older than 7 days before `to`. */
export function demoEvents(from: number | undefined, to: number, limit: number, types?: readonly EventType[]): StoredEvent[] {
  const floor = Math.max(from ?? 0, to - 7 * 86400);
  const out: StoredEvent[] = [];
  for (let cycle = Math.floor((to - 1) / DEMO_CYCLE_S); cycle * DEMO_CYCLE_S + DEMO_CYCLE_S > floor; cycle--) {
    const list = demoCycleEvents(cycle).reverse();
    for (const e of list) {
      if (e.ts >= to || e.ts < floor) continue;
      if (types && !types.includes(e.type)) continue;
      out.push({ ...e, severity: EVENT_SEVERITY[e.type], received_at: e.ts + 1 });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

function toRangePoint(t: Telemetry): RangePoint {
  return {
    ts: t.ts,
    n: 1,
    utility: t.utility,
    battery: t.battery,
    load_p: t.load_p,
    soc_pct: t.soc_pct,
    energy_wh_remaining: t.energy_wh_remaining,
    runtime_min_est: t.runtime_min_est,
    active_source: t.active_source,
    load_level: t.load_level,
    alarms: t.alarms,
    rssi: t.rssi,
  };
}

const avg = (xs: number[], d: number) => r(xs.reduce((a, b) => a + b, 0) / xs.length, d);

/** Range result for demo mode. Buckets are averaged from up to 30 evenly spaced samples. */
export function demoRange(from: number, to: number, downsample: ResolvedDownsample, nowS: number): RangeResult {
  const end = Math.min(to, nowS + 1);
  const bucketS = DOWNSAMPLE_BUCKET_S[downsample];
  const points: RangePoint[] = [];
  if (bucketS === 0) {
    for (let ts = Math.ceil(from / 2) * 2; ts < end; ts += 2) points.push(toRangePoint(demoTelemetryAt(ts)));
  } else {
    for (let b = Math.floor(from / bucketS) * bucketS; b < end; b += bucketS) {
      const step = Math.max(2, Math.floor(bucketS / 30 / 2) * 2);
      const samples: Telemetry[] = [];
      for (let ts = b; ts < Math.min(b + bucketS, end); ts += step) samples.push(demoTelemetryAt(ts));
      if (samples.length === 0) continue;
      const runtimes = samples.map((s) => s.runtime_min_est).filter((x): x is number => x !== null);
      const last = samples[samples.length - 1];
      points.push({
        ts: b,
        n: Math.max(1, Math.floor((Math.min(b + bucketS, end) - b) / 2)),
        utility: {
          v: avg(samples.map((s) => s.utility.v), 3),
          i: avg(samples.map((s) => s.utility.i), 3),
          p: avg(samples.map((s) => s.utility.p), 2),
        },
        battery: {
          v: avg(samples.map((s) => s.battery.v), 3),
          i: avg(samples.map((s) => s.battery.i), 3),
          p: avg(samples.map((s) => s.battery.p), 2),
        },
        load_p: avg(samples.map((s) => s.load_p), 2),
        soc_pct: avg(samples.map((s) => s.soc_pct), 1),
        energy_wh_remaining: avg(samples.map((s) => s.energy_wh_remaining), 2),
        runtime_min_est: runtimes.length > 0 ? avg(runtimes, 1) : null,
        active_source: last.active_source,
        load_level: samples.some((s) => s.load_level === 2) ? 2 : 1,
        alarms: {
          utility_down: samples.some((s) => s.alarms.utility_down),
          battery_low: samples.some((s) => s.alarms.battery_low),
          battery_critical: samples.some((s) => s.alarms.battery_critical),
        },
        rssi: Math.round(samples.reduce((a, s) => a + s.rssi, 0) / samples.length),
      });
    }
  }
  return { device_id: DEMO_DEVICE_ID, from, to, downsample, bucket_s: bucketS, points };
}
