# Kontrak data energy monitor (schema_version 1, revisi 1.0.1)

Status: beku. Revisi 1.0.1 (klarifikasi setelah Fase 2) tidak mengubah bentuk payload MQTT maupun `schema_version`; isinya klarifikasi perilaku API, QoS, dan satu kode error khusus route web. Daftar perubahan ada di Riwayat perubahan. Sumber kebenaran mesin ada di `schema/`. Dokumen ini menjelaskan makna, aturan yang tidak bisa diekspresikan JSON Schema, API Apps Script, dan struktur Sheet. Bila dokumen ini dan `schema/*.schema.json` berbeda, schema yang benar dan dokumen ini harus diperbaiki.

Perubahan kontrak hanya oleh agent contract-architect atau orkestrator (lihat bagian Versi kontrak).

## Isi `schema/`

| File | Isi |
|---|---|
| `common.schema.json` | Definisi bersama: `ts`, `device_id`, `boot_id`, `seq`, rentang tegangan, arus, daya, SOC, teks pendek |
| `telemetry.schema.json` | Payload topik telemetry |
| `event.schema.json` | Payload topik event |
| `status.schema.json` | Payload topik status (online dan offline/LWT) |
| `post-body.schema.json` | Body doPost Apps Script |
| `types.ts` | Tipe TypeScript untuk payload dan API Apps Script |
| `index.js`, `index.d.ts` | Modul ESM kecil (dependensi hanya `ajv`): schema, konstanta, `createValidator`, `checkTsWindow`, `dedupKey`, `sanitizeCell`, `unsanitizeCell`, `alignRange`, `topicsFor`, `kindFromTopic`, `isValidTopicPrefix`, `EVENT_SEVERITY`, `API_ERROR_RETRYABLE`, `ROUTE_ERROR_RETRYABLE`, `ROUTE_ERROR_HTTP_STATUS` |
| `schemas.generated.js` | Dibangkitkan dari file `*.schema.json` (`npm run build`), jangan diedit manual |
| `fixtures/valid/`, `fixtures/invalid/`, `fixtures/manifest.json` | Contoh payload dan hasil validasi yang diharapkan |
| `test/` | Tes kontrak (`node:test`) dan cek keselarasan tipe |

Menjalankan tes:

```
cd schema
npm install
npm test
```

`npm test` memeriksa: `schemas.generated.js` tidak basi, semua fixture valid lolos dan semua fixture invalid gagal dengan kode error yang diharapkan (dari `manifest.json`), aturan jendela ts, dedup key, sanitasi, aturan prefix topik, keselarasan key tipe TypeScript dengan schema, lalu `tsc --noEmit`.

Pemakaian dari bridge atau simulator (Node 22, ESM atau `require`):

```js
import { createValidator, dedupKey, topicsFor } from '../schema/index.js';
const { validateRaw } = createValidator();
const res = validateRaw('telemetry', payloadBuffer, { nowS: Math.floor(Date.now() / 1000) });
// res.ok === true -> res.value; selain itu res.code: INVALID_JSON | PAYLOAD_TOO_LARGE | UNSUPPORTED_SCHEMA_VERSION | SCHEMA_INVALID | TS_TOO_OLD | TS_IN_FUTURE
```

Web dapat memakai paket ini lewat dependensi lokal `"energy-monitor-contract": "file:../schema"` atau mengimpor `schema/types.ts` langsung. Fixture boleh dipakai sebagai data uji oleh semua agent.

## Topik MQTT

| Topik | Arah | QoS publish | Retain | Frekuensi |
|---|---|---|---|---|
| `{TOPIC_PREFIX}/telemetry` | ESP32 / simulator ke broker | 0 | tidak | tiap 2 detik |
| `{TOPIC_PREFIX}/event` | ESP32 / simulator ke broker | 0 | tidak | saat kejadian |
| `{TOPIC_PREFIX}/status` online | ESP32 / simulator | 0 | ya | saat connect |
| `{TOPIC_PREFIX}/status` offline (LWT) | broker atas nama perangkat | 1 | ya | saat koneksi hilang |

- Bridge subscribe ketiga topik. Status tidak diteruskan ke Apps Script; hanya dicatat log.
- Browser subscribe ketiga topik, read-only. Tidak ada topik perintah. Tidak ada wildcard di sisi publisher.
- Payload: JSON UTF-8, satu objek per pesan, maksimal 1024 byte (`MAX_PAYLOAD_BYTES`). Ukuran telemetry tipikal sekitar 400 byte.
- Satu prefix boleh dipakai lebih dari satu perangkat; pembeda perangkat adalah `device_id` di payload, bukan topik.

### QoS (revisi 1.0.1)

- Perangkat memakai PubSubClient yang hanya bisa publish QoS 0. Karena itu telemetry, event, dan status online dipublish QoS 0. LWT didaftarkan saat connect dengan QoS 1 dan retained (PubSubClient mendukung QoS untuk will). Status online tetap retained. Simulator mengikuti aturan yang sama agar perilakunya setara dengan perangkat.
- Pelanggan (bridge, browser) subscribe event dan status dengan QoS 1; telemetry boleh QoS 0 atau 1. QoS efektif adalah minimum QoS publish dan QoS subscribe, jadi pesan dari perangkat tetap QoS 0 sampai ke pelanggan; QoS 1 di sisi subscribe hanya berpengaruh pada LWT.
- Risiko: event bisa hilang tanpa jejak bila koneksi TCP putus tepat saat publish (tidak ada PUBACK dan tidak ada kirim ulang). Mitigasi: setiap event keadaan (`utility_down`, `utility_restored`, `ats_transfer`, `battery_low`, `battery_critical`, dan pasangan `_cleared`) juga tercermin di `alarms` dan `active_source` telemetry berikutnya, sehingga dashboard tetap menampilkan keadaan yang benar; yang hilang hanya baris riwayat event. Celah `seq` event di Sheet menandai event yang hilang. Firmware sebaiknya memasukkan event ke buffer bila klien tidak terhubung atau `publish()` mengembalikan false, lalu mengirimnya setelah reconnect (perlu diverifikasi di perangkat).

### Format `TOPIC_PREFIX`

Pola: `^[a-z][a-z0-9-]{0,15}/[a-z0-9]{24,64}$`, yaitu satu label pendek, garis miring, lalu segmen acak minimal 24 karakter huruf kecil dan angka. Contoh: `emon/3f9c2a7be41d4c0a9b8e7f6a5d4c3b2a`. Contoh ini hanya ilustrasi; jangan dipakai, karena di broker publik semua salinan repo akan berbagi topik yang sama.

Buat segmen acak dengan, misalnya, `node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"` (32 karakter hex, 128 bit). Tidak boleh mengandung `+`, `#`, `$`, spasi, huruf besar, atau garis miring di awal/akhir. Nilai hanya dari env (`TOPIC_PREFIX`), contoh di `.env.example`. Prefix ini terlihat oleh siapa pun yang membuka dashboard; itu diterima (lihat `docs/assumptions.md`).

## Identitas dan urutan

| Field | Aturan |
|---|---|
| `device_id` | `^[a-z][a-z0-9-]{2,31}$`. Diawali huruf (juga mencegah sel Sheet diawali `= + - @`). Konfigurasi per perangkat, contoh `em-proto-01`, simulator `em-sim-01`. |
| `boot_id` | `^[0-9a-f]{8}$`, 32 bit acak (`esp_random()`) dibuat sekali per boot, sebelum koneksi pertama. Simulator membuat yang baru setiap start. |
| `seq` | uint32, mulai 0 setiap boot, naik 1 per pesan. |

**Counter `seq` terpisah per aliran.** Telemetry punya counter sendiri, event punya counter sendiri; keduanya mulai 0 saat boot. Alasan: celah pada `seq` telemetry langsung menunjukkan telemetry yang hilang (tidak tercampur nomor event), dan event yang diprioritaskan di buffer tidak mengganggu urutan telemetry. Konsekuensi: kunci dedup memuat jenis pesan.

**Kunci dedup:** `{kind}|{device_id}|{boot_id}|{seq}` dengan `kind` = `telemetry` atau `event` (fungsi `dedupKey`). Status tidak didedup.

## Aturan waktu (`ts`)

- `ts` adalah epoch detik UTC, integer, dari NTP. Bukan milidetik. Schema menolak nilai di luar 1700000000 sampai 4102444800 (menangkap milidetik dan jam yang belum sinkron).
- Telemetry: `ts` adalah akhir jendela rata-rata 2 detik. Event: `ts` saat kejadian dikonfirmasi (setelah debounce).
- Firmware tidak mempublish telemetry, event, atau status online sebelum NTP tersinkron minimal sekali. Urutan boot: WiFi, NTP, MQTT connect (dengan LWT), status online, event `boot` (seq event 0), lalu telemetry.
- Data dari buffer WiFi putus tetap membawa `ts` asli.

**Jendela ts (diterapkan bridge saat pesan diterima dari MQTT, hanya untuk telemetry dan event):**

| Kondisi | Hasil | Konstanta |
|---|---|---|
| `ts < now - 900` | ditolak `TS_TOO_OLD` | `TS_MAX_PAST_S = 900` (15 menit) |
| `ts > now + 60` | ditolak `TS_IN_FUTURE` | `TS_MAX_FUTURE_S = 60` |
| selain itu | diterima | |

Alasan: buffer firmware sekitar 2 menit telemetry ditambah waktu reconnect WiFi dan MQTT; 15 menit memberi margin lebar tanpa menerima data dari jam yang salah. 60 detik ke depan menampung selisih jam ESP32 dan server. `now` adalah jam server bridge (harus NTP). Firmware sebaiknya membuang isi buffer yang sudah lebih tua dari 900 detik.

- Jendela ts TIDAK diterapkan pada status (pesan retained bisa berumur lama).
- Apps Script TIDAK menerapkan batas kuno, karena antrian retry bridge yang persisten bisa mengirim data berjam-jam kemudian. Apps Script hanya menolak `ts > server_now + 60` (`TS_IN_FUTURE`) dan nilai di luar schema.

## Telemetry

Schema: `schema/telemetry.schema.json`. Semua field wajib, tidak ada properti tambahan di level mana pun.

| Field | Tipe | Satuan | Rentang | Keterangan |
|---|---|---|---|---|
| `schema_version` | integer | | 1 | |
| `ts` | integer | detik epoch | lihat aturan ts | |
| `device_id` | string | | pola | |
| `boot_id` | string | | pola | |
| `seq` | integer | | 0..4294967295 | counter telemetry |
| `utility.v` | number | V | 0..26 | tegangan adaptor, sebelum relay CH1 |
| `utility.i` | number | A | -0,1..3,2 | negatif kecil = offset sensor |
| `utility.p` | number | W | -5..85 | v * i |
| `battery.v` | number | V | 0..20 | |
| `battery.i` | number | A | -3,2..3,2 | positif mengisi, negatif mengosongkan |
| `battery.p` | number | W | -70..70 | tanda sama dengan i |
| `load_p` | number | W | 0..85 | utility aktif: `max(0, utility.p)`; baterai aktif: `max(0, -battery.p)` |
| `active_source` | string | | `utility` \| `battery` | |
| `load_level` | integer | | 1 \| 2 | 1 bila `load_p < 18`, 2 bila `>= 18` |
| `soc_pct` | number | % | 0..100 | |
| `energy_wh_remaining` | number | Wh | 0..84 | sampai batas DoD (dengan DoD 50 % maksimal 42) |
| `runtime_min_est` | number \| null | menit | 0..10080 | wajib ada; `null` bila `load_p < 0,5 W` |
| `alarms.utility_down` | boolean | | | level, bukan edge |
| `alarms.battery_low` | boolean | | | SOC <= 60 % atau V < 11,5 V saat mengosongkan |
| `alarms.battery_critical` | boolean | | | V < 11,0 V saat mengosongkan |
| `rssi` | integer | dBm | -127..0 | nilai saat pengukuran |
| `uptime_s` | integer | detik | 0..4294967295 | |

Presisi yang disarankan saat serialisasi (bukan aturan validasi): tegangan dan arus 3 desimal, daya dan energi 2 desimal, SOC dan runtime 1 desimal.

Catatan: `alarms.battery_critical` ditambahkan di luar daftar awal spec agar banner dashboard konsisten dengan event `battery_critical`.

## Event

Schema: `schema/event.schema.json`. Semua field wajib.

| Field | Keterangan |
|---|---|
| `schema_version`, `ts`, `device_id`, `boot_id` | seperti telemetry |
| `seq` | counter event (terpisah), mulai 0 saat boot |
| `type` | enum tertutup, lihat tabel |
| `detail` | teks untuk manusia, 0 sampai 120 karakter, tanpa karakter kontrol (tab, baris baru). Konsumen tidak boleh mem-parse. |
| `snapshot` | `utility_v` (V), `battery_v` (V), `battery_i` (A, bertanda), `load_p` (W), `soc_pct` (%), `active_source`. Nilai setelah kejadian berlaku. |

| `type` | Severity | Kapan dikirim | Contoh `detail` |
|---|---|---|---|
| `boot` | info | sekali per boot setelah MQTT connect pertama, seq event 0 | `reset=POWERON fw=1.0.0` |
| `utility_down` | warning | utility dinyatakan mati (setelah debounce), sebelum transfer | `V adaptor < 10.5 V selama 300 ms` |
| `ats_transfer` | info | setelah relay selesai pindah. Sumber tujuan = `snapshot.active_source` | `utility->battery` |
| `utility_restored` | info | utility stabil kembali (histeresis), sebelum transfer balik | `V adaptor > 11.5 V stabil 5 s` |
| `battery_low` | warning | `alarms.battery_low` berubah false ke true | `SOC <= 60 %` |
| `battery_low_cleared` | info | `alarms.battery_low` berubah true ke false | |
| `battery_critical` | critical | `alarms.battery_critical` berubah false ke true | `V baterai < 11.0 V` |
| `battery_critical_cleared` | info | `alarms.battery_critical` berubah true ke false | |

Urutan saat PLN mati: `utility_down` (seq n) lalu `ats_transfer` (seq n+1). Saat pulih: `utility_restored` lalu `ats_transfer`. Severity tidak ada di payload; diturunkan dari `type` lewat `EVENT_SEVERITY` dan ditulis Apps Script ke Sheet.

## Status (retained, LWT)

Schema: `schema/status.schema.json` (`oneOf` online/offline).

Online, dipublish firmware tepat setelah MQTT connect (QoS 0, retained):

```json
{ "schema_version": 1, "state": "online", "device_id": "em-proto-01", "boot_id": "3fa92c10", "ts": 1794707965, "fw_version": "1.0.0" }
```

Offline, didaftarkan sebagai LWT saat connect (QoS 1, retained), dikirim broker saat koneksi hilang:

```json
{ "schema_version": 1, "state": "offline", "device_id": "em-proto-01", "boot_id": "3fa92c10" }
```

Keputusan:
- Payload LWT ditetapkan saat connect sehingga statis. Karena itu offline **tidak boleh** membawa `ts` (schema menolaknya). Konsumen memakai waktu terima sebagai perkiraan waktu putus, dan lebih baik memakai `ts` telemetry terakhir sebagai "terakhir terlihat".
- `boot_id` ada di offline agar konsumen tahu sesi mana yang putus. Bila online dari boot baru sudah diterima, offline dengan `boot_id` lama diabaikan.
- Firmware boleh mempublish payload offline yang sama secara manual sebelum disconnect yang disengaja.
- Status online retained bisa berumur lama; dashboard menentukan "online" dari gabungan status dan umur telemetry terakhir (saran: data dianggap basi bila umur lebih dari 10 detik, yaitu 5 interval).
- Saran keepalive MQTT firmware 15 detik, sehingga LWT terkirim sekitar 20 detik setelah perangkat hilang. Perlu diverifikasi di perangkat.

## Pipeline validasi bridge

Urutan untuk setiap pesan MQTT telemetry dan event:

1. Ukuran payload <= 1024 byte, selain itu `PAYLOAD_TOO_LARGE`.
2. Parse JSON, gagal `INVALID_JSON`.
3. `schema_version` bukan versi yang didukung: `UNSUPPORTED_SCHEMA_VERSION`.
4. JSON Schema: `SCHEMA_INVALID`.
5. Jendela ts: `TS_TOO_OLD` atau `TS_IN_FUTURE`.
6. Dedup dengan `dedupKey` (di memori, saran simpan minimal 30 menit atau 10.000 kunci terakhir): duplikat dibuang diam-diam.

Langkah 1 sampai 5 tersedia sebagai `validateRaw(kind, payload, { nowS })`. Pesan yang ditolak dicatat di log (kode dan potongan pendek), tidak diteruskan. Bridge meneruskan objek apa adanya (tidak mengubah isi, tidak menambah field); sanitasi Sheet dilakukan Apps Script.

## API Apps Script

Satu URL Web App (`.../exec`). Apps Script selalu menjawab HTTP 200 (ContentService tidak bisa mengatur status), jadi keberhasilan ditentukan dari field `ok`. Klien harus mengikuti redirect 302 ke `script.googleusercontent.com` (fetch Node mengikuti secara default).

### Token

- Satu token rahasia, 32 sampai 128 karakter `[A-Za-z0-9_-]`, disimpan di Script Properties `API_TOKENS` (dipisah koma agar bisa dua token saat rotasi). Di sisi server: env bridge dan env route handler Next.js. Tidak pernah dikirim ke browser, tidak pernah di repo.
- doPost: field `token` di body JSON.
- doGet: parameter query `token` (Web App tidak bisa membaca header). Karena token ada di URL, URL lengkap tidak boleh dicatat di log klien dan hanya dipanggil dari server.
- Token salah atau tidak ada: `UNAUTHORIZED`. Pembandingan token di Apps Script dilakukan pada seluruh string (bukan prefix).
- Rotasi: tambah token baru ke `API_TOKENS`, ganti env bridge dan web, lalu hapus token lama.

### Urutan pemeriksaan (revisi 1.0.1)

Kode error dari pemeriksaan pertama yang gagal yang dikembalikan; pemeriksaan berikutnya tidak dijalankan.

doPost:

1. Body kosong atau bukan teks: `BAD_REQUEST`.
2. Body > 512 KB: `PAYLOAD_TOO_LARGE`.
3. Bukan JSON, atau bukan objek JSON: `BAD_REQUEST` (token ada di dalam body, jadi parse harus lebih dulu).
4. Token: `UNAUTHORIZED`.
5. Bentuk body: `readings` atau `events` bukan array, atau ada properti top-level selain `token`, `readings`, `events`: `BAD_REQUEST` (pesan menyebut nama properti).
6. `readings` > 500 atau `events` > 100: `PAYLOAD_TOO_LARGE`.
7. Lock: `LOCK_TIMEOUT`. Lalu validasi per item (lihat doPost).

doGet:

1. Token: `UNAUTHORIZED`. Token diperiksa sebelum apa pun agar klien tanpa token tidak bisa memetakan action atau parameter.
2. `action` tidak ada atau tidak dikenal: `INVALID_ACTION`.
3. `device_id` tidak sesuai pola: `INVALID_PARAM`.
4. Parameter khusus action (urutan bebas di dalam langkah ini): `INVALID_PARAM`.
5. Batas jumlah titik atau baris: `RANGE_TOO_LARGE`.

### Format respons

Sukses:

```json
{ "ok": true, "data": { }, "meta": { "schema_version": 1, "server_ts": 1794708001, "cached": false } }
```

Gagal:

```json
{ "ok": false, "error": { "code": "INVALID_PARAM", "message": "from harus integer epoch detik", "retryable": false }, "meta": { "schema_version": 1, "server_ts": 1794708001, "cached": false } }
```

| Kode error | retryable | Arti |
|---|---|---|
| `UNAUTHORIZED` | false | token tidak ada atau salah |
| `BAD_REQUEST` | false | body bukan JSON atau bentuk body salah (tanpa `readings`/`events` array) |
| `PAYLOAD_TOO_LARGE` | false | body > 512 KB, `readings` > 500, atau `events` > 100 |
| `INVALID_ACTION` | false | `action` doGet tidak dikenal atau tidak ada |
| `INVALID_PARAM` | false | parameter doGet salah (tipe, nilai enum, `from >= to`) |
| `RANGE_TOO_LARGE` | false | jumlah titik atau baris melebihi batas |
| `LOCK_TIMEOUT` | true | `LockService` tidak dapat lock dalam 10 detik |
| `INTERNAL` | true | error tak terduga (pesan tanpa stack trace) |
| `UPSTREAM_UNAVAILABLE` | true | hanya dari route handler web, tidak pernah dari Apps Script (lihat Route handler web) |

Tabel `retryable` tersedia sebagai `API_ERROR_RETRYABLE` (kode Apps Script) dan `ROUTE_ERROR_RETRYABLE` (kode route web) di `schema/index.js`; tipe `ApiErrorCode` dan `RouteErrorCode` di `types.ts`.

Panduan bridge: kesalahan jaringan, HTTP non-200, respons bukan JSON, `LOCK_TIMEOUT`, `INTERNAL`: retry dengan backoff. `UNAUTHORIZED`: simpan antrian, retry dengan backoff panjang, log keras (konfigurasi salah, data jangan dibuang). `PAYLOAD_TOO_LARGE`: pecah batch. `BAD_REQUEST`: bug, log dan buang batch.

### Route handler web (revisi 1.0.1)

Route handler Next.js (`/api/latest`, `/api/range`, `/api/events`, `/api/export`) memakai amplop yang sama (`ok`, `data` atau `error`, `meta`; tipe `RouteError`), tetapi dengan status HTTP sungguhan. Kode dari Apps Script diteruskan apa adanya (kode, pesan, `retryable`). Route sendiri menghasilkan:

- `INVALID_PARAM` untuk parameter browser yang gagal validasi sebelum Apps Script dipanggil.
- `UPSTREAM_UNAVAILABLE` (retryable true) bila Apps Script tidak terjangkau: kesalahan jaringan atau DNS, timeout (saran 20 detik), atau HTTP 5xx atau 429 dari Google.
- `INTERNAL` (retryable true) bila Apps Script menjawab HTTP lain selain 200 (misalnya 401, 403, 404 karena URL atau akses deployment salah) atau isi respons bukan JSON amplop kontrak (misalnya halaman login HTML). Ini biasanya salah konfigurasi.

| Kode | HTTP route web |
|---|---|
| `INVALID_PARAM`, `INVALID_ACTION`, `BAD_REQUEST` | 400 |
| `RANGE_TOO_LARGE`, `PAYLOAD_TOO_LARGE` | 413 |
| `UNAUTHORIZED` | 502 (token server salah adalah masalah konfigurasi server, bukan izin browser) |
| `INTERNAL` | 502 |
| `LOCK_TIMEOUT`, `UPSTREAM_UNAVAILABLE` | 503 |

Pemetaan ini tersedia sebagai `ROUTE_ERROR_HTTP_STATUS` di `schema/index.js`. Respons error route tidak di-cache (`cache-control: no-store`). Bridge tidak pernah menerima `UPSTREAM_UNAVAILABLE`; kegagalan jaringan di bridge tetap ditangani sebagai retry biasa.

### doPost

Content-Type `application/json` (Apps Script membaca `e.postData.contents`). Schema body: `schema/post-body.schema.json`.

```json
{
  "token": "<rahasia>",
  "readings": [ { "...": "objek telemetry persis seperti dari MQTT" } ],
  "events": [ { "...": "objek event persis seperti dari MQTT" } ]
}
```

- `readings` dan `events` wajib ada (boleh array kosong). Maksimal 500 readings, 100 events, total 512 KB. Bridge mengirim batch telemetry tiap 15 detik (sekitar 8 item) dan event segera (`readings: []`).
- Apps Script memvalidasi setiap item sesuai schema (validasi manual setara, uji dengan fixture). Item tidak valid ditolak sendiri-sendiri tanpa menggagalkan item lain. Body yang bentuknya salah ditolak seluruhnya dengan `BAD_REQUEST`, termasuk properti top-level tambahan (schema `additionalProperties: false`, fixture `invalid/post-body.extra-property.json`; validator paket memberi `SCHEMA_INVALID`, Apps Script menjawab `BAD_REQUEST`).
- Idempoten: item dengan kunci dedup yang sudah tersimpan dihitung `duplicate` dan tidak ditulis ulang. Deteksi duplikat wajib berlaku minimal untuk kunci yang diterima dalam 24 jam terakhir. Mekanisme resmi ada di bagian Dedup Apps Script.
- Penulisan dalam `LockService` dengan `setValues` per sheet (satu panggilan per sheet per request).

Respons `data`:

```json
{
  "readings": { "received": 8, "accepted": 7, "duplicate": 1, "rejected": 0 },
  "events": { "received": 1, "accepted": 1, "duplicate": 0, "rejected": 0 },
  "rejected_items": [ { "kind": "reading", "index": 3, "code": "SCHEMA_INVALID", "message": "/soc_pct must be <= 100" } ]
}
```

`received = accepted + duplicate + rejected`. Item yang terulang di dalam satu batch juga dihitung `duplicate` (kemunculan pertama yang diterima). `rejected_items` maksimal 50 entri; angka hitungan yang menentukan. Kode item: `SCHEMA_INVALID`, `UNSUPPORTED_SCHEMA_VERSION`, `TS_IN_FUTURE`. Bila `ok: true`, bridge menghapus seluruh batch dari antrian (item yang ditolak tidak di-retry, hanya dicatat).

### Dedup Apps Script (revisi 1.0.1)

Mekanisme resmi: rentang `seq` per aliran disimpan di Script Properties, dibaca dan ditulis di dalam lock yang sama dengan penulisan baris.

- Kunci properti: `dd|{kind}|{device_id}|{boot_id}` dengan `kind` = `telemetry` atau `event`.
- Nilai: JSON `{ "u": <epoch detik update terakhir>, "r": [[lo, hi], ...] }`, daftar rentang `seq` inklusif yang sudah tersimpan, terurut dan digabung. Aliran tanpa celah cukup satu rentang.
- Item duplikat bila `seq`-nya ada di salah satu rentang aliran tersebut.
- State ditulis setelah baris berhasil ditulis. Kegagalan di antara keduanya menyebabkan duplikat di Sheet saat retry, tidak pernah data hilang.

Batas yang diterima:

| Batas | Nilai | Akibat bila terlampaui |
|---|---|---|
| Rentang per aliran | 200 (`DEDUP_MAX_RANGES`) | rentang dengan `seq` terendah dibuang; `seq` lama dari aliran yang sangat terfragmentasi (lebih dari 200 celah dalam satu boot) bisa diterima ulang sebagai baris ganda |
| Umur aliran tanpa update | 2 hari (`DEDUP_STREAM_MAX_AGE_S`), dibersihkan trigger harian | item dari aliran yang sudah dibersihkan diterima ulang bila dikirim lagi. Syarat 24 jam tetap terpenuhi |
| Jumlah aliran | 1000 (`DEDUP_MAX_STREAMS`), yang paling lama tidak diperbarui dibuang | sama seperti baris di atas |
| Kuota Script Properties | 9 KB per nilai, 500 KB total (batas Google) | 200 rentang sekitar 5 KB, aman per nilai. Aliran normal kurang dari 100 byte; total hanya mendekati batas bila banyak aliran sangat terfragmentasi |
| State rusak (JSON tidak valid) | dianggap kosong | item berikutnya diterima, mungkin duplikat |

Karena `boot_id` baru setiap boot, aliran baru dibuat per boot dan `seq` yang mulai lagi dari 0 tidak bentrok. Dedup bridge (di memori) tetap lapisan pertama; dedup Apps Script menangani retry batch dari antrian bridge.

### doGet

Parameter umum: `action` (wajib), `token` (wajib), `device_id` (opsional, pola `device_id`). Semua waktu epoch detik integer. Parameter yang tidak dikenal diabaikan.

Default bila `device_id` tidak diberikan (revisi 1.0.1):

| Action | Default |
|---|---|
| `latest`, `range`, `export_csv kind=readings` | `device_id` dari reading terbaru (sheet `readings`, lalu `readings_1m`); `null` bila belum ada data sama sekali |
| `events`, `export_csv kind=events` | semua perangkat (tidak difilter) |

Alasan: grafik dan readings tidak bisa mencampur perangkat dalam satu deret, sedangkan setiap baris event membawa `device_id` sendiri.

**Sanitasi saat dibaca kembali (revisi 1.0.1).** Respons JSON doGet (`latest`, `range`, `events`) berisi nilai asli: apostrof penanda sanitasi dibuang (`unsanitizeCell`, hanya bila apostrof diikuti `=`, `+`, `-`, `@`, tab, atau CR). CSV berisi nilai yang disanitasi ulang (`sanitizeCell`) karena CSV dibuka di Excel atau Sheets yang mengevaluasi formula. Keterbatasan yang diterima: `detail` asli yang memang diawali apostrof lalu salah satu karakter tersebut kehilangan apostrofnya saat dibaca sebagai JSON. Bila Sheets sendiri sudah membuang apostrof saat `setValues`, `unsanitizeCell` tidak mengubah apa pun (perlu diverifikasi di Apps Script asli).

#### `action=latest`

Parameter: `device_id` opsional.

```json
{ "reading": { "...": "objek Telemetry lengkap" }, "received_at": 1794708000 }
```

`reading` dan `received_at` bernilai `null` bila belum ada data. Cache maksimal 5 detik.

#### `action=range`

| Parameter | Wajib | Default | Aturan |
|---|---|---|---|
| `from` | tidak | `to - 3600` | integer, inklusif |
| `to` | tidak | waktu server | integer, eksklusif, `from < to` |
| `downsample` | tidak | `auto` | `auto`, `raw`, `1m`, `5m`, `15m`, `1h` |

Resolusi `auto` berdasarkan rentang yang diminta `to - from` (sebelum penyejajaran): <= 2 jam `raw`, <= 2 hari `1m`, <= 14 hari `15m`, lebih dari itu `1h`.

**Penyejajaran bucket (revisi 1.0.1).** Setelah resolusi ditentukan, untuk resolusi ber-bucket rentang dilebarkan ke luar menjadi bucket utuh pada grid epoch UTC: `from = floor(from / bucket_s) * bucket_s`, `to = ceil(to / bucket_s) * bucket_s` (fungsi `alignRange`). Rentang efektif tetap `[from, to)` (from inklusif, to eksklusif) dan dikembalikan di respons. Akibatnya setiap titik adalah bucket utuh, `ts` titik tidak pernah lebih kecil dari `from` efektif, dan hasilnya sama baik bucket dihitung dari `readings_1m` maupun dari `readings`. Bucket terakhir bisa berisi data parsial bila `to` efektif melewati waktu server. Untuk `raw` tidak ada penyejajaran: reading dengan `from <= ts < to`. Grid 1 jam UTC sama dengan grid jam WIB karena selisihnya 7 jam penuh.

Batas: jumlah titik maksimal 6000. Untuk `raw` dihitung dari jumlah reading aktual; untuk bucket dari `(to - from) / bucket_s` setelah penyejajaran. Melebihi: `RANGE_TOO_LARGE`.

**Data di luar retensi (revisi 1.0.1).** Bukan error. Respons berisi titik yang masih ada saja (bisa kosong), ditambah field opsional `available_from` di `data`:

- `raw`: data mentah tersimpan selama `RAW_RETENTION_DAYS` (default 3 hari); `available_from = server_now - RAW_RETENTION_DAYS * 86400`.
- Ber-bucket: `readings_1m` tersimpan di sheet utama selama `AGG_RETENTION_DAYS` (default 120 hari); yang lebih tua dipindah ke spreadsheet arsip bulanan yang tidak dibaca API. `available_from = server_now - AGG_RETENTION_DAYS * 86400`.
- Nilai dibulatkan ke bawah ke menit. `available_from` hanya ada bila `from` efektif < `available_from`. Nilainya perkiraan (pembersihan berjalan harian, jadi data sedikit lebih tua mungkin masih ada). Dashboard menampilkan catatan bahwa data lebih lama tidak tersedia atau diarsipkan. Klien harus toleran bila field tidak ada.
- `export_csv kind=readings` mengikuti aturan yang sama tanpa penanda (CSV berisi baris yang ada saja).

Respons:

```json
{
  "device_id": "em-proto-01",
  "from": 1794704400, "to": 1794708000,
  "downsample": "1m", "bucket_s": 60,
  "points": [ {
    "ts": 1794704400, "n": 30,
    "utility": { "v": 12.07, "i": 1.011, "p": 12.2 },
    "battery": { "v": 13.61, "i": 0.21, "p": 2.86 },
    "load_p": 12.2, "soc_pct": 96.3, "energy_wh_remaining": 38.9, "runtime_min_est": 191.3,
    "active_source": "utility", "load_level": 1,
    "alarms": { "utility_down": false, "battery_low": false, "battery_critical": false },
    "rssi": -61
  } ]
}
```

`downsample` di respons adalah nilai hasil resolusi (tidak pernah `auto`). `from` dan `to` di respons adalah rentang efektif setelah penyejajaran. `device_id` bernilai `null` dan `points` kosong bila belum ada data. `points` urut naik menurut `ts`. Bucket tanpa data tidak dikirim (celah tetap celah). Tipe: `RangePoint` di `types.ts`.

Aturan agregasi per bucket (per `device_id`):

| Field | Agregasi |
|---|---|
| `ts` | awal bucket: `floor(ts / bucket_s) * bucket_s` (raw: ts reading) |
| `n` | jumlah reading mentah dalam bucket (raw: 1) |
| `utility.*`, `battery.*`, `load_p`, `soc_pct`, `energy_wh_remaining` | rata-rata aritmetika (dari agregat 1m: rata-rata berbobot `n`) |
| `runtime_min_est` | rata-rata nilai yang tidak null; `null` bila semua null |
| `active_source` | milik reading dengan `ts` terbesar di bucket |
| `load_level` | maksimum |
| `alarms.*` | OR (true bila ada satu reading true) |
| `rssi` | rata-rata dibulatkan ke integer |

Pembulatan keluaran: tegangan dan arus 3 desimal, daya dan energi 2 desimal, SOC dan runtime 1 desimal. Bucket `5m`, `15m`, `1h` dihitung dari sheet `readings_1m`. Menit yang belum teragregasi (data terbaru) harus dihitung dari `readings` saat itu juga, sehingga respons selalu mencakup data terbaru. Cache: 30 detik untuk `raw` dan `1m`, 300 detik untuk yang lebih kasar.

#### `action=events`

| Parameter | Default | Aturan |
|---|---|---|
| `from` | tidak dibatasi | integer, inklusif |
| `to` | tidak dibatasi | integer, eksklusif |
| `type` | semua | daftar `type` dipisah koma; nilai tidak dikenal: `INVALID_PARAM` |
| `limit` | 100 | 1 sampai 500 |
| `device_id` | semua perangkat | |

Urutan terbaru dulu (`ts` turun, lalu `seq` turun). Halaman berikutnya: kirim `to` = `ts` event terakhir yang diterima (event dengan `ts` sama bisa terulang; dedup di klien dengan `device_id|boot_id|seq`).

```json
{ "events": [ { "...": "objek Event", "severity": "warning", "received_at": 1794708001 } ], "has_more": false }
```

Cache maksimal 10 detik.

#### `action=export_csv`

| Parameter | Default | Aturan |
|---|---|---|
| `kind` | `readings` | `readings` atau `events` |
| `from`, `to` | `to - 86400`, waktu server | seperti `range` |
| `downsample` | `auto` | hanya untuk `readings`, aturan sama dengan `range` |
| `type` | semua | hanya untuk `events` |
| `device_id` | `readings`: perangkat reading terbaru; `events`: semua perangkat | lihat tabel default di doGet |

Untuk `kind=events`, `from`/`to` memakai default yang sama (`to - 86400` sampai waktu server) dan tidak disejajarkan.

Batas 50.000 baris data, lebih: `RANGE_TOO_LARGE`. Respons dibungkus JSON agar error seragam; route handler Next.js mengubahnya menjadi unduhan file.

Nama file (revisi 1.0.1): `energy-{kind}-{device}-{from}-{to}.csv`

- `{kind}`: `readings` atau `events`.
- `{device}`: `device_id` yang dipakai sebagai filter; `all` bila tidak ada filter perangkat (`kind=events` tanpa `device_id`, atau `kind=readings` saat belum ada data sama sekali).
- `{from}`, `{to}`: rentang efektif (readings: setelah penyejajaran) dalam UTC, format `YYYYMMDDTHHMMZ`.
- Contoh: `energy-readings-em-proto-01-20261115T0000Z-20261116T0000Z.csv`, `energy-events-all-20261115T0000Z-20261116T0000Z.csv`.
- Hanya berisi `a-z`, `0-9`, `-`, `T`, `Z`, dan `.`, sehingga aman untuk header `Content-Disposition`.

```json
{ "filename": "energy-readings-em-proto-01-20261115T0000Z-20261116T0000Z.csv", "content_type": "text/csv", "rows": 1440, "csv": "ts,time_utc,..." }
```

Format CSV: UTF-8 tanpa BOM, pemisah koma, desimal titik, baris pertama header, akhir baris CRLF, kutip ganda sesuai RFC 4180 bila perlu. Boolean `true`/`false`, null sebagai sel kosong. `time_utc` format `YYYY-MM-DDTHH:MM:SSZ`, `time_wib` format `YYYY-MM-DD HH:MM:SS` zona Asia/Jakarta. Sel teks disanitasi seperti di Sheet (awalan apostrof, `sanitizeCell`) untuk mencegah injeksi formula di Excel. Sanitasi diterapkan pada nilai asli (setelah `unsanitizeCell`), sehingga tidak pernah ada apostrof ganda.

Kolom `kind=readings` (urutan tetap, satu baris per titik `range`):

`ts, time_utc, time_wib, device_id, n, utility_v, utility_i, utility_p, battery_v, battery_i, battery_p, load_p, active_source, load_level, soc_pct, energy_wh_remaining, runtime_min_est, alarm_utility_down, alarm_battery_low, alarm_battery_critical, rssi`

Kolom `kind=events` (urutan naik menurut `ts`):

`ts, time_utc, time_wib, device_id, boot_id, seq, type, severity, detail, utility_v, battery_v, battery_i, load_p, soc_pct, active_source`

## Struktur Spreadsheet

Baris 1 setiap sheet adalah header dengan nama kolom persis seperti di bawah. Zona waktu spreadsheet Asia/Jakarta. Kolom `time` berisi objek Date (informasi untuk manusia); API selalu memakai `ts`. Kolom teks (`device_id`, `boot_id`, `active_source`, `type`, `severity`, `detail`) diformat plain text (`setNumberFormat('@')`) agar Sheets tidak mengonversi, misalnya `boot_id` `12e45678` menjadi angka. Boolean ditulis sebagai boolean Sheets, `null` sebagai sel kosong. `received_at` adalah waktu Apps Script menulis (epoch detik).

### Sheet `readings` (data mentah, retensi 3 hari)

| Kol | Nama | Kol | Nama |
|---|---|---|---|
| A | `ts` | M | `active_source` |
| B | `time` | N | `load_level` |
| C | `device_id` | O | `soc_pct` |
| D | `boot_id` | P | `energy_wh_remaining` |
| E | `seq` | Q | `runtime_min_est` |
| F | `utility_v` | R | `alarm_utility_down` |
| G | `utility_i` | S | `alarm_battery_low` |
| H | `utility_p` | T | `alarm_battery_critical` |
| I | `battery_v` | U | `rssi` |
| J | `battery_i` | V | `uptime_s` |
| K | `battery_p` | W | `received_at` |
| L | `load_p` | X | `schema_version` |

24 kolom x 43.200 baris per hari x 3 hari = sekitar 3,1 juta sel.

### Sheet `readings_1m` (agregat per menit, jangka panjang)

`bucket_ts, time, device_id, n, utility_v, utility_i, utility_p, battery_v, battery_i, battery_p, load_p, active_source, load_level, soc_pct, energy_wh_remaining, runtime_min_est, alarm_utility_down, alarm_battery_low, alarm_battery_critical, rssi` (kolom A sampai T).

Agregasi mengikuti tabel di `action=range` dengan `bucket_s = 60`. Satu baris per `device_id` per menit. 20 kolom x 1.440 baris per hari = 28.800 sel per hari (sekitar 10 juta sel dalam 340 hari; arsip bulanan oleh apps-script-dev). Menit diagregasi setelah melewati jendela ts: menit yang berakhir lebih dari 20 menit lalu (`AGG_SETTLE_S = 1200`, lebih besar dari jendela bridge 900 detik), lewat trigger waktu tiap 15 menit. `AGG_WATERMARK` di Script Properties menandai batas: menit dengan `bucket_ts < AGG_WATERMARK` sudah ada di `readings_1m`. `range` membaca `readings_1m` di bawah watermark dan menghitung dari `readings` di atasnya.

**Data terlambat (revisi 1.0.1, keputusan final).** Reading yang tiba setelah menitnya teragregasi (`ts < AGG_WATERMARK`) tetap disimpan di `readings` tetapi tidak mengubah `readings_1m`; tidak ada agregasi ulang. Konsekuensi: reading itu terlihat di `range` `raw` selama retensi mentah, tidak terlihat di resolusi ber-bucket, dan `n` agregat menit itu lebih kecil dari jumlah reading sebenarnya. Ini hanya terjadi bila antrian retry bridge mengirim data lebih dari sekitar 20 menit setelah `ts` (misalnya Apps Script lama tidak bisa dihubungi). Alasan: agregasi ulang membutuhkan pencarian dan penulisan ulang baris `readings_1m` di dalam doPost, mahal dan berisiko bentrok dengan trigger. Baris mentah dihapus retensi bila `ts < min(now - RAW_RETENTION_DAYS * 86400, AGG_WATERMARK)`.

### Sheet `events` (tanpa batas retensi)

`ts, time, device_id, boot_id, seq, type, severity, detail, snap_utility_v, snap_battery_v, snap_battery_i, snap_load_p, snap_soc_pct, snap_active_source, received_at, schema_version` (kolom A sampai P).

### Sanitasi injeksi formula

Setiap nilai string yang ditulis ke sel (Sheet maupun CSV) dan diawali `=`, `+`, `-`, `@`, tab, atau carriage return diberi awalan apostrof `'`. Angka dan boolean tidak diubah. Referensi: `sanitizeCell` di `schema/index.js` (Apps Script menyalin logika yang sama). Field yang berpola ketat (`device_id`, `boot_id`, enum) tidak mungkin diawali karakter tersebut, tetapi sanitasi tetap diterapkan ke semua sel teks sebagai pertahanan berlapis. Sanitasi dilakukan oleh Apps Script, bukan bridge. Aturan saat data dibaca kembali (JSON: apostrof dibuang, CSV: disanitasi ulang) ada di bagian doGet.

## Versi kontrak

- Satu nomor versi untuk seluruh kontrak: payload MQTT, body dan respons API Apps Script, kolom Sheet, CSV. Nilai sekarang `schema_version = 1`, ada di setiap telemetry, event, status, dan di `meta` respons API.
- Karena `additionalProperties: false`, perubahan apa pun yang mengubah hasil validasi (menambah atau menghapus field, mengubah tipe, rentang, pola, enum) atau mengubah makna field, kolom Sheet, atau kolom CSV menaikkan versi menjadi N+1. Perubahan dokumentasi yang tidak mengubah validasi maupun makna tidak menaikkan versi.
- Konsumen menerima versi di `SUPPORTED_SCHEMA_VERSIONS`; versi lain ditolak `UNSUPPORTED_SCHEMA_VERSION` (tidak dianggap sekadar schema invalid, agar mudah didiagnosis).
- Versi paket `schema/package.json` (semver) mencatat revisi dokumen dan helper: major sama dengan `schema_version`; patch untuk klarifikasi perilaku, helper, fixture, kode error khusus route web, atau field respons API opsional yang aman diabaikan klien lama. Patch tidak mengubah payload MQTT, kolom Sheet, maupun kolom CSV, dan tidak menaikkan `schema_version`. Setelah paket berubah, `web` perlu `npm install` ulang (paket disalin karena `install-links=true`).

Prosedur perubahan:

1. Hanya contract-architect atau orkestrator yang mengubah `schema/` dan dokumen ini. Agent lain yang butuh perubahan mengajukannya ke orkestrator.
2. Buat schema versi baru (`$id` dengan `/v2/`, `const` versi baru), perbarui `types.ts`, `index.js`, fixture, dan `manifest.json`, lalu `npm run build` dan `npm test`.
3. Tambah entri di Riwayat perubahan di bawah.
4. Rilis bertahap: konsumen dulu (bridge, Apps Script, web) menerima N dan N+1, lalu produsen (firmware, simulator) pindah ke N+1, lalu dukungan N dihapus. Kolom Sheet baru hanya ditambahkan di ujung kanan.

### Riwayat perubahan

| Versi | Tanggal | Perubahan |
|---|---|---|
| 1 (paket 1.0.0) | 2026-11-15 | Versi awal. Tambahan dari spec: `schema_version`, `boot_id`, `alarms.battery_critical`, event `battery_critical_cleared`, counter `seq` terpisah per aliran. |
| 1 (paket 1.0.1) | 2026-11-15 | Klarifikasi setelah Fase 2, payload MQTT tetap. QoS publish perangkat 0 untuk telemetry, event, dan status online (LWT tetap QoS 1 retained). Urutan pemeriksaan doPost dan doGet (token sebelum action). Properti top-level ekstra di body doPost: `BAD_REQUEST`. Default `device_id` per action (`export_csv kind=events`: semua perangkat) dan pola nama file CSV. Penyejajaran bucket `from`/`to` ke luar. Field opsional `available_from` di respons `range`. Sanitasi saat dibaca kembali. Dedup Apps Script lewat Script Properties sebagai mekanisme resmi beserta batasnya. Data terlambat tidak mengubah agregat. Kode `UPSTREAM_UNAVAILABLE` dan pemetaan HTTP status route web. Helper `unsanitizeCell`, `alignRange`, dan tabel error di `index.js`; tipe `RouteErrorCode`, `RouteError`; fixture `post-body.extra-property.json`. |
