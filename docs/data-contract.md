# Kontrak data panel datacenter (schema_version 2, paket 2.0.0)

Status: beku untuk pembangunan paralel (apps-script, simulator, web). Sumber kebenaran mesin ada di `schema/`. Dokumen ini menjelaskan makna, aturan yang tidak bisa diekspresikan JSON Schema, API Apps Script, dan struktur Sheet. Bila dokumen ini dan `schema/*.schema.json` berbeda, schema yang benar dan dokumen ini harus diperbaiki. Riwayat kontrak v1 (ESP32, ATS, baterai) ada di branch `master`.

Perubahan kontrak hanya oleh agent contract-architect atau orkestrator.

## Alur data

Gateway Smart Edge Module -> Node-RED Mas Danu (menambah `timestamp` WIB) -> MQTT `broker.emqx.io`, topik `datacenter/panel/smart_edge_module/telemetry`, sekitar tiap 5 detik.
- Live: browser subscribe lewat `wss://broker.emqx.io:8084/mqtt`, memvalidasi dengan `normalizeGatewayPayload`.
- Riwayat: Node-RED yang sama mem-POST payload mentah ke Apps Script `/exec?token=...`.
- Web membaca riwayat dari Apps Script lewat route handler server.

## Isi `schema/`

| File | Isi |
|---|---|
| `gateway-telemetry.schema.json` | Payload mentah gateway |
| `post-body.schema.json` | Body POST: objek tunggal atau array 1 sampai 200 |
| `reading.schema.json` | Reading ternormalisasi |
| `event.schema.json` | Event turunan |
| `types.ts` | Tipe TypeScript (payload, Reading, Reading1m, PanelEvent, API) |
| `contract-core.js` | Konstanta dan fungsi murni tanpa ajv, aman untuk browser |
| `index.js`, `index.d.ts` | Re-export core ditambah `createValidator` (ajv) |
| `schemas.generated.js` | Dibangkitkan dari `*.schema.json` (`npm run build`), jangan diedit |
| `fixtures/valid`, `fixtures/invalid`, `fixtures/manifest.json` | Fixture dan hasil yang diharapkan |
| `fixtures/derive/events.json`, `fixtures/derive/frozen.json` | Fixture `deriveEvents` dan `isFrozen` |
| `test/` | Tes kontrak dan cek keselarasan tipe |

Sub-path paket `energy-monitor-contract`: `.` (index), `./core`, `./types`, `./*.schema.json`, `./fixtures/*`.

```
cd schema
npm install
npm test
```

`npm test` menjalankan: `build-schemas --check`, `node --test` (JSON Schema dan `normalizeGatewayPayload` diuji terhadap semua fixture dengan hasil yang sama, plus deriveEvents, isFrozen, parseWibTimestamp), lalu `tsc --noEmit`.

## Payload mentah gateway

Contoh nyata (2026-12-20 15:54:00):

```json
{"timestamp":"2026-12-20 15:54:00","pzem":{"v":219.9,"i":0.048,"p":3,"e_wh":74,"e_kwh":0.074,"f":50,"pf":0.28,"alarm":0},"md02":{"1":{"temperature":39.4,"humidity":47.4},"2":{"temperature":37.4,"humidity":51.2},"3":{"temperature":38.2,"humidity":50.7}},"control":{"k1":1,"k2":1,"k3":1},"mcbClosedStatus":0}
```

| Field | Tipe | Aturan |
|---|---|---|
| `timestamp` | string | `YYYY-MM-DD HH:mm:ss`, WIB (UTC+7, tanpa DST), wajib, tanggal kalender harus valid |
| `pzem.v` | number atau null | V, 0..300 |
| `pzem.i` | number atau null | A, 0..100 |
| `pzem.p` | number atau null | W, 0..25000 |
| `pzem.e_wh` | number atau null | Wh, >= 0 |
| `pzem.e_kwh` | number atau null | kWh, >= 0 (duplikat e_wh) |
| `pzem.f` | number atau null | Hz, 0..70 |
| `pzem.pf` | number atau null | 0..1 |
| `pzem.alarm` | 0, 1, atau null | 1 = alarm |
| `md02.1`, `.2`, `.3` | objek | wajib ketiganya, masing-masing `{temperature, humidity}` |
| `temperature` | number atau null | derajat C, -20..100 |
| `humidity` | number atau null | persen, 0..100 |
| `control.k1..k3` | 0 atau 1 | wajib, perintah relay kipas (bukan bukti kipas berputar) |
| `control.k4` | 0 atau 1 | opsional, tidak masuk Reading |
| `mcbClosedStatus` | 0, 1, true, false | 1 atau true = terhubung, 0 atau false = trip |

Aturan:
- Di dalam `pzem`, `md02`, `md02.N`, `control`: properti tak dikenal dilarang (`additionalProperties: false`). Semua kunci `pzem` dan `md02.N` wajib ada, nilainya boleh null (gagal baca).
- Di tingkat atas: properti tak dikenal DIIZINKAN dan tidak membuat payload invalid (power meter menyusul). Isinya disimpan di `Reading.extra`.
- Ukuran payload mentah maksimal 4 KB (`MAX_PAYLOAD_BYTES` = 4096).
- Jendela waktu (di kode, bukan schema): `timestamp` lebih dari `TS_MAX_FUTURE_S` (60 detik) ke depan ditolak `TS_IN_FUTURE`; lebih dari `POST_MAX_PAST_S` (7 hari) ke belakang ditolak `TS_TOO_OLD`.
- Kode validasi: `SCHEMA_INVALID`, `INVALID_JSON`, `PAYLOAD_TOO_LARGE`, `TS_IN_FUTURE`, `TS_TOO_OLD`.
- Pesan bisa dobel dengan `timestamp` sama dan interval tidak teratur. Dedup per `timestamp` (`dedupKey`).

## Reading ternormalisasi

`normalizeGatewayPayload(raw, {nowS, checkTs})` mengembalikan `{ok:true, reading}` atau `{ok:false, code, errors:[{path,message}]}`. `e_kwh` dibuang.

| Field | Isi |
|---|---|
| `ts` | epoch detik dari `timestamp` WIB |
| `ts_wib` | teks asli `timestamp` |
| `v, i, p, e_wh, f, pf` | nilai PZEM atau null |
| `pzem_alarm` | 0, 1, atau null |
| `t1,h1,t2,h2,t3,h3` | suhu dan kelembaban ruang 1..3, atau null |
| `k1,k2,k3` | perintah relay 0/1 |
| `mcb` | 1 terhubung, 0 trip |
| `fan1,fan2,fan3` | kipas efektif: 1 hanya bila `kN === 1` dan `mcb === 1` |
| `extra` | JSON string properti tingkat atas tak dikenal, atau null |

Di UI, bila `mcb = 0` kipas ditampilkan mati walau `kN = 1`.

## Konstanta

`SCHEMA_VERSION` 2, `FAN_ON_C` 36, `FAN_OFF_C` 35, `DEFAULT_TOPIC`, `DEFAULT_WS_URL`, `EXPECTED_INTERVAL_S` 5, `STALE_AFTER_S` 30 (tidak ada pesan selama itu dianggap offline), `TS_MAX_FUTURE_S` 60, `POST_MAX_PAST_S` 7 hari, `MAX_POST_ITEMS` 200, `MAX_PAYLOAD_BYTES` 4096, `MAX_POST_BODY_BYTES` 1 MiB, `FROZEN_MIN_SPAN_S` 120, `MAX_RANGE_S` 90 hari, `MAX_RANGE_ROWS` 20000, `DEFAULT_EVENT_LIMIT` 200, `MAX_EVENT_LIMIT` 500, `DOWNSAMPLE_VALUES` (`auto|raw|1m|5m|15m|1h`), `DOWNSAMPLE_BUCKET_S`, `ROOMS`, `EVENT_TYPES`, `EVENT_SEVERITY`, `READING_COLUMNS`, `READING_1M_COLUMNS`, `EVENT_COLUMNS`, `SHEET_NAMES`.

`ROOMS`: ruang 1, 2, 3 masing-masing punya sensor MD02 dan kipas bernomor sama; ruang 4 berisi relay dan MCB (tanpa sensor dan kipas).

## Fungsi murni (`contract-core.js`)

| Fungsi | Perilaku |
|---|---|
| `parseWibTimestamp(text)` | epoch detik atau null (format dan tanggal kalender diperiksa) |
| `formatWib(epochS)` | kebalikannya |
| `normalizeGatewayPayload(raw, opts)` | validasi manual struktur dan rentang, konsisten dengan JSON Schema |
| `normalizeGatewayRaw(textOrBytes, opts)` | tambah batas 4 KB dan parse JSON |
| `normalizePostBody(body, opts)` | objek atau array 1..200, hasil per item |
| `effectiveFan(k, mcb)` | 1 hanya bila k=1 dan mcb=1 |
| `dedupKey(reading)` | `ts_wib` |
| `isFrozen(readings, minSpanS=120)` | true bila v,i,p,e_wh,pf,t1..h3 identik di seluruh jendela dan rentang ts >= minSpanS |
| `deriveEvents(prev, curr, state = null)` | `{events, state}`; state histeresis `{hot:[bool,bool,bool]}` |
| `initialEventState(reading)` | state awal dari satu Reading (hot bila suhu >= 36) |
| `checkTsWindow`, `resolveResolution`, `alignRange`, `sanitizeCell`, `unsanitizeCell` | pembantu |

`createValidator()` (ajv, hanya di `index.js`) menyediakan `validate(kind, msg, opts)` dan `validateRaw(kind, raw, opts)` untuk `gateway`, `post-body`, `reading`, `event`. Hasilnya harus sama dengan fungsi manual; schema tidak memeriksa kalender (30 Februari) tetapi `validate('gateway')` memeriksanya setelah schema.

## Event

Diturunkan dari dua Reading berurutan. `ts` dan `ts_wib` event = Reading sekarang. Bentuk: `{ts, ts_wib, type, room, severity, detail}`; `room` 1..3 atau null; `detail` teks pendek bahasa Indonesia tanpa em dash.

| type | severity | room | Kondisi |
|---|---|---|---|
| `mcb_trip` | critical | null | mcb 1 -> 0 |
| `mcb_restored` | info | null | mcb 0 -> 1 |
| `fan_on` | info | 1..3 | kN 0 -> 1 |
| `fan_off` | info | 1..3 | kN 1 -> 0 |
| `fan_blocked` | critical | 1..3 | kN = 1 dan mcb = 0 mulai terjadi |
| `fan_blocked_cleared` | info | 1..3 | kondisi di atas berakhir |
| `room_hot` | warning | 1..3 | state ruang tidak hot dan suhu >= 36 |
| `room_hot_cleared` | info | 1..3 | state ruang hot dan suhu < 35 |
| `pzem_alarm` | warning | null | alarm 0 -> 1 |
| `pzem_alarm_cleared` | info | null | alarm 1 -> 0 |

- `prev = null`: tidak ada event, kecuali kondisi buruk yang sudah aktif (`mcb_trip`, `fan_blocked`, `room_hot`, `pzem_alarm`) dilaporkan sekali.
- Urutan keluaran: MCB, PZEM, lalu ruang 1..3 (kipas, terhalang, panas).
- Suhu null tidak menerbitkan event suhu.
- Histeresis memakai state: `deriveEvents(prev, curr, state)` mengembalikan `{events, state}` dengan `state = {hot:[r1,r2,r3]}`. Ruang jadi hot saat suhu >= 36 (event `room_hot`), kembali normal hanya saat suhu < 35 (event `room_hot_cleared`); di antara 35 dan 36 state dipertahankan, sehingga osilasi 35.5 -> 36.2 -> 35.6 -> 36.1 hanya menerbitkan satu `room_hot`. Suhu null mempertahankan state ruang itu.
- Penyimpanan state: Apps Script menyimpannya di Script Properties (baca sebelum memproses batch, tulis setelah semua item), web menyimpannya di memori. Panggilan berikutnya memberi state keluaran sebelumnya.
- `state` null: bila `prev` ada, state diinisialisasi dari `prev` (`initialEventState`); bila `prev` null, semua false sehingga ruang yang sudah panas pada `curr` dilaporkan sekali.

## Data beku

Gateway bisa macet sehingga nilai sama dengan `timestamp` baru. `isFrozen` dipanggil pada jendela Reading terbaru (web: buffer live; minimal `FROZEN_MIN_SPAN_S` = 120 detik). Frekuensi `f` dan status relay tidak dihitung. Web menampilkan peringatan "data beku".

## API Apps Script

Semua respons HTTP 200 dengan amplop:

```json
{"ok": true, "data": {}, "meta": {"schema_version": 2, "server_ts": 1797756845, "cached": false}}
{"ok": false, "error": {"code": "INVALID_PARAM", "message": "...", "retryable": false}, "meta": {}}
```

Kode error: `UNAUTHORIZED`, `BAD_REQUEST`, `PAYLOAD_TOO_LARGE`, `INVALID_ACTION`, `INVALID_PARAM`, `RANGE_TOO_LARGE`, `LOCK_TIMEOUT` (retryable), `INTERNAL` (retryable). Route handler web menambah `UPSTREAM_UNAVAILABLE` (retryable) dengan status HTTP nyata (`ROUTE_ERROR_HTTP_STATUS`).

Token di query (`?token=...`) karena Apps Script tidak bisa membaca header. Token hanya di Node-RED dan server Next.js, tidak pernah di browser.

### POST `/exec?token=...`

Body JSON: satu payload gateway mentah ATAU array 1..200 payload. Body maksimal 1 MiB. Tiap item divalidasi dengan `normalizeGatewayPayload` (nowS = waktu terima).

Respons `data`:

```json
{"accepted": 2, "duplicates": 1, "rejected": [{"index": 3, "code": "TS_IN_FUTURE", "errors": ["/timestamp timestamp lebih dari 60 detik di depan"]}]}
```

- Dedup per `ts_wib` (terhadap sheet dan di dalam batch). Duplikat dihitung di `duplicates`, bukan error.
- Item ditolak bila schema salah (`SCHEMA_INVALID`), timestamp > 60 detik ke depan (`TS_IN_FUTURE`), atau > 7 hari ke belakang (`TS_TOO_OLD`). Item lain di batch tetap diproses.
- Body bukan objek atau array, array kosong, atau lebih dari 200 item: error `BAD_REQUEST`. Body terlalu besar: `PAYLOAD_TOO_LARGE`. JSON rusak: `BAD_REQUEST`. Token salah: `UNAUTHORIZED`.
- Apps Script mengurutkan item batch menurut `ts`, menulis ke `readings`, memperbarui bucket `readings_1m`, dan menurunkan event dengan `deriveEvents(reading sebelumnya, reading ini)` ke sheet `events`. Item yang lebih tua dari reading terakhir tersimpan (backfill) tidak menurunkan event.
- Nilai teks ke sel melewati `sanitizeCell` (awalan `= + - @ tab CR` diberi apostrof); `unsanitizeCell` saat membaca.

### GET `?action=...&token=...`

Parameter: `from`, `to` (epoch detik, `from < to`), `resolution` (`DOWNSAMPLE_VALUES`, default `auto`), `kind` (`readings|events`, hanya `export_csv`), `limit` (hanya `events`).

| action | Parameter | `data` |
|---|---|---|
| `latest` | tidak ada | `{reading: Reading \| null, age_s: number \| null, events: PanelEvent[]}` (maks 20 event, terbaru dulu; `age_s` = detik sejak `received_at`) |
| `range` | `from`, `to` wajib; `resolution` | `{resolution, from, to, rows}`; `rows` = `Reading[]` bila `raw`, selain itu `Reading1m[]`; urut naik menurut `ts` |
| `events` | `from`, `to` opsional (default 24 jam terakhir); `limit` (default 200, maks 500) | `{from, to, events: PanelEvent[]}` terbaru dulu |
| `export_csv` | `from`, `to` wajib; `kind` default `readings`; `resolution` hanya berlaku untuk `readings` | `{kind, filename, rows, csv}` |

Aturan:
- `resolution=auto` dipilih `resolveResolution`: rentang <= 2 jam raw, <= 12 jam 1m, <= 3 hari 5m, <= 14 hari 15m, selebihnya 1h. Resolusi 5m, 15m, 1h dihitung dari `readings_1m` (rata-rata berbobot `count`).
- Resolusi bucket memperlebar `[from, to)` ke bucket utuh pada grid epoch UTC (`alignRange`); `raw` tidak diubah. Respons memuat `from` dan `to` hasil penyelarasan.
- Rentang lebih dari `MAX_RANGE_S` (90 hari) atau hasil lebih dari `MAX_RANGE_ROWS` (20000 baris): `RANGE_TOO_LARGE`. Parameter tidak valid: `INVALID_PARAM`. Action tak dikenal: `INVALID_ACTION`.
- `export_csv`: UTF-8, header baris pertama, pemisah koma, akhir baris LF. Kolom persis `READING_COLUMNS` (resolusi raw), `READING_1M_COLUMNS` (resolusi bucket), atau `EVENT_COLUMNS` (kind events). `filename` contoh `readings_20261220_20261221.csv`. Nilai null menjadi sel kosong.
- `latest` boleh di-cache `CacheService` singkat (`meta.cached`).

## Struktur Sheet

Urutan kolom tetap, header di baris 1.

`readings` (`READING_COLUMNS`): `ts, ts_wib, v, i, p, e_wh, f, pf, pzem_alarm, t1, h1, t2, h2, t3, h3, k1, k2, k3, mcb, fan1, fan2, fan3, extra, received_at`. `received_at` = epoch detik waktu Apps Script menerima.

`readings_1m` (`READING_1M_COLUMNS`), satu baris per menit (`ts` = awal menit, kelipatan 60):
- `ts, ts_wib, count`
- rata-rata: `v_avg, i_avg, p_avg, f_avg, pf_avg`; `e_wh_last` (nilai terakhir, karena kumulatif)
- `pzem_alarm_max`
- suhu: `t1_avg, t1_min, t1_max, t2_avg, t2_min, t2_max, t3_avg, t3_min, t3_max`; kelembaban: `h1_avg, h2_avg, h3_avg`
- nilai terakhir: `k1_last, k2_last, k3_last, mcb_last, fan1_last, fan2_last, fan3_last`
- `mcb_min` (0 bila MCB sempat trip dalam menit itu)
- Rata-rata dan min/max mengabaikan null; bila semua null hasilnya kosong.

`events` (`EVENT_COLUMNS`): `ts, ts_wib, type, room, severity, detail, received_at`. Dedup event per `ts_wib|type|room`.

Catatan kapasitas: satu baris per 5 detik menghasilkan sekitar 17 ribu baris per hari. Kebijakan arsip atau pemangkasan `readings` ditentukan agent apps-script dan dicatat di `docs/assumptions.md`.

## Versi kontrak

`schema_version` = 2 hanya ada di `meta` respons API (payload gateway tidak memuatnya karena milik tim Mas Danu). Perubahan yang kompatibel (properti opsional, event baru yang tidak mengubah yang lama) menaikkan versi minor paket. Perubahan yang mengubah makna atau menghapus field menaikkan `schema_version` dan versi mayor paket. Properti tingkat atas baru dari gateway tidak memerlukan perubahan kontrak sampai formatnya dipakai (lalu ditambahkan sebagai field Reading baru).

## Riwayat perubahan

- 2.0.0: kontrak ditulis ulang untuk panel simulasi datacenter. Schema, fixture, dan konstanta v1 (ESP32, ATS, baterai) dihapus.
