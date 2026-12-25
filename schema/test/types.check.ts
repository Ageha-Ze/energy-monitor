// Cek keselarasan tipe dan schema: tsc memastikan daftar kunci persis keyof tipe,
// contract.test.js memastikan daftar yang sama sama dengan properti schema.
import type {
  ApiErrorCode, RouteErrorCode, EventType, GatewayPzem, GatewayMd02Sensor, GatewayControl,
  Reading, Reading1m, PanelEvent, GatewayPm,
} from '../types.ts';

type KeySet<T> = Record<keyof T, true>;

export const PZEM_KEYS: KeySet<GatewayPzem> = { v: true, i: true, p: true, e_wh: true, e_kwh: true, f: true, pf: true, alarm: true };
export const PM_KEYS: KeySet<GatewayPm> = { v: true, i: true, f: true };
export const MD02_KEYS: KeySet<GatewayMd02Sensor> = { temperature: true, humidity: true };
export const CONTROL_KEYS: KeySet<GatewayControl> = { k1: true, k2: true, k3: true, k4: true };
export const READING_KEYS: KeySet<Reading> = {
  ts: true, ts_wib: true, v: true, i: true, p: true, e_wh: true, f: true, pf: true, pzem_alarm: true,
  t1: true, h1: true, t2: true, h2: true, t3: true, h3: true, k1: true, k2: true, k3: true, mcb: true,
  fan1: true, fan2: true, fan3: true, extra: true, pm_v: true, pm_i: true, pm_f: true,
};
export const READING_1M_KEYS: KeySet<Reading1m> = {
  ts: true, ts_wib: true, count: true, v_avg: true, i_avg: true, p_avg: true, e_wh_last: true, f_avg: true,
  pf_avg: true, pzem_alarm_max: true, t1_avg: true, t1_min: true, t1_max: true, h1_avg: true,
  t2_avg: true, t2_min: true, t2_max: true, h2_avg: true, t3_avg: true, t3_min: true, t3_max: true, h3_avg: true,
  k1_last: true, k2_last: true, k3_last: true, mcb_last: true, mcb_min: true, fan1_last: true, fan2_last: true, fan3_last: true,
  pm_v_avg: true, pm_i_avg: true, pm_f_avg: true,
};
export const EVENT_KEYS: KeySet<PanelEvent> = { ts: true, ts_wib: true, type: true, room: true, severity: true, detail: true };
export const EVENT_TYPE_SET: Record<EventType, true> = {
  mcb_trip: true, mcb_restored: true, fan_on: true, fan_off: true, fan_blocked: true, fan_blocked_cleared: true,
  room_hot: true, room_hot_cleared: true, pzem_alarm: true, pzem_alarm_cleared: true, pln_down: true, pln_restored: true,
  sensor_fault: true, sensor_restored: true,
};
export const API_ERROR_CODE_SET: Record<ApiErrorCode, true> = {
  UNAUTHORIZED: true, BAD_REQUEST: true, PAYLOAD_TOO_LARGE: true, INVALID_ACTION: true,
  INVALID_PARAM: true, RANGE_TOO_LARGE: true, LOCK_TIMEOUT: true, INTERNAL: true,
};
export const ROUTE_ERROR_CODE_SET: Record<RouteErrorCode, true> = { ...API_ERROR_CODE_SET, UPSTREAM_UNAVAILABLE: true };
