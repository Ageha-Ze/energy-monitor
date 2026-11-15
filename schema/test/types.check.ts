// Compile-time alignment checks between types.ts and the JSON Schemas.
// tsc verifies each key list is exactly keyof the type; contract.test.js verifies
// the same lists equal the schema properties at runtime (Node 22 strips types).
import type {
  Alarms,
  ApiErrorCode,
  RouteErrorCode,
  BatteryReading,
  DeviceEvent,
  EventSnapshot,
  EventType,
  StatusOffline,
  StatusOnline,
  Telemetry,
  UtilityReading,
} from '../types.ts';

type KeySet<T> = Record<keyof T, true>;

export const TELEMETRY_KEYS: KeySet<Telemetry> = {
  schema_version: true, ts: true, device_id: true, boot_id: true, seq: true,
  utility: true, battery: true, load_p: true, active_source: true, load_level: true,
  soc_pct: true, energy_wh_remaining: true, runtime_min_est: true, alarms: true,
  rssi: true, uptime_s: true,
};
export const UTILITY_KEYS: KeySet<UtilityReading> = { v: true, i: true, p: true };
export const BATTERY_KEYS: KeySet<BatteryReading> = { v: true, i: true, p: true };
export const ALARM_KEYS: KeySet<Alarms> = { utility_down: true, battery_low: true, battery_critical: true };
export const EVENT_KEYS: KeySet<DeviceEvent> = {
  schema_version: true, ts: true, device_id: true, boot_id: true, seq: true,
  type: true, detail: true, snapshot: true,
};
export const SNAPSHOT_KEYS: KeySet<EventSnapshot> = {
  utility_v: true, battery_v: true, battery_i: true, load_p: true, soc_pct: true, active_source: true,
};
export const STATUS_ONLINE_KEYS: KeySet<StatusOnline> = {
  schema_version: true, state: true, device_id: true, boot_id: true, ts: true, fw_version: true,
};
export const STATUS_OFFLINE_KEYS: KeySet<StatusOffline> = {
  schema_version: true, state: true, device_id: true, boot_id: true,
};
export const EVENT_TYPE_SET: Record<EventType, true> = {
  boot: true, ats_transfer: true, utility_down: true, utility_restored: true,
  battery_low: true, battery_low_cleared: true, battery_critical: true, battery_critical_cleared: true,
};

// Sample values must type-check.
export const sampleTelemetry: Telemetry = {
  schema_version: 1, ts: 1794707996, device_id: 'em-proto-01', boot_id: '3fa92c10', seq: 1520,
  utility: { v: 12.08, i: 1.012, p: 12.23 }, battery: { v: 13.62, i: 0.214, p: 2.91 },
  load_p: 12.23, active_source: 'utility', load_level: 1, soc_pct: 96.4,
  energy_wh_remaining: 38.98, runtime_min_est: null,
  alarms: { utility_down: false, battery_low: false, battery_critical: false },
  rssi: -61, uptime_s: 3042,
};

export const API_ERROR_CODE_SET: Record<ApiErrorCode, true> = {
  UNAUTHORIZED: true, BAD_REQUEST: true, PAYLOAD_TOO_LARGE: true, INVALID_ACTION: true,
  INVALID_PARAM: true, RANGE_TOO_LARGE: true, LOCK_TIMEOUT: true, INTERNAL: true,
};
export const ROUTE_ERROR_CODE_SET: Record<RouteErrorCode, true> = {
  ...API_ERROR_CODE_SET, UPSTREAM_UNAVAILABLE: true,
};
