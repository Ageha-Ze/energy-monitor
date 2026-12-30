// Tipe kontrak v2. Selaras dengan *.schema.json (dicek test/types.check.ts dan contract.test.js).

export type EpochSeconds = number;
export type Bit = 0 | 1;
export type Nullable<T> = T | null;

/** Payload mentah gateway. Properti tingkat atas tak dikenal diizinkan. */
export interface GatewayPzem {
  v?: Nullable<number>;
  i?: Nullable<number>;
  p?: Nullable<number>;
  e_wh?: Nullable<number>;
  e_kwh?: Nullable<number>;
  f?: Nullable<number>;
  pf?: Nullable<number>;
  alarm?: Nullable<Bit>;
}
/** Power meter PLN. */
export interface GatewayPm {
  v?: Nullable<number>;
  i?: Nullable<number>;
  f?: Nullable<number>;
}
export interface GatewayMd02Sensor {
  temperature: Nullable<number>;
  humidity: Nullable<number>;
}
export interface GatewayControl {
  k1: Bit;
  k2: Bit;
  k3: Bit;
  k4?: Bit;
}
export interface GatewayTelemetry {
  /** YYYY-MM-DD HH:mm:ss, WIB */
  timestamp: string;
  pzem: GatewayPzem;
  pm?: GatewayPm;
  md02: { '1': GatewayMd02Sensor; '2': GatewayMd02Sensor; '3': GatewayMd02Sensor };
  control: GatewayControl;
  mcbClosedStatus: Bit | boolean;
  [unknown: string]: unknown;
}

/** Satu pengukuran ternormalisasi (baris sheet readings tanpa received_at). */
export interface Reading {
  ts: EpochSeconds;
  ts_wib: string;
  v: Nullable<number>;
  i: Nullable<number>;
  p: Nullable<number>;
  e_wh: Nullable<number>;
  f: Nullable<number>;
  pf: Nullable<number>;
  pzem_alarm: Nullable<Bit>;
  t1: Nullable<number>;
  h1: Nullable<number>;
  t2: Nullable<number>;
  h2: Nullable<number>;
  t3: Nullable<number>;
  h3: Nullable<number>;
  k1: Bit;
  k2: Bit;
  k3: Bit;
  mcb: Bit;
  fan1: Bit;
  fan2: Bit;
  fan3: Bit;
  /** JSON string properti tak dikenal (tingkat atas, serta di dalam pzem, pm, md02, control), atau null */
  extra: Nullable<string>;
  /** Power meter PLN, null bila gateway tidak mengirim pm */
  pm_v: Nullable<number>;
  pm_i: Nullable<number>;
  pm_f: Nullable<number>;
}

/** Baris sheet readings. */
export interface StoredReading extends Reading {
  received_at: EpochSeconds;
}

/** Baris sheet readings_1m. */
export interface Reading1m {
  ts: EpochSeconds;
  ts_wib: string;
  count: number;
  v_avg: Nullable<number>;
  i_avg: Nullable<number>;
  p_avg: Nullable<number>;
  e_wh_last: Nullable<number>;
  f_avg: Nullable<number>;
  pf_avg: Nullable<number>;
  pzem_alarm_max: Nullable<Bit>;
  t1_avg: Nullable<number>;
  t1_min: Nullable<number>;
  t1_max: Nullable<number>;
  h1_avg: Nullable<number>;
  t2_avg: Nullable<number>;
  t2_min: Nullable<number>;
  t2_max: Nullable<number>;
  h2_avg: Nullable<number>;
  t3_avg: Nullable<number>;
  t3_min: Nullable<number>;
  t3_max: Nullable<number>;
  h3_avg: Nullable<number>;
  k1_last: Bit;
  k2_last: Bit;
  k3_last: Bit;
  mcb_last: Bit;
  mcb_min: Bit;
  fan1_last: Bit;
  fan2_last: Bit;
  fan3_last: Bit;
  pm_v_avg: Nullable<number>;
  pm_i_avg: Nullable<number>;
  pm_f_avg: Nullable<number>;
}

export type EventType =
  | 'mcb_trip' | 'mcb_restored' | 'fan_on' | 'fan_off' | 'fan_blocked' | 'fan_blocked_cleared'
  | 'room_hot' | 'room_hot_cleared' | 'pzem_alarm' | 'pzem_alarm_cleared' | 'pln_down' | 'pln_restored'
  | 'sensor_fault' | 'sensor_restored';
export type EventSeverity = 'info' | 'warning' | 'critical';

export interface PanelEvent {
  ts: EpochSeconds;
  ts_wib: string;
  type: EventType;
  /** 1..3, null untuk event tingkat panel */
  room: 1 | 2 | 3 | null;
  severity: EventSeverity;
  detail: string;
}
export interface StoredEvent extends PanelEvent {
  received_at: EpochSeconds;
}

export interface Room {
  id: 1 | 2 | 3 | 4;
  label: string;
  sensor: 1 | 2 | 3 | null;
  fan: 1 | 2 | 3 | null;
  relay: boolean;
  mcb: boolean;
}

// ---------- Validasi ----------

export type ValidationKind = 'gateway' | 'post-body' | 'reading' | 'event';
export type ValidationErrorCode = 'SCHEMA_INVALID' | 'INVALID_JSON' | 'PAYLOAD_TOO_LARGE' | 'TS_IN_FUTURE' | 'TS_TOO_OLD';
export type ItemRejectCode = 'SCHEMA_INVALID' | 'TS_IN_FUTURE' | 'TS_TOO_OLD';
export interface NormalizeError {
  path: string;
  message: string;
}
export type NormalizeResult =
  | { ok: true; reading: Reading }
  | { ok: false; code: ValidationErrorCode; errors: NormalizeError[] };

// ---------- API Apps Script ----------

export type Downsample = 'auto' | 'raw' | '1m' | '5m' | '15m' | '1h';
export type ResolvedDownsample = Exclude<Downsample, 'auto'>;

export type ApiErrorCode =
  | 'UNAUTHORIZED' | 'BAD_REQUEST' | 'PAYLOAD_TOO_LARGE' | 'INVALID_ACTION'
  | 'INVALID_PARAM' | 'RANGE_TOO_LARGE' | 'LOCK_TIMEOUT' | 'INTERNAL';
/** Kode route handler web: kode Apps Script ditambah UPSTREAM_UNAVAILABLE. */
export type RouteErrorCode = ApiErrorCode | 'UPSTREAM_UNAVAILABLE';

export interface ApiMeta {
  schema_version: 2;
  /** Waktu Apps Script, epoch detik */
  server_ts: EpochSeconds;
  /** true bila dari CacheService */
  cached: boolean;
}
export interface ApiSuccess<T> {
  ok: true;
  data: T;
  meta: ApiMeta;
}
export interface ApiError {
  ok: false;
  error: { code: ApiErrorCode; message: string; retryable: boolean };
  meta: ApiMeta;
}
export type ApiResponse<T> = ApiSuccess<T> | ApiError;
export interface RouteError {
  ok: false;
  error: { code: RouteErrorCode; message: string; retryable: boolean };
  meta: ApiMeta;
}

export interface PostRejected {
  /** indeks item di body (0 bila body objek tunggal) */
  index: number;
  code: ItemRejectCode;
  errors: string[];
}
export interface PostData {
  accepted: number;
  duplicates: number;
  rejected: PostRejected[];
}
export type PostBody = GatewayTelemetry | GatewayTelemetry[];

export interface LatestData {
  /** null bila sheet kosong */
  reading: Reading | null;
  /** detik sejak reading terakhir diterima Apps Script, null bila reading null */
  age_s: number | null;
  /** event terbaru, paling baru dulu, maks 20 */
  events: PanelEvent[];
}
export interface RangeDataRaw {
  resolution: 'raw';
  from: EpochSeconds;
  to: EpochSeconds;
  rows: Reading[];
}
export interface RangeData1m {
  resolution: Exclude<ResolvedDownsample, 'raw'>;
  from: EpochSeconds;
  to: EpochSeconds;
  rows: Reading1m[];
}
export type RangeData = RangeDataRaw | RangeData1m;
export interface EventsData {
  from: EpochSeconds;
  to: EpochSeconds;
  events: PanelEvent[];
}
export interface ExportCsvData {
  kind: 'readings' | 'events';
  filename: string;
  rows: number;
  /** CSV UTF-8, header baris pertama, pemisah koma, akhir baris LF */
  csv: string;
}

/** State histeresis suhu untuk deriveEvents. */
export interface EventState {
  hot: [boolean, boolean, boolean];
  /** true bila alarm PZEM terakhir yang diketahui aktif */
  alarm?: boolean;
  /** true bila PLN terakhir yang diketahui padam */
  pln_down?: boolean;
  /** Jumlah reading berurutan dengan tegangan PLN rendah sebelum dinyatakan padam; tidak ada bila 0 */
  pln_low?: number;
  /** Sensor suhu ruang 1..3 bermasalah; tidak ada bila semua normal */
  fault?: [boolean, boolean, boolean];
}
