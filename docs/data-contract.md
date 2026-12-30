# Kontrak data panel datacenter (schema_version 2, paket 2.6.0)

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
| `fixtures/derive/events.json`, `fixtures/derive/hysteresis.json`, `fixtures/derive/frozen.json` | Fixture `deriveEvents` dan `isFrozen` |
| `test/` | Tes kontrak dan cek keselarasan tipe |

Sub-path paket `energy-monitor-contract`: `.` (index), `./core`, `./types`, `./*.schema.json`, `./fixtures/*`.

```
cd schema
npm install
npm test
```

`npm test` menjalankan: `build-schemas --check`, `node --test` (JSON Schema dan `normalizeGatewayPayload` diuji terhadap semua fixture dengan hasil yang sama, plus deriveEvents, isFrozen, parseWibTimestamp), lalu `tsc --noEmit`.

## Payload mentah gateway

Contoh nyata (2026-12-25 19:44:10):

```json
{"timestamp":"2026-12-25 19:44:10","pzem":{"v":226.3,"i":0.051,"f":50},"pm":{"v":226.1,"i":0,"f":0},"md02":{"1":{"temperature":31.8,"humidity":67},"2":{"temperature":31.9,"humidity":66},"3":{"temperature":31.9,"humidity":68.1}},"control":{"k1":0,"k2":0,"k3":0},"mcbClosedStatus":1}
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
| `pm` | objek | opsional, power meter PLN |
| `pm.v`, `pm.i`, `pm.f` | number atau null | V 0..300, A 0..100, Hz 0..70 (`pm.f` saat ini selalu 0) |
| `md02.1`, `.2`, `.3` | objek | wajib ketiganya, masing-masing `{temperature, humidity}` |
| `temperature` | number atau null | derajat C, -20..100 |
| `humidity` | number atau null | persen, 0..100 |
| `control.k1..k3` | 0 atau 1 | wajib, perintah relay kipas (bukan bukti kipas berputar) |
| `control.k4` | 0 atau 1 | opsional, tidak masuk Reading |
| `mcbClosedStatus` | 0, 1, true, false | 1 atau true = terhubung, 0 atau false = trip |

Aturan:
- Kunci di dalam `pzem` dan `pm` boleh tidak ada (menjadi null). Sejak 2026-12-25 gateway hanya mengirim `pzem.v/i/f`; payload lama yang lengkap tetap valid.
- `md02.1..3` beserta `temperature` dan `humidity`, serta `control.k1..k3`, tetap wajib.
- Properti tak dikenal DIIZINKAN di tingkat mana pun dan disimpan di `Reading.extra`.
- Tetap ditolak: tipe salah, angka di luar rentang, `timestamp` hilang atau salah, `pzem`/`pm`/`md02`/`control` bukan objek.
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
| `pm_v, pm_i, pm_f` | nilai power meter PLN atau null |
| `extra` | JSON string properti tak dikenal, atau null. Kunci bersarang ikut struktur asalnya, mis. `{"pm":{"p":12.5},"md02":{"1":{"battery":90}}}`. Bila lebih dari 4096 karakter: null |

Di UI, bila `mcb = 0` kipas ditampilkan mati walau `kN = 1`.

## Konstanta

`SCHEMA_VERSION` 2, `FAN_ON_C` 36, `FAN_OFF_C` 35 (relay kipas), `HOT_ON_C` 36, `HOT_OFF_C` 35 (alarm rack panas, juga aktif saat kipas menyala), `DEFAULT_TOPIC`, `DEFAULT_WS_URL`, `EXPECTED_INTERVAL_S` 5, `STALE_AFTER_S` 30 (tidak ada pesan selama itu dianggap offline), `TS_MAX_FUTURE_S` 60, `POST_MAX_PAST_S` 7 hari, `MAX_POST_ITEMS` 200, `MAX_PAYLOAD_BYTES` 4096, `MAX_POST_BODY_BYTES` 1 MiB, `FROZEN_MIN_SPAN_S` 120, `MAX_RANGE_S` 90 hari, `MAX_RANGE_ROWS` 20000, `DEFAULT_EVENT_LIMIT` 200, `MAX_EVENT_LIMIT` 500, `DOWNSAMPLE_VALUES` (`auto|raw|1m|5m|15m|1h`), `DOWNSAMPLE_BUCKET_S`, `ROOMS`, `EVENT_TYPES`, `EVENT_SEVERITY`, `READING_COLUMNS`, `READING_1M_COLUMNS`, `EVENT_COLUMNS`, `SHEET_NAMES`.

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
| `isFrozen(readings, minSpanS=120)` | true bila v,i,p,e_wh,f,pf,t1..h3,pm_v,pm_i identik di seluruh jendela (null diabaikan, minimal satu nilai) dan rentang ts >= minSpanS |
| `deriveEvents(prev, curr, state = null)` | `{events, state}`; state `{hot:[bool,bool,bool], alarm?:true}` |
| `initialEventState(reading)` | state awal dari satu Reading (hot bila kipas menyala atau suhu >= 36) |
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
| `room_hot` | warning | 1..3 | state ruang tidak hot, lalu kipas efektif menyala atau suhu >= 36 |
| `room_hot_cleared` | info | 1..3 | state ruang hot, kipas mati, dan suhu < 35 |
| `pzem_alarm` | warning | null | alarm 0 -> 1 |
| `pzem_alarm_cleared` | info | null | alarm 1 -> 0 |
| `pln_down` | critical | null | `pm_v` di bawah `PLN_MIN_V` (50 V) sebanyak `PLN_DOWN_READINGS` (5) reading berurutan, sekitar 35 detik |
| `pln_restored` | info | null | `pm_v` kembali >= 50 V |
| `sensor_fault` | warning | 1..3 | suhu null atau < `SENSOR_MIN_C` (10 °C) dua reading berurutan |
| `sensor_restored` | info | 1..3 | sensor terbaca lagi |

Alarm null (tidak dikirim) bukan perubahan: tidak ada event, status terakhir dibawa di `state.alarm`.

- `prev = null`: tidak ada event, kecuali kondisi buruk yang sudah aktif (`mcb_trip`, `fan_blocked`, `room_hot`, `pzem_alarm`) dilaporkan sekali.
- `pm_v` null bukan perubahan status PLN; status terakhir dibawa di `state.pln_down`, hitungan reading rendah di `state.pln_low`.
- 2026-12-30: PLN padam menunggu 5 reading (sebelumnya 2), permintaan Mas Girham. Kabel power meter LVMDP yang longgar memberi 0 V sesaat, paling lama 4 reading berurutan, dan memicu 16 alarm palsu dalam satu hari.
- Urutan keluaran: PLN, MCB, PZEM, lalu ruang 1..3 (kipas, terhalang, panas).
- Suhu null tidak menerbitkan event suhu, kecuali `room_hot` karena kipas menyala.
- Histeresis memakai state: `deriveEvents(prev, curr, state)` mengembalikan `{events, state}` dengan `state = {hot:[r1,r2,r3]}`. Ruang jadi hot saat kipas efektif menyala atau suhu >= 36 (event `room_hot`), kembali normal hanya saat kipas mati dan suhu < 35 (event `room_hot_cleared`); selain itu state dipertahankan, sehingga osilasi 35.5 -> 36.2 -> 35.6 -> 36.1 hanya menerbitkan satu `room_hot`. Suhu null mempertahankan state ruang itu.
- Penyimpanan state: Apps Script menyimpannya di Script Properties (baca sebelum memproses batch, tulis setelah semua item), web menyimpannya di memori. Panggilan berikutnya memberi state keluaran sebelumnya.
- `state` null: bila `prev` ada, state diinisialisasi dari `prev` (`initialEventState`); bila `prev` null, semua false sehingga ruang yang sudah panas pada `curr` dilaporkan sekali.

## Data beku

Gateway bisa macet sehingga nilai sama dengan `timestamp` baru. `isFrozen` dipanggil pada jendela Reading terbaru (web: buffer live; minimal `FROZEN_MIN_SPAN_S` = 120 detik). Status relay dan `pm_f` tidak dihitung; nilai null diabaikan. Web menampilkan peringatan "data beku".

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

Urutan kolom tetap, header di baris 1. Kolom baru hanya ditambahkan di ujung kanan; script melengkapi header yang kurang saat menulis, baris lama terbaca null.

`readings` (`READING_COLUMNS`): `ts, ts_wib, v, i, p, e_wh, f, pf, pzem_alarm, t1, h1, t2, h2, t3, h3, k1, k2, k3, mcb, fan1, fan2, fan3, extra, received_at, pm_v, pm_i, pm_f`. `received_at` = epoch detik waktu Apps Script menerima.

`readings_1m` (`READING_1M_COLUMNS`), satu baris per menit (`ts` = awal menit, kelipatan 60):
- `ts, ts_wib, count`
- rata-rata: `v_avg, i_avg, p_avg, f_avg, pf_avg`; `e_wh_last` (nilai terakhir, karena kumulatif)
- `pzem_alarm_max`
- suhu: `t1_avg, t1_min, t1_max, t2_avg, t2_min, t2_max, t3_avg, t3_min, t3_max`; kelembaban: `h1_avg, h2_avg, h3_avg`
- nilai terakhir: `k1_last, k2_last, k3_last, mcb_last, fan1_last, fan2_last, fan3_last`
- `mcb_min` (0 bila MCB sempat trip dalam menit itu)
- paling ujung: `pm_v_avg, pm_i_avg, pm_f_avg`
- Rata-rata dan min/max mengabaikan null; bila semua null hasilnya kosong.

`events` (`EVENT_COLUMNS`): `ts, ts_wib, type, room, severity, detail, received_at`. Dedup event per `ts_wib|type|room`.

Catatan kapasitas: satu baris per 5 detik menghasilkan sekitar 17 ribu baris per hari. Kebijakan arsip atau pemangkasan `readings` ditentukan agent apps-script dan dicatat di `docs/assumptions.md`.

## Versi kontrak

`schema_version` = 2 hanya ada di `meta` respons API (payload gateway tidak memuatnya karena milik tim Mas Danu). Perubahan yang kompatibel (properti opsional, event baru yang tidak mengubah yang lama) menaikkan versi minor paket. Perubahan yang mengubah makna atau menghapus field menaikkan `schema_version` dan versi mayor paket. Properti tingkat atas baru dari gateway tidak memerlukan perubahan kontrak sampai formatnya dipakai (lalu ditambahkan sebagai field Reading baru).

## Riwayat perubahan

- 2.1.0 (2026-12-25): payload gateway baru. Kunci `pzem` opsional, objek opsional `pm`, kunci bersarang tak dikenal diterima ke `extra`, Reading menambah `pm_v/pm_i/pm_f` (sheet: `pm_*` dan `pm_*_avg` di ujung). `schema_version` tetap 2.
- 2.0.0: kontrak ditulis ulang untuk panel simulasi datacenter. Schema, fixture, dan konstanta v1 (ESP32, ATS, baterai) dihapus.

## Catatan 2026-12-25: alarm 40/35 dan jawaban Mas Danu

- Alarm "rack panas" muncul di 40 °C (kipas sudah jalan tetapi rack masih panas) dan hilang di bawah 35 °C, sama untuk ketiga rack. Tidak ada alarm suhu rendah. Relay kipas tetap 36 ON / 35 OFF. Paket kontrak 2.2.0.
- Arus power meter (`pm.i`) lebih kecil daripada arus PZEM: wajar untuk alat tersebut.
- Saat PLN padam, gateway ikut kehilangan daya, sehingga tidak ada data masuk dan dashboard menampilkan "Gateway offline".

## Catatan 2026-12-26: alarm rack mengikuti kipas (menggantikan 40/35)

- Keputusan Mas Girham: 40 °C terlalu tinggi. Alarm muncul saat kipas rack efektif menyala (`kN = 1` dan `mcb = 1`) atau suhu >= 36 °C, dan hilang saat kipas mati dan suhu < 35 °C. Paket kontrak 2.3.0.

## Catatan 2026-12-26: gateway di-backup UPS

- Koreksi Mas Girham: saat PLN padam, UPS mengambil alih dan gateway tetap mengirim data. Ini menggantikan catatan 2026-12-25 bahwa gateway ikut mati. Alarm "PLN padam" (`pm.v` < 50 V) berlaku; belum diuji dengan pemadaman nyata.

- Label "Daya semu" (VA) menjadi "Daya aktif" (W) atas permintaan 2026-12-26. Nilainya V x I, yaitu anggapan faktor daya 1; watt sebenarnya lebih kecil (faktor daya terukur 0,12 sampai 0,44).

## Catatan 2026-12-26: PUE simulasi

- Halaman Panel menampilkan "PUE (simulasi)": 1,3 saat semua kipas mati, naik 0,1 per kipas menyala (maks 1,6). Daya IT dari PZEM, daya total = daya IT x PUE. Bukan hasil ukur: arus power meter LVMDP terbaca 0 A. Aturan ada di `web/lib/pue.ts`; tidak disimpan ke Sheet.

Pembaruan 2026-12-26 06:34 (Mas Girham): daya total PUE = V x I power meter LVMDP. Bila hasilnya di bawah daya IT (sekarang 0 A), dipakai simulasi di atas dan label tetap "(simulasi)"; bila cukup, label "(dari meter)".

Pembaruan 2026-12-26: label "(simulasi)" dan "(dari meter)" dihapus dari tampilan atas permintaan. Aturan hitungnya tetap.

## Catatan 2026-12-26: pesan pertama gateway serba 0

- Pada 2026-12-25 21:44:37 gateway mengirim satu pesan dengan `pm.v`, semua suhu, kelembaban, dan `kN` bernilai 0; pesan berikutnya (7 detik) normal. Dugaan: gateway baru menyala dan belum membaca alat. Karena itu PLN padam dan sensor bermasalah menunggu dua reading berurutan, dan sensor yang tidak terbaca tidak menghapus alarm panas.
- Grafik dan Historical Table mengosongkan suhu/kelembaban sensor yang tidak terbaca; Sheet dan CSV tetap menyimpan angka asli. Tren punya kartu PUE yang dihitung dari baris data (`web/lib/pue.ts`), tidak disimpan ke Sheet.
