// Energy monitor data contract v1 (package 1.0.1). Must stay aligned with the *.schema.json files.
// Units: V, A, W, Wh, minutes, dBm, seconds. Epoch timestamps are integer seconds (UTC).

export type SchemaVersion = 1;
export type EpochSeconds = number;
export type ActiveSource = 'utility' | 'battery';
export type LoadLevel = 1 | 2;

export interface UtilityReading {
  /** V, 0..26 */
  v: number;
  /** A, -0.1..3.2 (small negative = sensor offset) */
  i: number;
  /** W, -5..85 */
  p: number;
}

export interface BatteryReading {
  /** V, 0..20 */
  v: number;
  /** A, -3.2..3.2. Positive = charging, negative = discharging. */
  i: number;
  /** W, -70..70. Same sign convention as i. */
  p: number;
}

export interface Alarms {
  utility_down: boolean;
  battery_low: boolean;
  battery_critical: boolean;
}

/** Topic {TOPIC_PREFIX}/telemetry, every 2 s, QoS 0, not retained. */
export interface Telemetry {
  schema_version: SchemaVersion;
  ts: EpochSeconds;
  /** ^[a-z][a-z0-9-]{2,31}$ */
  device_id: string;
  /** ^[0-9a-f]{8}$, random per boot */
  boot_id: string;
  /** Telemetry counter, 0 at boot, uint32 */
  seq: number;
  utility: UtilityReading;
  battery: BatteryReading;
  /** W, 0..85 */
  load_p: number;
  active_source: ActiveSource;
  load_level: LoadLevel;
  /** %, 0..100 */
  soc_pct: number;
  /** Wh, 0..84 */
  energy_wh_remaining: number;
  /** minutes, 0..10080, null when load_p < 0.5 W */
  runtime_min_est: number | null;
  alarms: Alarms;
  /** dBm, -127..0, integer */
  rssi: number;
  /** s, integer */
  uptime_s: number;
}

export type EventType =
  | 'boot'
  | 'ats_transfer'
  | 'utility_down'
  | 'utility_restored'
  | 'battery_low'
  | 'battery_low_cleared'
  | 'battery_critical'
  | 'battery_critical_cleared';

export type EventSeverity = 'info' | 'warning' | 'critical';

export interface EventSnapshot {
  utility_v: number;
  battery_v: number;
  battery_i: number;
  load_p: number;
  soc_pct: number;
  /** Source after the event took effect */
  active_source: ActiveSource;
}

/** Topic {TOPIC_PREFIX}/event, published QoS 0 (PubSubClient), not retained. Also mirrored by telemetry alarms. */
export interface DeviceEvent {
  schema_version: SchemaVersion;
  ts: EpochSeconds;
  device_id: string;
  boot_id: string;
  /** Event counter (separate from telemetry), 0 at boot */
  seq: number;
  type: EventType;
  /** Max 120 chars, no control chars, may be empty. Do not parse. */
  detail: string;
  snapshot: EventSnapshot;
}

export interface StatusOnline {
  schema_version: SchemaVersion;
  state: 'online';
  device_id: string;
  boot_id: string;
  /** Time of MQTT connect. Retained, can be old. */
  ts: EpochSeconds;
  /** semver, e.g. 1.0.0 or 1.0.0-sim */
  fw_version: string;
}

/** LWT payload: static, therefore no ts. */
export interface StatusOffline {
  schema_version: SchemaVersion;
  state: 'offline';
  device_id: string;
  boot_id: string;
}

/** Topic {TOPIC_PREFIX}/status, retained. Online published QoS 0, offline LWT QoS 1. */
export type Status = StatusOnline | StatusOffline;

export type MessageKind = 'telemetry' | 'event' | 'status';
export type ValidationKind = MessageKind | 'post-body';

/** Codes produced by the contract validator (bridge side). */
export type ValidationErrorCode =
  | 'INVALID_JSON'
  | 'PAYLOAD_TOO_LARGE'
  | 'SCHEMA_INVALID'
  | 'UNSUPPORTED_SCHEMA_VERSION'
  | 'TS_TOO_OLD'
  | 'TS_IN_FUTURE';

// ---------------------------------------------------------------------------
// Apps Script API (see docs/data-contract.md)
// ---------------------------------------------------------------------------

export interface PostBody {
  /** Server-only secret */
  token: string;
  /** max 500 */
  readings: Telemetry[];
  /** max 100 */
  events: DeviceEvent[];
}

export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'BAD_REQUEST'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_ACTION'
  | 'INVALID_PARAM'
  | 'RANGE_TOO_LARGE'
  | 'LOCK_TIMEOUT'
  | 'INTERNAL';

/**
 * Codes returned by the web route handlers: every Apps Script code plus UPSTREAM_UNAVAILABLE
 * (Apps Script unreachable, timeout, HTTP 5xx or 429). Apps Script itself never returns it.
 */
export type RouteErrorCode = ApiErrorCode | 'UPSTREAM_UNAVAILABLE';

/** Per-item rejection codes inside a successful doPost response. */
export type ItemRejectCode = 'SCHEMA_INVALID' | 'UNSUPPORTED_SCHEMA_VERSION' | 'TS_IN_FUTURE';

export interface ApiMeta {
  schema_version: SchemaVersion;
  /** Apps Script time, epoch seconds */
  server_ts: EpochSeconds;
  /** true when served from CacheService */
  cached: boolean;
}

export interface ApiSuccess<T> {
  ok: true;
  data: T;
  meta: ApiMeta;
}

export interface ApiError {
  ok: false;
  error: {
    code: ApiErrorCode;
    message: string;
    retryable: boolean;
  };
  meta: ApiMeta;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

/** Error envelope of the web route handlers (same shape, wider code set, real HTTP status). */
export interface RouteError {
  ok: false;
  error: {
    code: RouteErrorCode;
    message: string;
    retryable: boolean;
  };
  meta: ApiMeta;
}

export interface ItemCounts {
  received: number;
  accepted: number;
  duplicate: number;
  rejected: number;
}

export interface RejectedItem {
  kind: 'reading' | 'event';
  /** Index in the request array */
  index: number;
  code: ItemRejectCode;
  message: string;
}

export interface PostResult {
  readings: ItemCounts;
  events: ItemCounts;
  /** Max 50 entries; counts are authoritative */
  rejected_items: RejectedItem[];
}

export type Downsample = 'auto' | 'raw' | '1m' | '5m' | '15m' | '1h';
export type ResolvedDownsample = Exclude<Downsample, 'auto'>;

/** action=latest */
export interface LatestResult {
  reading: Telemetry | null;
  /** Epoch seconds when Apps Script stored the reading; null when reading is null */
  received_at: EpochSeconds | null;
}

/** One chart point. For raw, n = 1 and values are the original reading. */
export interface RangePoint {
  /** Bucket start (raw: reading ts) */
  ts: EpochSeconds;
  /** Number of raw readings in the bucket */
  n: number;
  utility: UtilityReading;
  battery: BatteryReading;
  load_p: number;
  soc_pct: number;
  energy_wh_remaining: number;
  runtime_min_est: number | null;
  /** Source of the last reading in the bucket */
  active_source: ActiveSource;
  /** Max level in the bucket */
  load_level: LoadLevel;
  /** true if any reading in the bucket had the alarm */
  alarms: Alarms;
  /** dBm, rounded average */
  rssi: number;
}

/** action=range */
export interface RangeResult {
  device_id: string | null;
  /** Effective bounds: aligned outward to bucket_s for bucketed resolutions, as requested for raw */
  from: EpochSeconds;
  to: EpochSeconds;
  downsample: ResolvedDownsample;
  /** 0 for raw */
  bucket_s: number;
  points: RangePoint[];
  /**
   * Present only when from < available_from: data older than this (approximate, epoch seconds)
   * is outside retention for this resolution (raw: RAW_RETENTION_DAYS, bucketed: archived
   * readings_1m). Points before it may be missing. Clients must tolerate absence.
   */
  available_from?: EpochSeconds;
}

export interface StoredEvent extends DeviceEvent {
  severity: EventSeverity;
  received_at: EpochSeconds;
}

/** action=events */
export interface EventsResult {
  events: StoredEvent[];
  has_more: boolean;
}

/** action=export_csv */
export interface ExportCsvResult {
  filename: string;
  content_type: 'text/csv';
  rows: number;
  csv: string;
}
