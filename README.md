# Energy Monitor: ESP32, MQTT, Google Sheets, dashboard web

Sistem monitoring untuk prototype distribusi daya dan backup power DC 12 V (mirip UPS mini). ESP32 membaca tegangan dan arus PLN (adaptor) dan baterai, memindahkan beban ke baterai saat PLN padam (ATS), lalu mengirim data lewat MQTT. Data disimpan di Google Spreadsheet dan ditampilkan di dashboard web yang bisa diekspor ke CSV.

Semua bagian bisa dijalankan tanpa hardware memakai simulator.  
    
## Arsitektur

```
ESP32 (atau simulator)
   | MQTT publish, broker publik broker.hivemq.com
   v
Broker MQTT  ------------------------------->  Dashboard web (browser)
   |                                            grafik live via WebSocket TLS 8884
   | subscribe (TLS 8883)                       ^
   v                                            | riwayat dan CSV 
Bridge Node.js  -- POST batch -->  Google Apps Script  <-- route handler Next.js
                                        |
                                        v
                                 Google Spreadsheet
```

Apps Script tidak bisa subscribe MQTT, karena itu bridge diperlukan. Token Apps Script hanya ada di bridge dan di server Next.js, tidak pernah di browser.

## Isi repo

| Folder | Isi | Dokumentasi |
|---|---|---|
| `firmware/` | Sketch Arduino ESP32: INA219, ATS, SOC baterai, LCD, LED, buzzer, MQTT, project Wokwi | `firmware/README.md` |
| `simulator/` | Node.js yang berperilaku seperti ESP32, dengan skenario (PLN padam, baterai habis, WiFi putus, dan lain-lain) | `simulator/README.md` |
| `bridge/` | Node.js: subscribe MQTT, validasi, kirim batch ke Apps Script, antrian tahan restart. Termasuk broker lokal dan mock Apps Script untuk uji offline | `bridge/README.md` |
| `apps-script/` | `Code.gs`, `Lib.gs`, `appsscript.json`, template spreadsheet | `apps-script/README.md` |
| `web/` | Dashboard Next.js (TypeScript, Tailwind, Recharts) | `web/README.md` |
| `schema/` | Kontrak data: JSON Schema, tipe TypeScript, fixture, validator | `docs/data-contract.md` |
| `docs/` | Kontrak data, asumsi, test plan, review QA, checklist uji perangkat, panduan pengguna | |

## Kebutuhan

- Node.js 22
- Akun Google (Spreadsheet dan Apps Script)
- Akun GitHub dan Vercel (bila dashboard di-deploy)
- Untuk hardware: arduino-cli atau Arduino IDE dengan core ESP32, dan komponen di bagian Hardware

## Mulai cepat tanpa Google dan tanpa hardware

Semua jalan di komputer sendiri: broker lokal, mock Apps Script, bridge, simulator, dashboard.

```
cd schema && npm install && cd ..
cd bridge && npm install && cd ..
cd simulator && npm install && cd ..
cd web && npm install && cd ..
```

Buat prefix topik acak (dipakai di semua komponen):

```
node -e "console.log('emon/' + require('crypto').randomBytes(16).toString('hex'))"
```

Salin `.env.example` menjadi `.env` di `bridge/` dan `simulator/`, dan menjadi `.env.local` di `web/`. Untuk mode lokal isi:

| File | Isi |
|---|---|
| `bridge/.env` | `MQTT_URL=mqtt://localhost:1883`, `TOPIC_PREFIX=<prefix>`, `APPS_SCRIPT_URL=http://127.0.0.1:8787/exec`, `APPS_SCRIPT_TOKEN=local-dev-token-not-a-secret-0000000000` |
| `simulator/.env` | `MQTT_URL=local`, `TOPIC_PREFIX=<prefix>`, `DEVICE_ID=em-sim-01` |
| `web/.env.local` | `NEXT_PUBLIC_MQTT_WS_URL=ws://localhost:8080/mqtt`, `NEXT_PUBLIC_TOPIC_PREFIX=<prefix>`, `NEXT_PUBLIC_DEVICE_ID=em-sim-01`, `APPS_SCRIPT_URL` dan `APPS_SCRIPT_TOKEN` sama dengan bridge |

Jalankan di lima terminal terpisah:

```
cd bridge && npm run broker      # broker MQTT lokal, TCP 1883 dan WS 8080
cd bridge && npm run mock        # tiruan Apps Script di port 8787
cd bridge && npm start           # bridge
cd simulator && npm run demo     # simulator, semua skenario berulang
cd web && npm run dev            # dashboard di http://localhost:3000
```

Tanpa konfigurasi apa pun, `npm run dev` di `web/` juga bisa jalan sendiri dalam mode demo.

## Setup lengkap dari nol

### Google Spreadsheet dan Apps Script

1. Buka `sheets.new` untuk membuat Spreadsheet baru (atau unggah `apps-script/template/energy-monitor.xlsx` lalu File, Save as Google Sheets).
2. Extensions, Apps Script. Tempel `apps-script/Code.gs`, tambah file script `Lib` berisi `apps-script/Lib.gs`.
3. Project Settings, centang "Show appsscript.json manifest file in editor", lalu ganti isinya dengan `apps-script/appsscript.json`. Save.
4. Buka `Code.gs`, pilih fungsi `setup`, Run, setujui izin. Execution log harus menampilkan `setup selesai`, dan sheet `readings`, `readings_1m`, `events` muncul.
5. Buat token: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. Project Settings, Script Properties, tambahkan `API_TOKENS` berisi token itu.
6. Deploy, New deployment, Web app. Execute as: Me. Who has access: Anyone. Salin URL yang berakhiran `/exec`.
7. Setiap kali kode diubah: Deploy, Manage deployments, edit deployment yang sama, Version: New version (URL tetap).

Rincian, batas kuota, dan retensi: `apps-script/README.md`.

### Bridge

```
cd bridge
npm install
cp .env.example .env
```

Isi `.env`:

| Variabel | Nilai |
|---|---|
| `MQTT_URL` | `mqtts://broker.hivemq.com:8883` |
| `TOPIC_PREFIX` | prefix acak, sama dengan firmware dan web |
| `ALLOWED_DEVICE_IDS` | daftar `device_id` yang diterima, misalnya `em-proto-01,em-sim-01` |
| `APPS_SCRIPT_URL` | URL `/exec` dari langkah Apps Script |
| `APPS_SCRIPT_TOKEN` | token yang sama dengan `API_TOKENS` |

Jalankan dengan `npm start`. Bridge harus menyala terus selama perangkat mengirim data; bila mati, data live tetap tampil di dashboard tetapi tidak tersimpan ke Sheet. Bridge tidak bisa dijalankan di Vercel (butuh koneksi MQTT terus-menerus). Untuk jalan terus di komputer, `bridge/ecosystem.config.cjs` (pm2) dan `bridge/Dockerfile` tersedia.

### Dashboard web di Vercel

1. Push repo ke GitHub.
2. Di Vercel: Add New, Project, import repo. Root Directory: `web`. Framework: Next.js (terdeteksi otomatis). Biarkan opsi untuk menyertakan file di luar Root Directory tetap aktif, karena web memakai folder `schema/`.
3. Environment Variables:

| Variabel | Nilai |
|---|---|
| `NEXT_PUBLIC_MQTT_WS_URL` | `wss://broker.hivemq.com:8884/mqtt` |
| `NEXT_PUBLIC_TOPIC_PREFIX` | prefix yang sama |
| `NEXT_PUBLIC_DEVICE_ID` | `device_id` perangkat yang ditampilkan, misalnya `em-proto-01` |
| `APPS_SCRIPT_URL` | URL `/exec` |
| `APPS_SCRIPT_TOKEN` | token |

4. Deploy. Setelah mengubah variabel, lakukan Redeploy agar nilai `NEXT_PUBLIC_*` ikut ke build baru.

### Firmware ESP32

```
arduino-cli core install esp32:esp32
arduino-cli lib install "Adafruit INA219" "PubSubClient" "LiquidCrystal I2C"
cd firmware/energy_monitor
cp secrets.example.h secrets.h
```

Isi `secrets.h`: `WIFI_SSID` dan `WIFI_PASSWORD` (WiFi 2,4 GHz), `TOPIC_PREFIX` (sama dengan bridge dan web), `DEVICE_ID` (misalnya `em-proto-01`). Kompilasi dan flash dari root repo:

```
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/energy_monitor
arduino-cli upload --fqbn esp32:esp32:esp32 -p COM5 firmware/energy_monitor
arduino-cli monitor -p COM5 -c baudrate=115200
```

Ganti `COM5` dengan port board. Untuk mencoba tanpa sensor, tambahkan `--build-property "compiler.cpp.extra_flags=-DSIMULATE_SENSORS=1"`. Modul relay aktif HIGH: `-DRELAY_ACTIVE_LOW=0`. Buzzer pasif: `-DBUZZER_PASSIVE=1`. Rincian dan Wokwi: `firmware/README.md`.

## Hardware

ESP32 DevKit V1 (WROOM-32), 2 INA219 (utility 0x40, baterai 0x41 dengan jumper A0), LCD 20x4 I2C (0x27), relay 2 kanal 5 V sebagai ATS, LED merah dan hijau, buzzer, baterai VRLA 12 V 7 Ah dengan charger float, adaptor 12 V 3 A, beban DC 12 W dan 24 W.

| Komponen | Pin ESP32 |
|---|---|
| I2C (kedua INA219 dan LCD) | SDA 21, SCL 22 |
| Relay CH1 (adaptor ke beban) | 26 |
| Relay CH2 (baterai ke beban) | 27 |
| LED alarm (merah) | 32 |
| LED online (hijau) | 33 |
| Buzzer | 25 |
| Tombol simulasi PLN dan beban (hanya mode simulasi) | 18, 19 |

Posisi sensor, ambang ATS, dan perhitungan SOC: `docs/assumptions.md`. Sebelum merangkai, baca `docs/needs-device-testing.md`.

## Tes

```
cd schema && npm test
cd apps-script && npm test
cd bridge && npm test
cd simulator && npm test
cd web && npm test && npm run lint && npm run typecheck
node firmware/test/run-tests.mjs
```

Status terakhir (Fase 4, 2026-11-15): semua lulus. Firmware baru diuji di komputer (logika murni dan payload); kompilasi untuk ESP32 belum dilakukan.

## Keamanan dan keterbatasan

- Broker publik `broker.hivemq.com` tanpa autentikasi: siapa pun yang tahu prefix topik bisa membaca dan mengirim pesan. Mitigasi: prefix acak panjang, allowlist `device_id` dan batas laju di bridge, dashboard mengabaikan data dengan waktu di masa depan dan hanya mengikuti `NEXT_PUBLIC_DEVICE_ID`. Data tidak sensitif dan tidak ada perintah kontrol jarak jauh; dashboard hanya baca.
- Tidak ada rahasia di repo. Token, URL deployment, dan password WiFi hanya di `.env`, `.env.local`, dan `secrets.h` (semuanya di-gitignore).
- Teks dari MQTT disanitasi sebelum ditulis ke Sheet (sel berawalan `=`, `+`, `-`, `@` diberi apostrof) untuk mencegah formula injection.
- Firmware memakai MQTT TCP 1883 tanpa TLS; bridge, simulator, dan dashboard memakai TLS.
- Data yang datang terlambat lebih dari sekitar 20 menit tidak masuk agregat per menit, dan data yang dikirim saat bridge mati hilang (QoS 0). Rincian dan temuan lain yang ditunda: `docs/review-2026-11-15.md`.
- Tidak ada pemutusan beban otomatis saat baterai kritis; hanya alarm.

## Dokumen lain

- `docs/panduan-pengguna.md` cara membaca dan memakai dashboard
- `docs/data-contract.md` topik, payload, API Apps Script
- `docs/assumptions.md` asumsi rangkaian, ambang, dan keputusan
- `docs/needs-device-testing.md` checklist uji di hardware asli
- `docs/test-plan.md` dan `docs/review-2026-11-15.md` test plan dan review QA
- `docs/progress.md` ringkasan per fase pengembangan
