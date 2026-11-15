// Pure live-state logic: ordered telemetry buffer, event merge, status handling, online classification.
import { EVENT_SEVERITY, type DeviceEvent, type EventSeverity, type Status, type StoredEvent, type Telemetry } from './contract';

/** Data older than this (by arrival of the newest sample) counts as stale: 5 telemetry intervals. */
export const STALE_AFTER_S = 10;
/** How much telemetry history (by ts) the browser keeps. */
export const LIVE_BUFFER_SPAN_S = 3600;
export const LIVE_BUFFER_MAX = 2000;
export const EVENT_BUFFER_MAX = 300;
/** Battery current below this magnitude is treated as idle (sensor noise). */
export const BATTERY_IDLE_A = 0.02;
/** Samples with ts further ahead of the browser clock than this are dropped (same limit as Apps Script TS_IN_FUTURE). */
export const FUTURE_TS_TOLERANCE_S = 60;
/** Distinct device_ids remembered for the multi-device warning. */
export const SEEN_DEVICES_MAX = 10;

export type BrokerState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'error';

export interface LiveStats {
  received: number;
  rejected: number;
  duplicate: number;
  outOfOrder: number;
  ignored: number;
  /** Dropped because ts is more than FUTURE_TS_TOLERANCE_S ahead of the browser clock. */
  future: number;
}

export interface LiveState {
  /** Device the dashboard follows (configured, or first one seen). */
  deviceId: string | null;
  /** True when deviceId came from NEXT_PUBLIC_DEVICE_ID. */
  deviceConfigured: boolean;
  /** Distinct device_ids seen on the prefix (bounded), in order of first appearance. */
  seenDevices: string[];
  /** Sorted ascending by ts, deduplicated by boot_id and seq. */
  telemetry: Telemetry[];
  /** Sample with the greatest ts; late or replayed samples never replace it. */
  latest: Telemetry | null;
  /** Browser clock (ms) when `latest` last advanced. Robust to device clock skew. */
  latestAdvancedAtMs: number | null;
  /** Live events, newest first. */
  events: StoredEvent[];
  status: Status | null;
  statusReceivedAtMs: number | null;
  broker: BrokerState;
  stats: LiveStats;
}

export function initialLiveState(deviceId: string | null = null): LiveState {
  return {
    deviceId,
    deviceConfigured: deviceId !== null,
    seenDevices: [],
    telemetry: [],
    latest: null,
    latestAdvancedAtMs: null,
    events: [],
    status: null,
    statusReceivedAtMs: null,
    broker: 'idle',
    stats: { received: 0, rejected: 0, duplicate: 0, outOfOrder: 0, ignored: 0, future: 0 },
  };
}

export type LiveAction =
  | { type: 'telemetry'; msg: Telemetry; nowMs: number }
  | { type: 'event'; msg: DeviceEvent; nowMs: number }
  | { type: 'status'; msg: Status; nowMs: number }
  | { type: 'rejected' }
  | { type: 'broker'; state: BrokerState }
  | { type: 'reset'; deviceId: string | null };

function sameSample(a: Telemetry, b: Telemetry): boolean {
  return a.boot_id === b.boot_id && a.seq === b.seq;
}

/** Compare by ts, then seq within the same boot. */
function compareTelemetry(a: Telemetry, b: Telemetry): number {
  if (a.ts !== b.ts) return a.ts - b.ts;
  return a.boot_id === b.boot_id ? a.seq - b.seq : 0;
}

/**
 * Inserts a sample into an ascending buffer. Handles duplicates (QoS redelivery, replay)
 * and out-of-order arrival (firmware buffer flush after WiFi loss).
 */
export function insertTelemetry(
  buffer: readonly Telemetry[],
  msg: Telemetry,
  { spanS = LIVE_BUFFER_SPAN_S, max = LIVE_BUFFER_MAX } = {},
): { buffer: Telemetry[]; duplicate: boolean; outOfOrder: boolean } {
  // Scan from the end: the common case is append.
  let idx = buffer.length;
  while (idx > 0 && compareTelemetry(buffer[idx - 1], msg) > 0) idx--;
  for (let k = idx - 1; k >= 0 && buffer[k].ts === msg.ts; k--) {
    if (sameSample(buffer[k], msg)) return { buffer: buffer as Telemetry[], duplicate: true, outOfOrder: false };
  }
  for (let k = idx; k < buffer.length && buffer[k].ts === msg.ts; k++) {
    if (sameSample(buffer[k], msg)) return { buffer: buffer as Telemetry[], duplicate: true, outOfOrder: false };
  }
  const outOfOrder = idx < buffer.length;
  const next = buffer.slice(0, idx);
  next.push(msg);
  for (let k = idx; k < buffer.length; k++) next.push(buffer[k]);

  const newestTs = next[next.length - 1].ts;
  let start = 0;
  while (start < next.length && next[start].ts < newestTs - spanS) start++;
  start = Math.max(start, next.length - max);
  return { buffer: start > 0 ? next.slice(start) : next, duplicate: false, outOfOrder };
}

export function eventKey(e: Pick<DeviceEvent, 'device_id' | 'boot_id' | 'seq'>): string {
  return `${e.device_id}|${e.boot_id}|${e.seq}`;
}

export function toStoredEvent(e: DeviceEvent, receivedAtS: number): StoredEvent {
  return { ...e, severity: EVENT_SEVERITY[e.type], received_at: receivedAtS };
}

/** Merges event lists, dedups by device|boot|seq, sorts newest first (ts desc, seq desc). */
export function mergeEvents(
  ...lists: ReadonlyArray<readonly StoredEvent[]>
): StoredEvent[] {
  const map = new Map<string, StoredEvent>();
  for (const list of lists) {
    for (const e of list) {
      const key = eventKey(e);
      if (!map.has(key)) map.set(key, e);
    }
  }
  return [...map.values()].sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : b.seq - a.seq));
}

/** True when a sample claims a time too far ahead of the browser clock (spoofed or broken clock). */
export function isFutureTs(ts: number | undefined, nowMs: number, toleranceS = FUTURE_TS_TOLERANCE_S): boolean {
  return ts !== undefined && ts > nowMs / 1000 + toleranceS;
}

/** Records a device_id; returns the same array when nothing changed. */
export function noteDevice(seen: readonly string[], deviceId: string, max = SEEN_DEVICES_MAX): string[] {
  if (seen.includes(deviceId) || seen.length >= max) return seen as string[];
  return [...seen, deviceId];
}

/**
 * Other devices seen on the prefix while following the first one automatically.
 * Empty when NEXT_PUBLIC_DEVICE_ID is set (others are then ignored on purpose).
 */
export function otherDevices(state: Pick<LiveState, 'deviceId' | 'deviceConfigured' | 'seenDevices'>): string[] {
  if (state.deviceConfigured) return [];
  return state.seenDevices.filter((d) => d !== state.deviceId);
}

function acceptDevice(state: LiveState, deviceId: string): { ok: boolean; deviceId: string } {
  if (state.deviceId === null) return { ok: true, deviceId };
  return { ok: state.deviceId === deviceId, deviceId: state.deviceId };
}

export function liveReducer(state: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case 'reset':
      return { ...initialLiveState(action.deviceId), broker: state.broker };
    case 'broker':
      return state.broker === action.state ? state : { ...state, broker: action.state };
    case 'rejected':
      return { ...state, stats: { ...state.stats, rejected: state.stats.rejected + 1 } };
    case 'telemetry':
    case 'event':
    case 'status': {
      // Checked before the device lock so a spoofed future sample cannot pick the followed device.
      const ts = 'ts' in action.msg ? action.msg.ts : undefined;
      if (isFutureTs(ts, action.nowMs)) {
        return { ...state, stats: { ...state.stats, future: state.stats.future + 1 } };
      }
      const seenDevices = noteDevice(state.seenDevices, action.msg.device_id);
      const next = seenDevices === state.seenDevices ? state : { ...state, seenDevices };
      return reduceSample(next, action);
    }
  }
}

function reduceSample(
  state: LiveState,
  action: Extract<LiveAction, { type: 'telemetry' | 'event' | 'status' }>,
): LiveState {
  switch (action.type) {
    case 'telemetry': {
      const dev = acceptDevice(state, action.msg.device_id);
      if (!dev.ok) return { ...state, stats: { ...state.stats, ignored: state.stats.ignored + 1 } };
      const res = insertTelemetry(state.telemetry, action.msg);
      const stats = {
        ...state.stats,
        received: state.stats.received + 1,
        duplicate: state.stats.duplicate + (res.duplicate ? 1 : 0),
        outOfOrder: state.stats.outOfOrder + (res.outOfOrder ? 1 : 0),
      };
      if (res.duplicate) return { ...state, deviceId: dev.deviceId, stats };
      const advances = state.latest === null || compareTelemetry(action.msg, state.latest) > 0;
      return {
        ...state,
        deviceId: dev.deviceId,
        telemetry: res.buffer,
        latest: advances ? action.msg : state.latest,
        latestAdvancedAtMs: advances ? action.nowMs : state.latestAdvancedAtMs,
        stats,
      };
    }
    case 'event': {
      const dev = acceptDevice(state, action.msg.device_id);
      if (!dev.ok) return { ...state, stats: { ...state.stats, ignored: state.stats.ignored + 1 } };
      const stored = toStoredEvent(action.msg, Math.floor(action.nowMs / 1000));
      const events = mergeEvents(state.events, [stored]).slice(0, EVENT_BUFFER_MAX);
      return { ...state, deviceId: dev.deviceId, events };
    }
    case 'status': {
      const dev = acceptDevice(state, action.msg.device_id);
      if (!dev.ok) return { ...state, stats: { ...state.stats, ignored: state.stats.ignored + 1 } };
      const cur = state.status;
      // A late LWT from an older session must not override the online status of a newer boot.
      if (
        action.msg.state === 'offline' &&
        cur !== null &&
        cur.state === 'online' &&
        cur.boot_id !== action.msg.boot_id
      ) {
        return { ...state, deviceId: dev.deviceId, stats: { ...state.stats, ignored: state.stats.ignored + 1 } };
      }
      return { ...state, deviceId: dev.deviceId, status: action.msg, statusReceivedAtMs: action.nowMs };
    }
  }
}

export type LinkState = 'online' | 'stale' | 'offline' | 'waiting' | 'broker-down';

export interface LinkInfo {
  state: LinkState;
  label: string;
  detail: string;
  /** Seconds since the newest sample arrived; null when none. */
  ageS: number | null;
}

export interface ClassifyInput {
  broker: BrokerState;
  status: Status | null;
  statusReceivedAtMs: number | null;
  latest: Telemetry | null;
  latestAdvancedAtMs: number | null;
  nowMs: number;
  staleAfterS?: number;
}

/** Combines broker link, retained status/LWT, and data age into one indicator. */
export function classifyLink(input: ClassifyInput): LinkInfo {
  const staleAfter = input.staleAfterS ?? STALE_AFTER_S;
  const ageS =
    input.latestAdvancedAtMs === null ? null : Math.max(0, (input.nowMs - input.latestAdvancedAtMs) / 1000);
  const fresh = ageS !== null && ageS <= staleAfter;

  if (input.broker !== 'connected') {
    const detail =
      input.broker === 'connecting' || input.broker === 'idle'
        ? 'Menghubungkan ke broker MQTT'
        : 'Koneksi ke broker terputus, mencoba lagi';
    return { state: 'broker-down', label: 'Broker terputus', detail, ageS };
  }

  const st = input.status;
  if (st !== null && st.state === 'offline') {
    // Fresh data that arrived after the LWT, or from a newer boot, means the device is back.
    const newerData =
      fresh &&
      input.latest !== null &&
      (input.latest.boot_id !== st.boot_id ||
        (input.statusReceivedAtMs !== null &&
          input.latestAdvancedAtMs !== null &&
          input.latestAdvancedAtMs > input.statusReceivedAtMs));
    if (!newerData) {
      return { state: 'offline', label: 'Perangkat offline', detail: 'Status LWT offline diterima dari broker', ageS };
    }
  }

  if (fresh) return { state: 'online', label: 'Online', detail: 'Data live diterima', ageS };
  if (input.latest !== null) {
    return { state: 'stale', label: 'Data basi', detail: `Tidak ada data baru lebih dari ${staleAfter} detik`, ageS };
  }
  return {
    state: 'waiting',
    label: 'Menunggu data',
    detail: st?.state === 'online' ? 'Perangkat online, menunggu telemetry' : 'Belum ada pesan dari perangkat',
    ageS,
  };
}

export type BatteryFlow = 'charging' | 'discharging' | 'idle';

export function batteryFlow(currentA: number, idleA = BATTERY_IDLE_A): BatteryFlow {
  if (currentA > idleA) return 'charging';
  if (currentA < -idleA) return 'discharging';
  return 'idle';
}

export interface ActiveAlarm {
  key: 'utility_down' | 'battery_low' | 'battery_critical';
  severity: EventSeverity;
  title: string;
  message: string;
}

/** Alarm banners from the level flags in the newest telemetry, most severe first. */
export function activeAlarms(t: Telemetry | null): ActiveAlarm[] {
  if (t === null) return [];
  const out: ActiveAlarm[] = [];
  if (t.alarms.battery_critical) {
    out.push({
      key: 'battery_critical',
      severity: 'critical',
      title: 'Baterai kritis',
      message: 'Tegangan baterai di bawah 11,0 V saat mengosongkan. Kurangi beban atau pulihkan PLN.',
    });
  }
  if (t.alarms.battery_low) {
    out.push({
      key: 'battery_low',
      severity: 'warning',
      title: 'Baterai lemah',
      message: 'SOC di bawah atau sama dengan 60 % atau tegangan di bawah 11,5 V saat mengosongkan.',
    });
  }
  if (t.alarms.utility_down) {
    out.push({
      key: 'utility_down',
      severity: 'warning',
      title: 'PLN padam',
      message: 'Sumber utility tidak tersedia. Beban disuplai baterai.',
    });
  }
  return out;
}
