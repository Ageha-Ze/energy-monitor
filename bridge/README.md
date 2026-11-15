# Bridge MQTT ke Apps Script

Apps Script tidak bisa subscribe MQTT, jadi bridge ini subscribe topik perangkat, memvalidasi, lalu mengirim ke doPost Apps Script. Kontrak: `docs/data-contract.md` dan `schema/` (validator dipakai langsung dari paket `energy-monitor-contract`, tidak disalin).

Isi direktori:

- `src/` bridge (`index.js` entry point)
- `mock-appsscript.js` tiruan API Apps Script untuk uji tanpa Google
- `scripts/local-broker.js` broker MQTT lokal (aedes) untuk uji offline
- `Dockerfile`, `ecosystem.config.cjs` (pm2), `.env.example`

## Alur

1. Subscribe `{TOPIC_PREFIX}/telemetry` (QoS 0), `/event` dan `/status` (QoS 1). Perangkat publish QoS 0 (kontrak 1.0.1), jadi QoS efektif 0 kecuali LWT. Event yang hilang di jaringan tidak bisa dipulihkan bridge; dedup tetap per `kind|device_id|boot_id|seq` dan tidak bergantung pada QoS.
2. Pipeline kontrak: ukuran <= 1024 byte, JSON, `schema_version`, JSON Schema, jendela ts (900 detik lalu, 60 detik depan), dedup `kind|device_id|boot_id|seq` (LRU dengan TTL, default 30 menit atau 20.000 kunci). Yang ditolak dicatat di log (kode dan potongan pendek) lalu dibuang.
3. Telemetry dikumpulkan dan dikirim per `BATCH_INTERVAL_MS` (default 15 detik, maksimal 500 per batch). Event dikirim segera dalam batch sendiri (`readings: []`).
4. Status hanya dicatat di log (online, offline/LWT; offline dari `boot_id` lama setelah online baru diabaikan).
5. Setiap batch masuk antrian persisten (`QUEUE_FILE`, tulis atomik: file sementara, fsync, rename). Antrian tahan restart. Batas `QUEUE_MAX_ITEMS`: bila penuh, reading tertua dibuang dulu, event paling akhir.
6. Pengiriman satu per satu, batch berisi event didahulukan. Kegagalan menghentikan sementara semua pengiriman (backoff global, eksponensial dengan jitter 50 sampai 100 %).

Penanganan respons Apps Script:

| Respons | Tindakan |
|---|---|
| `ok: true` | batch dihapus; item `rejected` dicatat warn |
| jaringan gagal, HTTP non-200, bukan JSON, `LOCK_TIMEOUT`, `INTERNAL` | retry dengan backoff (`RETRY_BASE_MS` sampai `RETRY_MAX_MS`) |
| `UNAUTHORIZED` | data tetap di antrian, log error keras, retry tiap `RETRY_UNAUTHORIZED_MS` |
| `PAYLOAD_TOO_LARGE` | batch dipecah dua (body > 512 KB juga dipecah sebelum dikirim) |
| `BAD_REQUEST` | log error, batch dibuang |
| kode lain | ikut `error.retryable` |

Kirim ulang aman karena Apps Script idempoten (dedup kunci). Token hanya di body POST; log tidak memuat token, URL lengkap, atau password.

## Instalasi dan tes

```
cd bridge
npm install
npm test
```

`npm test` menjalankan unit test (dedup, backoff, antrian persisten, batching, pipeline validasi dengan semua fixture kontrak, klasifikasi respons, retry dispatcher, config), tes kontrak mock, dan satu tes end-to-end: broker aedes, simulator (dari `../simulator/src`), bridge, dan mock dalam satu proses; utility mati lalu pulih plus WiFi putus harus sampai lengkap ke mock, payload rusak ditolak dengan kode yang benar, dua kegagalan `LOCK_TIMEOUT` disuntikkan untuk menguji retry.

Paket kontrak dipasang dari `../schema` dengan `install-links=true` (disalin). Setelah `schema/` berubah, jalankan `npm install` lagi.

## Jalan lokal penuh (tanpa internet)

Salin `.env.example` ke `.env`, lalu isi:

```
MQTT_URL=mqtt://localhost:1883
TOPIC_PREFIX=emon/<hex acak>
APPS_SCRIPT_URL=http://127.0.0.1:8787/exec
APPS_SCRIPT_TOKEN=local-dev-token-not-a-secret-0000000000
```

Empat terminal:

```
npm run broker                       # aedes TCP 1883, WebSocket ws://localhost:8080/mqtt
npm run mock                         # http://127.0.0.1:8787/exec, data di ./data/mock
npm start                            # bridge
cd ../simulator && node src/cli.js --scenario demo --broker local --prefix <TOPIC_PREFIX>
```

Dashboard dapat memakai `ws://localhost:8080/mqtt` untuk live dan mock untuk riwayat (route handler memanggil `http://127.0.0.1:8787/exec` dengan token dev).

Port: broker TCP 1883 (`BROKER_TCP_PORT`), broker WebSocket 8080 path `/mqtt` (`BROKER_WS_PORT`, `BROKER_WS_PATH`), mock 8787 (`MOCK_PORT`).

## Mock Apps Script

Meniru kontrak API: selalu HTTP 200 dengan `{ ok, data | error, meta }`, token di body (doPost) atau query (doGet), validasi per item dengan validator kontrak, dedup, `TS_IN_FUTURE`, batas 500 readings / 100 events / 512 KB, `action=latest|range|events|export_csv` dengan downsample `auto|raw|1m|5m|15m|1h`, agregasi sesuai tabel kontrak, CSV RFC 4180 dengan CRLF dan sanitasi formula. Data disimpan di `MOCK_DATA_DIR/readings.json` dan `events.json`.

Penyuntikan kegagalan (`MOCK_FAIL_RATE` 0..1, `MOCK_FAIL_MODE`):

| Mode | Perilaku |
|---|---|
| `lock` | `LOCK_TIMEOUT` (retryable) |
| `internal` | `INTERNAL` (retryable) |
| `http500` | HTTP 500 HTML |
| `html` | HTTP 200 halaman HTML (seperti halaman error Google) |
| `drop` | koneksi diputus tanpa respons |
| `after_write` | data disimpan lalu koneksi diputus (menguji idempoten) |
| `mix` | acak dari semua di atas |

`MOCK_REDIRECT=true` meniru redirect 302 Apps Script. `MOCK_TOKENS` berisi token dipisah koma; tanpa itu dipakai token dev `local-dev-token-not-a-secret-0000000000` (bukan rahasia, hanya untuk mock).

Perilaku kontrak 1.0.1: urutan cek doPost (body kosong, ukuran, JSON, token, bentuk body termasuk properti top-level ekstra = `BAD_REQUEST`, batas jumlah) dan doGet (token, action, `device_id`, parameter). Bucket `range` disejajarkan dengan `alignRange` ke grid UTC (`raw` tetap `[from, to)`). `available_from` muncul bila `from` lebih tua dari retensi (raw 3 hari, bucket 120 hari; data lebih tua tidak dikembalikan). Nama file CSV `energy-{kind}-{device|all}-{from}-{to}.csv`. Teks event disimpan tersanitasi seperti sel Sheet, JSON mengembalikan nilai asli (`unsanitizeCell`), CSV disanitasi ulang.

Broker lokal mematikan dedupe per klien aedes 1.2 karena bug urutan: pesan retained bisa terbuang bila publish berikutnya tiba lebih dulu.

Perbedaan dari Apps Script asli: tidak ada CacheService (`cached` selalu false), bucket dihitung langsung dari data mentah (bukan dari sheet `readings_1m`), tidak ada retensi 3 hari.

## Ke HiveMQ publik

```
MQTT_URL=mqtt://broker.hivemq.com:1883
APPS_SCRIPT_URL=https://script.google.com/macros/s/<deployment id>/exec
APPS_SCRIPT_TOKEN=<token rahasia, sama dengan API_TOKENS di Script Properties>
```

Host dan port diverifikasi di https://broker.hivemq.com/ pada 2026-11-15: host `broker.hivemq.com`, TCP 1883, TLS TCP 8883, WebSocket 8000, TLS WebSocket 8884 (path `/mqtt`). Broker publik tanpa autentikasi: siapa pun bisa subscribe, dan HiveMQ menyatakan broker ini untuk belajar dan uji, bukan produksi.

## VPS

Docker (konteks build adalah root repo karena butuh `schema/`):

```
docker build -f bridge/Dockerfile -t emon-bridge .
docker run -d --name emon-bridge --restart unless-stopped --env-file bridge/.env -v emon-bridge-data:/app/bridge/data emon-bridge
```

pm2:

```
cd bridge && npm ci --omit=dev
pm2 start ecosystem.config.cjs && pm2 save
```

Jalankan satu instance saja (file antrian tidak dibagi). Jam server harus tersinkron NTP (jendela ts). SIGINT/SIGTERM memicu shutdown rapi: berhenti dari MQTT, telemetry yang tertunda masuk antrian, menunggu request yang sedang berjalan, lalu antrian disimpan. Bila proses mati mendadak, telemetry yang belum masuk batch (maksimal satu interval) hilang; batch dan event yang sudah diantrikan tetap aman.

Log teks default; `LOG_FORMAT=json` untuk agregator log. Ringkasan statistik tiap `STATS_INTERVAL_MS`.
