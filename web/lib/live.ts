// Pure live-state logic: normalize + dedup + order buffer, live events, link status, frozen detection, stats.
import {
  FROZEN_MIN_SPAN_S,
  HOT_OFF_C,
  PLN_MIN_V,
  STALE_AFTER_S,
  deriveEvents,
  isFrozen,
  isSensorBad,
  normalizeGatewayRaw,
  type EventState,
  type Reading,
  type StoredEvent,
} from './contract';

export { STALE_AFTER_S };
/** How much live history (by ts, seconds) the browser keeps for sparklines. */
export const LIVE_BUFFER_SPAN_S = 1800;
export const LIVE_BUFFER_MAX = 600;
export const EVENT_BUFFER_MAX = 800;
/** Alarm history shown on the Alarm page, and how far back stored events are loaded. */
export const EVENT_SPAN_S = 24 * 3600;
export const RAW_PREVIEW_MAX = 4096;

export type BrokerState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'error';

export interface InvalidInfo {
  code: string;
  message: string;
  atMs: number;
}

export interface LiveStats {
  /** Every message from the broker, valid or not (silent backfill excluded). */
  received: number;
  /** Valid and new. */
  accepted: number;
  duplicate: number;
  /** Accepted but older than the newest reading. */
  outOfOrder: number;
  invalid: number;
  invalidByCode: Record<string, number>;
  lastInvalid: InvalidInfo | null;
  intervalCount: number;
  intervalSumMs: number;
  intervalMaxMs: number;
}

export interface LiveState {
  broker: BrokerState;
  /** Ascending by ts, deduplicated by ts_wib. */
  readings: Reading[];
  /** Reading with the greatest ts; late readings never replace it. */
  latest: Reading | null;
  /** Browser clock (ms) when `latest` last advanced. Robust to gateway clock skew. */
  latestAdvancedAtMs: number | null;
  /** Browser clock of the previous new reading, for interval stats. */
  lastArrivalMs: number | null;
  /** Stored events of the last 24 hours plus the live ones, newest first. */
  events: StoredEvent[];
  /** Loading state of the stored events. */
  history: 'loading' | 'ready' | 'failed';
  eventState: EventState | null;
  lastRaw: { text: string; truncated: boolean; atMs: number } | null;
  stats: LiveStats;
}

export function initialStats(): LiveStats {
  return {
    received: 0,
    accepted: 0,
    duplicate: 0,
    outOfOrder: 0,
    invalid: 0,
    invalidByCode: {},
    lastInvalid: null,
    intervalCount: 0,
    intervalSumMs: 0,
    intervalMaxMs: 0,
  };
}

export function initialLiveState(): LiveState {
  return {
    broker: 'idle',
    readings: [],
    latest: null,
    latestAdvancedAtMs: null,
    lastArrivalMs: null,
    events: [],
    history: 'loading',
    eventState: null,
    lastRaw: null,
    stats: initialStats(),
  };
}

export type LiveAction =
  | { type: 'message'; raw: string; nowMs: number; /** Backfill: no counters, no interval stats. */ silent?: boolean }
  | { type: 'broker'; state: BrokerState }
  /** Stored events from the server, or null when they could not be loaded. */
  | { type: 'history'; events: readonly StoredEvent[] | null }
  | { type: 'reset' };

/** Key shared by live and stored events. */
export function eventKey(e: { ts_wib: string; type: string; room: number | null }): string {
  return `${e.ts_wib}|${e.type}|${e.room ?? ''}`;
}

/** Merges event lists, dedups by eventKey, newest first (stable for equal ts). */
export function mergeEvents(...lists: ReadonlyArray<readonly StoredEvent[]>): StoredEvent[] {
  const map = new Map<string, StoredEvent>();
  for (const list of lists) for (const e of list) if (!map.has(eventKey(e))) map.set(eventKey(e), e);
  return [...map.values()].sort((a, b) => b.ts - a.ts);
}

/**
 * Inserts a reading into an ascending buffer, deduplicating by ts_wib.
 * Handles out-of-order arrival and trims by time span and size.
 */
export function insertReading(
  buffer: readonly Reading[],
  r: Reading,
  { spanS = LIVE_BUFFER_SPAN_S, max = LIVE_BUFFER_MAX } = {},
): { buffer: Reading[]; duplicate: boolean; outOfOrder: boolean } {
  let idx = buffer.length;
  while (idx > 0 && buffer[idx - 1].ts > r.ts) idx--;
  for (let k = idx - 1; k >= 0 && buffer[k].ts === r.ts; k--) {
    if (buffer[k].ts_wib === r.ts_wib) return { buffer: buffer as Reading[], duplicate: true, outOfOrder: false };
  }
  const outOfOrder = idx < buffer.length;
  const next = buffer.slice(0, idx);
  next.push(r);
  for (let k = idx; k < buffer.length; k++) next.push(buffer[k]);

  const newest = next[next.length - 1].ts;
  let start = 0;
  while (start < next.length && next[start].ts < newest - spanS) start++;
  start = Math.max(start, next.length - max);
  return { buffer: start > 0 ? next.slice(start) : next, duplicate: false, outOfOrder };
}

/**
 * Racks whose alarm is still open in the event log: raised, and since then never seen below HOT_OFF_C with the fan off.
 * Without this, a page opened while the rack cools down (35 to 36 C, fan off) would show it as normal.
 */
export function openHotRooms(events: readonly StoredEvent[], readings: readonly Reading[]): boolean[] {
  return ([1, 2, 3] as const).map((n) => {
    const last = events.find((e) => e.room === n && (e.type === 'room_hot' || e.type === 'room_hot_cleared'));
    if (last?.type !== 'room_hot') return false;
    return !readings.some((r) => {
      const t = r[`t${n}`];
      return r.ts > last.ts && r[`fan${n}`] !== 1 && t !== null && !isSensorBad(t) && t < HOT_OFF_C;
    });
  });
}

/** True when the log ends with a PLN outage and no reading since then shows the voltage back. */
export function openPlnOutage(events: readonly StoredEvent[], readings: readonly Reading[]): boolean {
  const last = events.find((e) => e.type === 'pln_down' || e.type === 'pln_restored');
  if (last?.type !== 'pln_down') return false;
  return !readings.some((r) => r.ts > last.ts && r.pm_v !== null && r.pm_v >= PLN_MIN_V);
}

/** Event state for the first live reading, continued from the stored events. */
function seedState(events: readonly StoredEvent[]): EventState {
  const seed: EventState = { hot: openHotRooms(events, []) as EventState['hot'] };
  if (openPlnOutage(events, [])) seed.pln_down = true;
  return seed;
}

export function liveReducer(state: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case 'reset':
      return { ...initialLiveState(), broker: state.broker };
    case 'broker':
      if (state.broker === action.state) return state;
      // A broker outage is not a gateway gap: do not count it in interval stats.
      return { ...state, broker: action.state, lastArrivalMs: action.state === 'connected' ? state.lastArrivalMs : null };
    case 'history': {
      if (action.events === null) return state.history === 'ready' ? state : { ...state, history: 'failed' };
      const events = mergeEvents(state.events, action.events).slice(0, EVENT_BUFFER_MAX);
      if (state.eventState === null) return { ...state, events, history: 'ready' };
      const open = openHotRooms(events, state.readings);
      const hot = state.eventState.hot.map((h, i) => h || open[i]) as EventState['hot'];
      const eventState: EventState = { ...state.eventState, hot };
      if (openPlnOutage(events, state.readings)) eventState.pln_down = true;
      return { ...state, events, history: 'ready', eventState };
    }
    case 'message':
      return reduceMessage(state, action);
  }
}

function reduceMessage(state: LiveState, action: Extract<LiveAction, { type: 'message' }>): LiveState {
  const { raw, nowMs, silent = false } = action;
  let stats: LiveStats = silent ? state.stats : { ...state.stats, received: state.stats.received + 1 };
  const lastRaw = silent
    ? state.lastRaw
    : { text: raw.slice(0, RAW_PREVIEW_MAX), truncated: raw.length > RAW_PREVIEW_MAX, atMs: nowMs };

  const res = normalizeGatewayRaw(raw, { nowS: nowMs / 1000 });
  if (!res.ok) {
    const first = res.errors[0];
    stats = {
      ...stats,
      invalid: stats.invalid + 1,
      invalidByCode: { ...stats.invalidByCode, [res.code]: (stats.invalidByCode[res.code] ?? 0) + 1 },
      lastInvalid: { code: res.code, message: first ? `${first.path} ${first.message}`.trim() : res.code, atMs: nowMs },
    };
    return { ...state, stats, lastRaw };
  }

  const reading = res.reading;
  const ins = insertReading(state.readings, reading);
  if (ins.duplicate) {
    return { ...state, stats: { ...stats, duplicate: stats.duplicate + 1 }, lastRaw };
  }

  const advances = state.latest === null || reading.ts > state.latest.ts;
  let events = state.events;
  let eventState = state.eventState;
  if (advances) {
    // First reading after the stored events: continue the alarms that are still open there.
    const seed = state.eventState ?? (state.history === 'ready' ? seedState(state.events) : null);
    const d = deriveEvents(state.latest, reading, seed);
    eventState = d.state;
    if (d.events.length > 0) {
      const stored: StoredEvent[] = d.events.map((e) => ({ ...e, received_at: Math.floor(nowMs / 1000) }));
      events = mergeEvents(stored, state.events).filter((e) => e.ts >= reading.ts - EVENT_SPAN_S).slice(0, EVENT_BUFFER_MAX);
    }
  }

  stats = { ...stats, accepted: stats.accepted + 1, outOfOrder: stats.outOfOrder + (advances ? 0 : 1) };
  let lastArrivalMs = state.lastArrivalMs;
  if (!silent) {
    if (lastArrivalMs !== null) {
      const gap = Math.max(0, nowMs - lastArrivalMs);
      stats = {
        ...stats,
        intervalCount: stats.intervalCount + 1,
        intervalSumMs: stats.intervalSumMs + gap,
        intervalMaxMs: Math.max(stats.intervalMaxMs, gap),
      };
    }
    lastArrivalMs = nowMs;
  }

  return {
    ...state,
    readings: ins.buffer,
    latest: advances ? reading : state.latest,
    latestAdvancedAtMs: advances ? nowMs : state.latestAdvancedAtMs,
    lastArrivalMs,
    events,
    eventState,
    lastRaw,
    stats,
  };
}

/** Average and maximum seconds between new readings (null before two readings). */
export function intervalStats(stats: LiveStats): { avgS: number | null; maxS: number | null } {
  if (stats.intervalCount === 0) return { avgS: null, maxS: null };
  return { avgS: stats.intervalSumMs / stats.intervalCount / 1000, maxS: stats.intervalMaxMs / 1000 };
}

/**
 * Frozen gateway: all measurements identical over the latest FROZEN_MIN_SPAN_S seconds.
 * The window is the readings inside that span plus the last one just before it, so gaps do not hide a freeze.
 */
export function detectFrozen(readings: readonly Reading[], minSpanS = FROZEN_MIN_SPAN_S): boolean {
  if (readings.length < 2) return false;
  const newest = readings[readings.length - 1].ts;
  const cut = newest - minSpanS;
  let start = readings.length - 1;
  while (start > 0 && readings[start].ts > cut) start--;
  return isFrozen(readings.slice(start), minSpanS);
}

export type LinkState = 'online' | 'frozen' | 'offline' | 'waiting' | 'broker-down';

export interface LinkInfo {
  state: LinkState;
  label: string;
  detail: string;
  /** Seconds since the newest reading arrived; null when none. */
  ageS: number | null;
}

export interface ClassifyInput {
  broker: BrokerState;
  latestAdvancedAtMs: number | null;
  nowMs: number;
  frozen?: boolean;
  staleAfterS?: number;
}

/** Combines broker link, data age, and frozen detection into one indicator. */
export function classifyLink(input: ClassifyInput): LinkInfo {
  const staleAfter = input.staleAfterS ?? STALE_AFTER_S;
  const ageS = input.latestAdvancedAtMs === null ? null : Math.max(0, (input.nowMs - input.latestAdvancedAtMs) / 1000);

  if (input.broker !== 'connected') {
    if (input.broker === 'idle' || input.broker === 'connecting') {
      return { state: 'broker-down', label: 'Menghubungkan', detail: 'Menghubungkan ke broker', ageS };
    }
    return { state: 'broker-down', label: 'Broker terputus', detail: 'Broker terputus', ageS };
  }
  if (ageS === null) {
    return { state: 'waiting', label: 'Menunggu data', detail: 'Belum ada pesan', ageS };
  }
  if (ageS > staleAfter) {
    return { state: 'offline', label: 'Gateway offline', detail: `Tidak ada pesan ${staleAfter} detik`, ageS };
  }
  if (input.frozen) {
    return { state: 'frozen', label: 'Tidak update', detail: 'Angka sama 2 menit', ageS };
  }
  return { state: 'online', label: 'Online', detail: 'Data masuk', ageS };
}
