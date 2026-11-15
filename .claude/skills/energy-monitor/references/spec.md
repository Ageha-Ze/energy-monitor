# Spesifikasi lengkap

Baca bagian yang relevan dengan tugasmu. Kontrak data di `schema/` adalah sumber kebenaran setelah Fase 1.

## Kontrak data
Topik MQTT dengan prefix acak dari env `TOPIC_PREFIX`:
- `{PREFIX}/telemetry`: tiap 2 detik, tidak retained
- `{PREFIX}/event`: transfer ATS, utility mati atau pulih, baterai lemah, alarm
- `{PREFIX}/status`: online atau offline, retained, Last Will and Testament

Telemetry (JSON): `ts` (epoch detik, NTP), `device_id`, `seq`, `utility{v,i,p}`, `battery{v,i,p}` (i bertanda: positif mengisi, negatif mengosongkan), `load_p`, `active_source` ("utility" | "battery"), `load_level` (1 | 2), `soc_pct`, `energy_wh_remaining`, `runtime_min_est`, `alarms{utility_down, battery_low}`, `rssi`, `uptime_s`.
Event: `ts`, `device_id`, `seq`, `type`, `detail`, snapshot nilai penting saat kejadian.

## Firmware
- 2x INA219 (0x40 utility, 0x41 baterai), LCD 0x27 (fallback scan 0x3F), satu bus I2C (SDA GPIO21, SCL GPIO22). Pin map di docs.
- ATS: deteksi utility mati dengan debounce dan histeresis (ambang dan waktu sebagai konstanta mudah diubah), catat event tiap transfer.
- SOC dan sisa energi: coulomb counting dikoreksi tegangan baterai saat arus kecil. Kapasitas 7 Ah, kedalaman pakai dan tegangan cut-off sebagai konstanta. Estimasi backup = energi terpakai tersisa / daya beban saat ini.
- Batas INA219 (sekitar 26 V, 3,2 A dengan shunt bawaan): pilih kalibrasi yang sesuai, dokumentasikan risiko bila arus utility (beban + charging) mendekati batas.
- MQTT dengan reconnect, LWT, buffer kecil saat WiFi putus. Kredensial lewat config terpisah, bukan di repo.
- LED dan buzzer saat utility mati dan baterai lemah.
- Flag kompilasi `SIMULATE_SENSORS` agar bisa jalan di Wokwi atau tanpa sensor. Sertakan project Wokwi bila memungkinkan, dan jelaskan solusi bila modul INA219 tidak tersedia di Wokwi.

## Simulator
CLI yang publish payload sesuai kontrak. Skenario: normal, utility mati lalu pulih, baterai habis bertahap, ganti beban tingkat 1 dan 2, WiFi putus (data terlambat), payload rusak. Bisa jalan terus-menerus untuk demo.

## Bridge
- Subscribe ke broker (default broker.hivemq.com, verifikasi host dan port di dokumentasi resmi HiveMQ), validasi dengan schema, buang yang tidak valid, deduplikasi (`device_id` + `seq`).
- Batch telemetry ke Apps Script tiap 15 detik (env), event dikirim segera.
- Antrian retry dengan backoff, persisten ke file lokal agar tidak hilang saat restart.
- Siap jalan di VPS (Dockerfile atau pm2) dan lokal. Semua rahasia lewat env.
- Sediakan `mock-appsscript.js` untuk uji tanpa Google.

## Apps Script
- `doPost`: cek token di body, validasi, `LockService`, tulis batch dengan `setValues` ke sheet `readings` dan `events`.
- `doGet` dengan `action`: `latest`, `range` (from, to, downsample), `events`, `export_csv`. Cek token juga. `CacheService` untuk respons yang sering diminta.
- Retensi: rancang agar tidak menyentuh batas sel Sheets (arsip bulanan atau agregasi per menit), jelaskan di docs.
- Panduan deploy: Execute as Me, Who has access Anyone, dan cara rotasi token.

## Dashboard web
Next.js App Router, TypeScript, Tailwind, Recharts. UI bahasa Indonesia.
- Live via mqtt.js WebSocket (wss) ke HiveMQ di browser.
- Riwayat via route handler Next.js ke Apps Script (token hanya di server, cache singkat).
- Komponen: kartu ringkasan (sumber aktif, tegangan, arus, daya, SOC, estimasi backup), grafik tegangan, arus, dan daya kedua sumber dengan filter rentang waktu, diagram aliran daya (utility, baterai, beban) yang berubah saat ATS pindah, log kejadian, ekspor CSV, indikator online atau offline (LWT dan umur data terakhir), banner alarm.
- Tampilan bergaya panel monitoring industri, responsif, mode terang dan gelap.
- Copy dan UI: tanpa em dash, tanpa penomoran 01/02/03.
- Read-only, tanpa kontrol jarak jauh.

## Keamanan
Prefix topik acak panjang, tanpa data sensitif di broker publik, tanpa secret di repo (`.env.example`), sanitasi formula injection ke Sheet, token hanya di server.

## Pengujian
Unit test untuk logika murni (SOC, histeresis ATS, validasi payload, dedup, retry). `docs/test-plan.md` berisi skenario, langkah, dan hasil yang diharapkan, bisa dieksekusi manual maupun otomatis.
