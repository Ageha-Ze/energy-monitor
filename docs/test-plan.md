# Test plan energy monitor

Versi: 2026-11-15, untuk kontrak v1.0.1 (schema_version 1). Disusun oleh qa-reviewer (Fase 4). Temuan dari review ada di `docs/review-2026-11-15.md`.

Status tiap skenario:

- **otomatis**: sudah ada tes yang menjalankannya (`npm test` atau `node firmware/test/run-tests.mjs`).
- **manual**: dijalankan dengan perintah di bawah tanpa hardware (broker aedes, mock Apps Script, simulator, web dev).
- **perlu perangkat**: butuh ESP32, INA219, relay, baterai. Rujukan rinci: `firmware/NEEDS_DEVICE_TESTING.md` (dan nanti `docs/needs-device-testing.md`, Fase 5).
- **belum ada**: skenario penting yang belum punya tes; perlu dibuat oleh agent pemilik.

Semua perintah ditulis untuk Git Bash di Windows (Node 22). Jalankan dari akar repo kecuali disebut lain.

## Persiapan umum (P0)

Dipakai oleh semua skenario manual.

```bash
cd "/c/Users/Leonovo/web projects/esp32"
export PFX="emon/$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"
export TOK=local-dev-token-not-a-secret-0000000000
echo "$PFX"
```

Terminal yang dibutuhkan (masing-masing tetap terbuka):

| Terminal | Perintah | Port |
|---|---|---|
| T1 broker | `cd bridge && BROKER_TCP_PORT=1883 BROKER_WS_PORT=8080 npm run broker` | 1883, 8080 (`/mqtt`) |
| T2 mock Apps Script | `cd bridge && MOCK_PORT=8787 MOCK_DATA_DIR=./data/mock-qa npm run mock` | 8787 |
| T3 bridge | `cd bridge && MQTT_URL=mqtt://127.0.0.1:1883 TOPIC_PREFIX=$PFX APPS_SCRIPT_URL=http://127.0.0.1:8787/exec APPS_SCRIPT_TOKEN=$TOK BATCH_INTERVAL_MS=5000 QUEUE_FILE=./data/queue-qa.json npm start` | |
| T4 simulator | `cd simulator && node src/cli.js --scenario <nama> --broker mqtt://127.0.0.1:1883 --prefix $PFX --device em-sim-01` | |
| T5 web | `cd web && NEXT_PUBLIC_MQTT_WS_URL=ws://localhost:8080/mqtt NEXT_PUBLIC_TOPIC_PREFIX=$PFX APPS_SCRIPT_URL=http://127.0.0.1:8787/exec APPS_SCRIPT_TOKEN=$TOK npm run dev` | 3000 |

Catatan:

- Bila port sudah dipakai proses lain (cek `netstat -ano | grep LISTEN | grep -E ":(1883|8080|8787|3000) "`), pakai port lain secara konsisten, misalnya 18830, 18080, 18787, 3001 (`npm run dev -- -p 3001`).
- Variabel di baris perintah mengalahkan isi `.env` (Node `--env-file-if-exists` tidak menimpa env yang sudah ada).
- Membaca isi mock: `curl -s "http://127.0.0.1:8787/exec?action=range&token=$TOK&downsample=raw&from=$(( $(date +%s) - 3600 ))&to=$(( $(date +%s) + 60 ))" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(j.ok, j.data.points.length)})"`
- Jangan memasang paket baru dan jangan menjalankan `npm run build` di web pada mesin pengembangan saat ini (disk dan memori terbatas).

## Ringkasan skenario

| ID | Tujuan singkat | Status |
|---|---|---|
| TP-01 | Tes unit dan kontrak semua komponen | otomatis |
| TP-02 | E2E lokal outage plus payload rusak | otomatis (bridge e2e) dan manual |
| TP-03 | Utility mati lalu pulih | otomatis, manual, perlu perangkat |
| TP-04 | Utility mati dan pulih berulang cepat (relay chatter) | belum ada (simulator), perlu perangkat |
| TP-05 | Baterai lemah sampai kritis lalu pulih | otomatis, manual, perlu perangkat |
| TP-06 | WiFi putus, buffer, data terlambat | otomatis (sebagian), manual, perlu perangkat |
| TP-07 | Payload rusak, duplikat, tidak berurutan | otomatis, manual |
| TP-08 | Injeksi formula dan input berbahaya | otomatis (sebagian), manual |
| TP-09 | Apps Script gagal acak (MOCK_FAIL_RATE) dan retry | otomatis (mock test), manual |
| TP-10 | Apps Script mati, restart bridge dengan antrian berisi | otomatis (unit), manual |
| TP-11 | Bridge mati sementara (data selama bridge mati) | manual |
| TP-12 | Token salah (UNAUTHORIZED) | otomatis, manual |
| TP-13 | Ekspor CSV readings dan events | otomatis, manual |
| TP-14 | Dashboard offline, basi, broker putus | otomatis (logika), manual |
| TP-15 | Route web: validasi parameter, kode error, cache | otomatis, manual |
| TP-16 | Token tidak sampai ke browser, tidak ada secret di repo | manual |
| TP-17 | Konvensi UI (bahasa, tanpa em dash, tanpa 01/02/03) | manual |
| TP-18 | Spoofing dari broker publik | belum ada, manual |
| TP-19 | Data terlambat setelah menit teragregasi | otomatis (Apps Script), manual |
| TP-20 | Batas dan kuota Sheets, retensi | otomatis (fake), perlu Apps Script asli |
| TP-21 | Kinerja grafik dengan data banyak | manual |
| TP-22 | Uji di perangkat asli | perlu perangkat |

## Skenario

### TP-01 Tes unit dan kontrak

- **Tujuan**: semua tes logika murni dan kontrak lulus.
- **Prasyarat**: `npm install` sudah pernah dijalankan di tiap folder. Salinan `energy-monitor-contract` di `bridge`, `simulator`, `web` sama dengan `schema/` (cek di bawah).
- **Langkah**:
  ```bash
  (cd schema && npm test)
  (cd apps-script && npm test)
  (cd bridge && npm test)
  (cd simulator && npm test)
  (cd web && npm test)
  node firmware/test/run-tests.mjs
  # salinan kontrak tidak basi (install-links):
  for d in bridge simulator web; do for f in index.js schemas.generated.js types.ts index.d.ts package.json; do cmp -s schema/$f $d/node_modules/energy-monitor-contract/$f || echo "BASI: $d/$f"; done; done
  ```
- **Hasil diharapkan**: schema 62 lulus, apps-script 33, bridge 33, simulator 30, web 57, firmware `RESULT: PASS`. Tidak ada baris `BASI`. Bila basi: `rm -rf <dir>/node_modules/energy-monitor-contract && (cd <dir> && npm install file:../schema)`.
- **Status**: otomatis. Hasil 2026-11-15: semua lulus kecuali apps-script 32/33 pada satu dari empat kali jalan (tes cache `latest` flaky, temuan R-01).

### TP-02 E2E lokal outage plus payload rusak

- **Tujuan**: alur broker, simulator, bridge, mock bekerja ujung ke ujung.
- **Prasyarat**: P0.
- **Langkah**: otomatis `cd bridge && node --test test/e2e.test.js`. Manual: jalankan T1 sampai T4 dengan `--scenario outage`, tunggu skenario selesai, lalu baca mock (perintah di P0) dan `curl -s "http://127.0.0.1:8787/exec?action=events&token=$TOK&limit=50"`.
- **Hasil diharapkan**: semua telemetry valid tersimpan sekali; event `boot` (seq 0), `utility_down`, `ats_transfer` (snapshot `active_source=battery`), `utility_restored`, `ats_transfer` (utility) dengan seq berurutan; bridge log `rejected` hanya untuk pesan rusak.
- **Status**: otomatis dan manual.

### TP-03 Utility mati lalu pulih

- **Tujuan**: deteksi utility mati (V < 10,5 V selama 300 ms), transfer dengan dead time, pulih setelah > 11,5 V stabil 5 s, urutan event dan alarm level benar di semua komponen.
- **Prasyarat**: P0, T1 sampai T5.
- **Langkah**:
  1. Otomatis: `node firmware/test/run-tests.mjs` (testAtsDownDebounceAndDeadTime, testAtsRestoreHysteresis, testMonitorOutageScenario), `cd simulator && node --test test/physics.test.js test/engine.test.js`.
  2. Manual: T4 `--scenario outage`. Buka `http://localhost:3000`.
- **Hasil diharapkan**: banner "PLN padam" muncul saat `alarms.utility_down=true`; diagram aliran menunjukkan sumber baterai; `battery.i` negatif dan `load_p = max(0, -battery.p)`; setelah pulih banner hilang, `battery.i` positif (mengisi). Log kejadian memuat empat event dengan urutan di atas. Relay tidak pernah aktif bersamaan (firmware test `interlockOk`).
- **Status**: otomatis (logika), manual (alur), perlu perangkat (TP-22: waktu transfer nyata, peluruhan tegangan adaptor).

### TP-04 Relay chatter (utility mati dan pulih berulang cepat)

- **Tujuan**: memastikan ATS tidak berosilasi tanpa batas saat adaptor lemah atau PLN tidak stabil, dan pipeline tahan banjir event.
- **Prasyarat**: tidak ada tes yang ada. Bukti cepat dengan logika ATS simulator (setara firmware):
  ```bash
  cd simulator && node --input-type=module -e "
  import { createAts } from './src/ats.js';
  const a = createAts(); const n = {};
  for (let t = 0; t < 3600000; t += 100) {
    const v = a.utilityDown ? 12.1 : 10.3; // adaptor turun di bawah 10,5 V saat dibebani
    for (const e of a.update(100, v)) n[e.type] = (n[e.type] ?? 0) + 1;
  }
  console.log(n);"
  ```
- **Langkah lanjutan (perlu dibuat bridge-dev)**: skenario simulator `chatter` (siklus PLN 1 s mati, 6 s nyala selama 10 menit, dan varian adaptor lemah), lalu ukur jumlah event per jam, jumlah POST ke mock, dan apakah antrian bridge bertambah.
- **Hasil diharapkan (setelah perbaikan T-03)**: jumlah transfer per jam dibatasi (misalnya waktu tunggu pulih bertambah setelah transfer balik yang gagal dalam waktu singkat), event tidak membanjiri Apps Script, dashboard tetap responsif.
- **Hasil saat ini**: 1359 `ats_transfer`, 680 `utility_down`, 679 `utility_restored` per jam (tidak ada batas). Lihat temuan T-03.
- **Status**: belum ada (simulator), perlu perangkat (colok-cabut adaptor cepat, adaptor lemah dengan beban 24 W).

### TP-05 Baterai lemah sampai kritis lalu pulih

- **Tujuan**: `battery_low` (SOC <= 60 % atau V < 11,5 V saat mengosongkan), `battery_critical` (V < 11,0 V saat mengosongkan), histeresis pemulihan (SOC > 61 % dan bukan V < 11,6 V saat mengosongkan; V > 11,1 V), `energy_wh_remaining` dan `runtime_min_est` konsisten.
- **Prasyarat**: P0.
- **Langkah**:
  1. Otomatis: firmware `testAlarms`, `testMonitorBatteryDrain`, `testOcvAndEnergy`; simulator test `drain`.
  2. Manual: T4 `--scenario drain` (faktor waktu 120). Amati dashboard dan `curl` events.
- **Hasil diharapkan**: urutan `battery_low` lalu `battery_critical`, kemudian setelah PLN pulih `battery_critical_cleared` dan `battery_low_cleared`. `energy_wh_remaining = max(0, (SOC - 50) / 100) * 84` (maksimum 42). `runtime_min_est = energy / load_p * 60`, `null` bila `load_p < 0,5`. Banner "Baterai kritis" di atas "Baterai lemah". Tidak ada alarm yang berkedip bolak-balik pada ambang.
- **Catatan**: simulator menghapus `battery_critical` saat berhenti mengosongkan walau V < 11,1 V, firmware tidak (temuan S-05). Bandingkan perilaku keduanya.
- **Status**: otomatis, manual, perlu perangkat (kapasitas nyata, sag 24 W).

### TP-06 WiFi putus

- **Tujuan**: LWT offline terkirim, data dibuffer dan dikirim terlambat dengan `ts` asli, bridge menerima selama umur <= 900 s.
- **Prasyarat**: P0.
- **Langkah**: T4 `--scenario wifi`. Amati log bridge (`device offline`, lalu `device online`) dan dashboard. Setelah selesai, baca mock raw dan cari celah `seq`.
- **Hasil diharapkan**: status offline muncul sekitar 15 sampai 25 s setelah putus; dashboard "Perangkat offline"; setelah tersambung, telemetry yang tertunda masuk dengan `ts` lama dan grafik terisi tanpa garis lurus palsu; tidak ada `TS_TOO_OLD` selama putus < 15 menit.
- **Status**: otomatis (simulator `wifi`, outbox test), manual, perlu perangkat (buffer 60 telemetry dan 20 event di RAM ESP32, TP-22).

### TP-07 Payload rusak, duplikat, tidak berurutan

- **Tujuan**: pipeline bridge menolak sesuai kontrak dan tetap jalan.
- **Prasyarat**: P0.
- **Langkah**:
  1. Otomatis: `cd schema && npm test` (fixture invalid), `cd simulator && node --test` (corrupt), bridge e2e.
  2. Manual: T4 `--scenario corrupt`; lalu kirim manual:
     ```bash
     cd bridge && node --input-type=module -e "
     import mqtt from 'mqtt';
     const c = mqtt.connect('mqtt://127.0.0.1:1883');
     c.on('connect', () => {
       c.publish('$PFX/telemetry', '{bukan json');
       c.publish('$PFX/telemetry', 'x'.repeat(2000));
       c.publish('$PFX/event', '['.repeat(1000));
       c.publish('$PFX/telemetry', JSON.stringify({ schema_version: 2 }));
       setTimeout(() => c.end(), 500);
     });"
     ```
- **Hasil diharapkan**: log bridge `rejected` dengan kode `INVALID_JSON`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_SCHEMA_VERSION`, `SCHEMA_INVALID`, `TS_TOO_OLD`; duplikat dibuang diam-diam (`duplicate` di stats); bridge tidak crash. Di browser, Diagnostik menghitung `rejected`, `duplicate`, `outOfOrder`.
- **Status**: otomatis dan manual.

### TP-08 Injeksi formula dan input berbahaya

- **Tujuan**: teks yang diawali `=`, `+`, `-`, `@`, tab, CR tersimpan sebagai teks di Sheet dan CSV.
- **Prasyarat**: P0 (T1 sampai T3).
- **Langkah**:
  1. Otomatis: `cd apps-script && npm test` (sanitizeCell), `cd bridge && node --test test/mock.test.js` (export: JSON asli, CSV disanitasi sekali).
  2. Manual: publish event valid dengan `detail` `=HYPERLINK("http://contoh","klik")` dan `+cmd|' /C calc'!A0` (ambil fixture `schema/fixtures/valid/event.utility-down.json`, ganti `ts` ke sekarang dan `seq` unik). Lalu ekspor CSV events (TP-13) dan buka di Excel atau Google Sheets.
  3. Di Apps Script asli: periksa sel `detail` di sheet `events` (apakah apostrof tampil atau diserap Sheets; lihat catatan kontrak).
- **Hasil diharapkan**: sel tampil sebagai teks, tidak dievaluasi. Respons JSON `events` berisi teks asli tanpa apostrof. CSV berisi `'=HYPERLINK(...)` dengan kutip RFC 4180.
- **Status**: otomatis (logika), manual, perlu Apps Script asli untuk perilaku `setValues`.

### TP-09 Apps Script gagal acak dan retry

- **Tujuan**: bridge retry dengan backoff untuk `LOCK_TIMEOUT`, `INTERNAL`, HTTP 500, HTML, koneksi putus, dan kegagalan setelah tulis; tidak ada data hilang; duplikat ditangani dedup Apps Script.
- **Prasyarat**: P0, T2 dijalankan dengan `MOCK_FAIL_RATE=0.5 MOCK_FAIL_MODE=mix`. T3 dengan `RETRY_BASE_MS=300 RETRY_MAX_MS=3000`.
- **Langkah**: T4 `--scenario demo` selama 2 menit. Hentikan T4. Tunggu antrian kosong (log `sent ... queue=0`). Baca mock raw.
- **Hasil diharapkan**: log `send failed, will retry` dengan alasan beragam, tanpa `batch dropped`. Jumlah reading di mock sama dengan jumlah telemetry yang dipublish simulator (seq tanpa celah). Respons beberapa POST menunjukkan `duplicate > 0` (mode `after_write`) tanpa baris ganda di mock.
- **Bukti QA 2026-11-15** (port alternatif, broker 18830, mock 18787): 31 kali `send failed` (UND_ERR_SOCKET, LOCK_TIMEOUT), 0 batch dibuang, data tersimpan tanpa celah selama fase ini.
- **Status**: otomatis (`bridge/test/mock.test.js` failure injection) dan manual.

### TP-10 Apps Script mati, restart bridge dengan antrian berisi

- **Tujuan**: antrian persisten bertahan saat bridge dimatikan paksa dan terkirim setelah start ulang.
- **Prasyarat**: P0.
- **Langkah**:
  1. Jalankan T1, T2, T3, T4 (`--scenario normal`).
  2. Matikan T2 (Ctrl+C). Tunggu 30 s. Cek `node -e "console.log(require('./bridge/data/queue-qa.json').jobs.length)"` (harus > 0).
  3. Matikan T3 secara paksa (tutup terminal atau `taskkill /F /PID <pid>`), bukan Ctrl+C.
  4. Cek file antrian masih valid JSON dan jumlah job sama.
  5. Jalankan T2 lagi (tanpa fail), lalu T3 lagi.
  6. Uji korupsi: matikan T3, tulis `echo '{rusak' > bridge/data/queue-qa.json`, jalankan T3.
- **Hasil diharapkan**: langkah 5 log `queue restored from disk jobs=N`, lalu semua job terkirim, `queue=0`. Langkah 6 log `queue file unreadable, moved aside`, file `queue-qa.json.corrupt-<ms>` ada, bridge tetap berjalan.
- **Bukti QA 2026-11-15**: 7 job tersimpan saat mock mati, bertahan setelah bridge di-kill paksa, log `queue restored from disk jobs=7 items=10`, semua terkirim setelah restart.
- **Status**: otomatis (`bridge/test/units.test.js` queue) dan manual.

### TP-11 Bridge mati sementara

- **Tujuan**: mengukur data yang hilang saat bridge tidak berjalan (perangkat tetap online ke broker).
- **Prasyarat**: P0.
- **Langkah**: T1 sampai T4 berjalan. Matikan T3 selama 60 s, jalankan lagi. Baca mock raw dan hitung celah `ts` > 3 s. Ulangi dengan `MQTT_CLIENT_ID=emon-bridge-qa MQTT_CLEAN_SESSION=false`.
- **Hasil diharapkan saat ini**: celah sepanjang waktu bridge mati (perangkat publish QoS 0 dan menganggap terkirim). Dengan sesi persisten, catat apakah broker menyimpan pesan QoS 0 (aedes dan HiveMQ bisa berbeda). Lihat temuan S-07.
- **Bukti QA 2026-11-15**: bridge di-kill 6 s, celah 10 s di data mock.
- **Status**: manual.

### TP-12 Token salah

- **Tujuan**: `UNAUTHORIZED` tidak membuang data, retry dengan jeda panjang, log keras.
- **Langkah**: T3 dengan `APPS_SCRIPT_TOKEN=salah-tapi-formatnya-valid-0000000000000 RETRY_UNAUTHORIZED_MS=10000`. Biarkan 30 s, cek antrian bertambah. Jalankan ulang T3 dengan token benar.
- **Hasil diharapkan**: log error `UNAUTHORIZED from Apps Script ... Data is kept in queue`, antrian tidak dibuang, terkirim setelah token benar. Route web dengan token salah: HTTP 502, `error.code=UNAUTHORIZED`.
- **Status**: otomatis (mock test), manual.

### TP-13 Ekspor CSV

- **Tujuan**: format dan nama file sesuai kontrak.
- **Prasyarat**: P0 dengan data di mock (TP-02).
- **Langkah**:
  ```bash
  NOW=$(date +%s)
  curl -s -D - -o /tmp/r.csv "http://localhost:3000/api/export?kind=readings&from=$((NOW-3600))&to=$NOW" | grep -i -E "content-disposition|content-type|x-export-rows"
  curl -s -D - -o /tmp/e.csv "http://localhost:3000/api/export?kind=events&from=$((NOW-86400))&to=$NOW" | grep -i content-disposition
  head -c 300 /tmp/r.csv | od -c | head -5
  curl -s -i "http://localhost:3000/api/export?kind=readings&from=1700000000&to=1799999999&downsample=raw" | head -1
  ```
- **Hasil diharapkan**: nama `energy-readings-em-sim-01-YYYYMMDDTHHMMZ-YYYYMMDDTHHMMZ.csv` dan `energy-events-all-...csv`; header kolom persis seperti kontrak; CRLF (`\r \n` di `od`), tanpa BOM; `time_wib` = UTC + 7 jam; boolean `true`/`false`; null kosong. Rentang terlalu besar: HTTP 413 `RANGE_TOO_LARGE`. Tombol unduh di dashboard menghasilkan file yang sama.
- **Status**: otomatis (`bridge/test/mock.test.js`, `apps-script/test/integration.test.js`, `web/tests`), manual.

### TP-14 Dashboard offline, basi, broker putus

- **Tujuan**: status koneksi jujur dan tidak menampilkan angka basi sebagai live.
- **Prasyarat**: P0, T1, T4 (`--scenario normal`), T5.
- **Langkah dan hasil diharapkan**:
  1. Normal: header "Online", umur data <= 2 s.
  2. Hentikan T4 dengan Ctrl+C (simulator mengirim offline manual): header "Perangkat offline".
  3. Jalankan T4 lagi, lalu matikan paksa (tutup terminal): setelah sekitar 10 s header "Data basi", setelah sekitar 20 s "Perangkat offline" (LWT). Kartu dan diagram ditandai basi.
  4. Matikan T1: header "Broker terputus", reconnect dengan jeda naik sampai 30 s. Jalankan T1 lagi: kembali "Online" tanpa reload.
  5. Kosongkan `NEXT_PUBLIC_TOPIC_PREFIX`: banner "Mode demo" dan riwayat nyata tidak dicampur.
  6. Matikan T2: riwayat menampilkan pesan error berbahasa Indonesia, data terakhir tetap tampil.
- **Status**: otomatis (`web/tests/live.test.ts` classifyLink), manual.

### TP-15 Route web: parameter, kode error, cache

- **Langkah**:
  ```bash
  curl -s -i "http://localhost:3000/api/range?from=abc" | head -1          # 400 INVALID_PARAM
  curl -s -i "http://localhost:3000/api/events?type=explosion" | head -1   # 400
  curl -s -i "http://localhost:3000/api/latest" | grep -i cache-control    # s-maxage=5
  # mock mati (T2 off):
  curl -s -i "http://localhost:3000/api/latest" | head -1                  # 503 UPSTREAM_UNAVAILABLE, no-store
  # APPS_SCRIPT_URL ke halaman HTML (misalnya http://localhost:3000/): 502 INTERNAL
  ```
- **Hasil diharapkan**: pemetaan HTTP sesuai `ROUTE_ERROR_HTTP_STATUS`; error tidak di-cache (`no-store`); pesan tanpa token atau URL lengkap.
- **Status**: otomatis (`web/tests/params.test.ts`, `misc.test.ts`), manual.

### TP-16 Token dan secret

- **Langkah**:
  ```bash
  git grep -n -I -E "AKfycb|script.google.com/macros/s/[A-Za-z0-9_-]{20,}" $(git rev-list --all)
  git grep -n -I -E "(TOKEN|PASSWORD|SECRET)[A-Z_]*\s*[=:]\s*['\"]?[A-Za-z0-9_-]{20,}" $(git rev-list --all) | grep -v -E "EXAMPLE_ONLY|not-a-secret|test-token|wrong-token"
  git ls-files | grep -E "(^|/)\.env$|secrets\.h$|\.clasp\.json$|queue.*\.json$"
  # dengan web dev berjalan dan token diisi:
  curl -s http://localhost:3000/ > /tmp/page.html; grep -c "$TOK" /tmp/page.html
  # di DevTools: Network, cari token di semua respons dan request; Sources, cari APPS_SCRIPT
  ```
- **Hasil diharapkan**: tidak ada hasil kecuali token uji yang jelas bukan rahasia; `grep -c` = 0; tidak ada request browser ke `script.google.com`. Log terminal web dev tidak memuat URL dengan `token=` (cek setelah memanggil semua route, temuan R-07).
- **Status**: manual. Hasil 2026-11-15: tidak ada secret di riwayat git; hanya token uji.

### TP-17 Konvensi UI

- **Langkah**:
  ```bash
  node -e "const fs=require('fs'),p=require('path');(function w(d){for(const f of fs.readdirSync(d)){const q=p.join(d,f);if(f==='node_modules'||f==='.next')continue;if(fs.statSync(q).isDirectory())w(q);else if(/\.(tsx?|css)$/.test(f))fs.readFileSync(q,'utf8').split('\n').forEach((l,i)=>{if(/[—–]|&mdash;|&ndash;/.test(l)||/['\">\s]0[1-9][.)\s]/.test(l))console.log(q+':'+(i+1)+': '+l.trim())})}})('web')"
  ```
  Lalu periksa visual di browser (terang dan gelap, lebar 375 px dan 1440 px).
- **Hasil diharapkan**: tidak ada keluaran; semua teks berbahasa Indonesia; kontras cukup; status offline atau basi terlihat tanpa bergantung warna saja.
- **Status**: manual. Hasil 2026-11-15: pemindaian tidak menemukan em dash, en dash, atau penomoran 01/02/03. Visual belum diperiksa.

### TP-18 Spoofing dari broker publik

- **Tujuan**: mengukur dampak publisher asing yang mengetahui prefix (prefix ikut bundle browser).
- **Prasyarat**: P0, T1 sampai T5 dengan simulator berjalan.
- **Langkah** (hanya di broker lokal):
  1. Publish telemetry valid dengan `device_id` lain: lihat apakah tersimpan di mock dan apakah dashboard tanpa `NEXT_PUBLIC_DEVICE_ID` mengikuti perangkat palsu (buka tab baru).
  2. Publish telemetry dengan `device_id` dan `boot_id` perangkat asli (ambil dari Diagnostik) dan `seq` = seq terakhir + 1 sampai + 50: hitung reading asli yang kemudian dibuang sebagai duplikat.
  3. Publish telemetry dengan `ts = now + 50`: amati apakah dashboard berhenti memperbarui kartu (latest terkunci ke sampel palsu sampai jam melewatinya).
  4. Publish 2000 telemetry dengan `boot_id` acak berbeda: lihat jumlah properti `dd|` di mock atau, di Apps Script asli, ukuran Script Properties.
- **Hasil diharapkan (setelah perbaikan T-01)**: perangkat di luar allowlist ditolak bridge dan diabaikan browser; laju per perangkat dibatasi.
- **Status**: belum ada, manual.

### TP-19 Data terlambat setelah menit teragregasi

- **Tujuan**: mengukur perilaku saat antrian bridge mengirim data lebih dari 20 menit setelah `ts`.
- **Langkah**: otomatis sebagian di `apps-script/test/integration.test.js`. Manual di Apps Script asli: hentikan bridge 40 menit (perangkat tetap jalan, atau gunakan antrian berisi dari TP-10 dengan mock mati), biarkan trigger agregasi berjalan, lalu jalankan bridge. Bandingkan `range` `raw` dan `1m` untuk periode itu.
- **Hasil diharapkan menurut kontrak**: data ada di `raw`, tidak ada di `1m` dan resolusi lebih kasar. Setelah 3 hari data itu hilang dari semua resolusi (temuan T-04).
- **Status**: otomatis (fake), perlu Apps Script asli.

### TP-20 Batas dan kuota Sheets

- **Tujuan**: retensi menjaga jumlah sel di bawah 10 juta; kuota harian cukup.
- **Langkah**: otomatis `cd apps-script && npm test` (retensi dan arsip). Di Apps Script asli: jalankan bridge 24 jam dengan simulator, lalu periksa Executions (jumlah doPost, durasi trigger agregasi, error kuota), ukuran Script Properties, dan log `retention: {... cells}`. Ulangi dengan skenario chatter (TP-04) satu jam.
- **Hasil diharapkan**: sel total sekitar 6,6 juta pada kondisi tunak (readings 3 hari, readings_1m 120 hari, events), tidak ada error kuota Properties atau trigger; doPost per hari sekitar 5.800 ditambah event.
- **Status**: otomatis (fake), perlu Apps Script asli.

### TP-21 Kinerja grafik

- **Langkah**: web dev dengan mock berisi 7 hari data (isi mock dengan simulator `--time-factor` tinggi tidak cukup karena `ts` mengikuti jam; buat data dengan skrip POST langsung ke mock memakai fixture dan `ts` mundur). Pilih rentang 15 menit, 1 jam, 24 jam, 7 hari. Profil di DevTools Performance selama 60 s.
- **Hasil diharapkan**: render ulang tiap pesan live (2 s) < 50 ms pada laptop biasa; tidak ada pertumbuhan memori terus menerus (buffer live maksimal 2000 sampel).
- **Status**: manual.

### TP-22 Uji di perangkat asli

Ikuti `firmware/NEEDS_DEVICE_TESTING.md` lengkap. Prioritas dari review ini:

| ID | Uji | Kriteria lulus | Terkait temuan |
|---|---|---|---|
| TP-22a | Relay saat boot, reset EN, brownout: logic analyzer di IN1, IN2 dan kontak | tidak pernah keduanya aktif, termasuk pulsa mikrodetik saat `pinMode` | S-03 |
| TP-22b | Waktu transfer nyata dan pengaruh render LCD ke loop (ukur durasi `renderLcd()` dengan `micros()`) | dead time efektif 50 sampai 100 ms; render LCD < 20 ms atau dipindah | S-04 |
| TP-22c | Adaptor lemah atau colok-cabut cepat berulang selama 10 menit | jumlah transfer terbatas, tidak ada osilasi terus menerus | T-03 |
| TP-22d | Tegangan baterai dibanding multimeter di terminal baterai pada 0 A, 1 A isi, 2 A kosong | selisih < 50 mV; bila selisih sekitar I x 0,1 ohm, pakai bus voltage saja untuk baterai | S-01 |
| TP-22e | Cabut kabel SDA INA219 utility saat sumber utility, lalu cabut adaptor | perilaku ATS terdokumentasi; telemetry menandai sensor gagal | S-02 |
| TP-22f | Sumber daya ESP32 saat PLN mati, konsumsi ESP32 terbaca di `battery.i` dan `load_p` | ESP32 tetap hidup; selisih `load_p` saat transfer tercatat | R-03 |
| TP-22g | WiFi AP mati 1, 3, 20 menit | sesuai TP-06; data > 900 s dibuang dengan hitungan `drop` di log serial | |
| TP-22h | LWT dan keepalive 15 s di HiveMQ publik | offline retained dalam 15 sampai 25 s | |
| TP-22i | Baterai kosong dari penuh pada 24 W sampai 11,0 V | runtime estimasi vs nyata, kapasitas efektif, alarm tidak berkedip | R-05 |
| TP-22j | Kompilasi firmware dengan arduino-cli (core esp32 dan library tercatat versinya di README) | kompilasi tanpa warning baru, ukuran flash dan RAM tercatat | R-03 |
