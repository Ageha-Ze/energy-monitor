// Synthetic panel data for demo mode. Pure and deterministic: the same ts always gives the same payload.
// Behaviour mirrors the real panel: fan relay ON at 36 C and OFF at 35 C (hysteresis), MCB trip blocks the
// fans, and a frozen gateway (new timestamps, same values).
import { FAN_OFF_C, FAN_ON_C, formatWib, normalizeGatewayRaw, type GatewayTelemetry, type PanelEvent, type Reading, deriveEvents } from './contract';

/** One scenario cycle. Peaks of room 1, 2, 3 at 100, 150, 200 s; MCB trip 180 to 240 s. */
export const DEMO_CYCLE_S = 300;
/** Frozen gateway window inside each frozen cycle block (seconds into DEMO_FREEZE_PERIOD_S). */
export const DEMO_FREEZE_PERIOD_S = 1200;
export const DEMO_FREEZE_FROM_S = 900;
export const DEMO_FREEZE_TO_S = 1140;
export const DEMO_STEP_S = 5;

const PLN_OUT_FROM_S = 250;
const PLN_OUT_TO_S = 280;
// Rack 01 sensor sends 0 for a moment, like the real gateway does.
const SENSOR_OUT_FROM_S = 285;
const SENSOR_OUT_TO_S = 298;
const PEAK_S = [100, 150, 200];
const MCB_TRIP_FROM_S = 180;
const MCB_TRIP_TO_S = 240;

function noise(ts: number, salt: number): number {
  const x = Math.sin(ts * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function temperature(room: number, s: number, ts: number): number {
  const phase = PEAK_S[room] / DEMO_CYCLE_S - 0.25;
  return round1(33.6 + 3.5 * Math.sin(2 * Math.PI * (s / DEMO_CYCLE_S - phase)) + noise(ts, room) * 0.3);
}

/** Relay state with hysteresis, simulated from the start of the cycle so it stays stateless. */
function relays(sCycle: number, ts: number): [0 | 1, 0 | 1, 0 | 1] {
  const on: [0 | 1, 0 | 1, 0 | 1] = [0, 0, 0];
  const end = Math.floor(sCycle / DEMO_STEP_S) * DEMO_STEP_S;
  for (let s = 0; s <= end; s += DEMO_STEP_S) {
    for (let n = 0; n < 3; n++) {
      const t = temperature(n, s, ts - sCycle + s);
      if (t >= FAN_ON_C) on[n] = 1;
      else if (t < FAN_OFF_C) on[n] = 0;
    }
  }
  return on;
}

/** Current gateway payload: PZEM has v, i, f only; `pm` is the PLN meter (v, i only). */
function liveValues(ts: number): GatewayTelemetry {
  const sCycle = ((ts % DEMO_CYCLE_S) + DEMO_CYCLE_S) % DEMO_CYCLE_S;
  const k = relays(sCycle, ts);
  const mcb = sCycle >= MCB_TRIP_FROM_S && sCycle < MCB_TRIP_TO_S ? 0 : 1;
  const fans = mcb === 1 ? k[0] + k[1] + k[2] : 0;
  const v = round1(219.5 + noise(ts, 5) * 1.6);
  // PZEM current rises with the running fans. PZEM alarm, power and energy are no longer sent.
  const i = Math.round((0.05 + fans * 0.13 + noise(ts, 7) * 0.006) * 1000) / 1000;
  // PLN meter: same grid voltage, carries the UPS load on top of its own draw.
  // One short PLN outage per cycle: the UPS keeps the load alive.
  const outage = sCycle >= PLN_OUT_FROM_S && sCycle < PLN_OUT_TO_S;
  const pm = outage ? { v: 0, i: 0 } : { v: round1(v - 0.2 + noise(ts, 8) * 0.4), i: Math.round((i * 1.15 + noise(ts, 9) * 0.008) * 1000) / 1000 };
  const sensorOut = sCycle >= SENSOR_OUT_FROM_S && sCycle < SENSOR_OUT_TO_S;
  const md = (n: number) => (n === 0 && sensorOut ? { temperature: 0, humidity: 0 } : {
    temperature: temperature(n, sCycle, ts),
    humidity: round1(50 + (n - 1) * 3 - (temperature(n, sCycle, ts) - 33) * 1.2 + noise(ts, 10 + n)),
  });
  return {
    timestamp: formatWib(ts),
    pzem: { v, i, f: 50 },
    pm,
    md02: { '1': md(0), '2': md(1), '3': md(2) },
    control: { k1: k[0], k2: k[1], k3: k[2] },
    mcbClosedStatus: mcb,
  };
}

/** Raw gateway payload for the given epoch second, including the frozen window. */
export function demoPayloadAt(ts: number): GatewayTelemetry {
  const block = ((ts % DEMO_FREEZE_PERIOD_S) + DEMO_FREEZE_PERIOD_S) % DEMO_FREEZE_PERIOD_S;
  if (block >= DEMO_FREEZE_FROM_S && block < DEMO_FREEZE_TO_S) {
    const frozen = liveValues(ts - (block - DEMO_FREEZE_FROM_S));
    return { ...frozen, timestamp: formatWib(ts) };
  }
  return liveValues(ts);
}

/** Normalized reading for the given epoch second (same pipeline as live data, no time window check). */
export function demoReadingAt(ts: number): Reading {
  const res = normalizeGatewayRaw(JSON.stringify(demoPayloadAt(ts)), { checkTs: false });
  if (!res.ok) throw new Error('demo payload invalid');
  return res.reading;
}

/** Events derived across [fromTs, toTs] at the demo step, oldest first. */
export function demoEvents(fromTs: number, toTs: number): PanelEvent[] {
  const out: PanelEvent[] = [];
  let prev: Reading | null = null;
  let state = null;
  for (let ts = Math.ceil(fromTs / DEMO_STEP_S) * DEMO_STEP_S; ts <= toTs; ts += DEMO_STEP_S) {
    const cur = demoReadingAt(ts);
    const d = deriveEvents(prev, cur, state);
    out.push(...d.events);
    state = d.state;
    prev = cur;
  }
  return out;
}
