# Simulator energy monitor

CLI Node yang berperilaku seperti ESP32: publish telemetry tiap 2 detik, event, dan status (retained dengan LWT) sesuai kontrak v1 (`docs/data-contract.md`, `schema/`). Fisika sederhana mengikuti `docs/assumptions.md`: SOC coulomb counting dengan koreksi tegangan, ATS dengan debounce 300 ms dan histeresis 10,5 / 11,5 V stabil 5 detik (tunggu pulih bertingkat bila utility gagal lagi, lihat skenario `chatter`), `load_p`, `load_level`, energi sampai batas DoD 50 %, dan estimasi runtime.

## Instalasi dan tes

```
cd simulator
npm install
npm test
```

Paket kontrak dipasang dari `../schema` (`.npmrc` berisi `install-links=true`, jadi disalin, bukan symlink). Setelah `schema/` berubah, jalankan `npm install` lagi.

## Menjalankan

```
node src/cli.js --list
node src/cli.js --scenario outage --broker local --prefix emon/<hex acak>
npm run demo          # semua skenario berurutan, berulang (TOPIC_PREFIX dari .env)
```

| Opsi | Env | Default |
|---|---|---|
| `--scenario` | `SIM_SCENARIO` | `normal` |
| `--broker` (`local`, `hivemq`, `hivemq-tcp`, atau URL `mqtt://`, `mqtts://`, `ws://`, `wss://`) | `MQTT_URL` | `local` (mqtt://localhost:1883) |
| `--prefix` | `TOPIC_PREFIX` | wajib |
| `--device` | `DEVICE_ID` | `em-sim-01` |
| `--interval` (ms) | `SIM_INTERVAL_MS` | 2000 |
| `--time-factor` | `SIM_TIME_FACTOR` | bawaan skenario |
| `--soc`, `--seed`, `--loop` | | 95, acak, mati |

Nama broker: `local` = `mqtt://localhost:1883` (aedes, tanpa TLS), `hivemq` = `mqtts://broker.hivemq.com:8883` (TLS, dipakai sesuai `docs/assumptions.md`), `hivemq-tcp` = `mqtt://broker.hivemq.com:1883` (tanpa TLS, cadangan bila port 8883 diblokir jaringan).

`TOPIC_PREFIX` wajib lolos pola kontrak. Contoh lama `emon/ganti0dengan0hex0acak0minimal024` ditolak dengan pesan jelas, dan contoh di `.env.example` (`emon/GANTI_DENGAN_HEX_ACAK`) sengaja tidak valid, jadi simulator tidak mau jalan sebelum prefix diganti.

`--time-factor` mempercepat waktu fisika saja. `ts` tetap jam dinding (NTP), jadi lolos jendela ts bridge (900 detik lalu, 60 detik depan).

## Skenario

| Nama | Isi |
|---|---|
| `normal` | utility aktif, beban 12 W, 60 detik |
| `outage` | PLN mati 40 detik lalu pulih: `utility_down`, `ats_transfer`, `utility_restored`, `ats_transfer` |
| `drain` | beban 24 W, PLN mati sampai `battery_critical` (faktor waktu 120), lalu PLN pulih dan mengisi sampai SOC 80 % |
| `load` | ganti beban tingkat 1 dan 2 di utility dan di baterai |
| `wifi` | koneksi diputus paksa (broker mengirim LWT offline), PLN mati dan pulih selama offline, data dibuffer (60 telemetry, 20 event) lalu dikirim saat tersambung, event dulu, dengan `ts` asli |
| `chatter` | adaptor lemah (10,3 V saat berbeban, 12,1 V saat relay CH1 terbuka) selama 1 jam simulasi (faktor waktu 10, sekitar 6 menit), beban 24 W. Tunggu pulih naik 5, 10, 20, 40, 80, 160, lalu 300 s: sekitar 34 transfer per jam (tanpa perbaikan T-03: 1359) |
| `corrupt` | JSON rusak, field hilang, nilai di luar rentang, duplikat seq, ts milidetik, ts kuno, versi schema 2, payload > 1024 byte, tipe event tidak dikenal |
| `demo` | semua di atas kecuali `chatter`, berurutan, berulang |

Semua publish QoS 0 seperti perangkat (PubSubClient, kontrak 1.0.1); hanya LWT yang QoS 1 retained. Urutan boot sesuai kontrak: connect dengan LWT, status online (retained, QoS 0), event `boot` (seq event 0), lalu telemetry. Counter seq telemetry dan event terpisah; `boot_id` baru setiap start. Saat berhenti normal simulator mempublish payload offline secara manual. Payload rusak tidak memakai nomor seq.

## Jalan lokal penuh (tanpa internet)

Empat terminal, dengan `TOPIC_PREFIX` yang sama:

```
cd bridge && npm run broker     # aedes: TCP 1883, WebSocket ws://localhost:8080/mqtt
cd bridge && npm run mock       # mock Apps Script: http://127.0.0.1:8787/exec
cd bridge && npm start          # .env: MQTT_URL=mqtt://localhost:1883, APPS_SCRIPT_URL=http://127.0.0.1:8787/exec
cd simulator && node src/cli.js --scenario demo --broker local --prefix emon/<hex acak>
```

Lihat `bridge/README.md` untuk detail bridge dan mock.

## Ke HiveMQ publik

```
node src/cli.js --scenario demo --broker hivemq --prefix emon/<hex acak>       # TLS 8883
node src/cli.js --scenario demo --broker hivemq-tcp --prefix emon/<hex acak>   # TCP 1883
```

Broker publik bisa dibaca siapa pun; simulator tidak mengirim data sensitif. TLS hanya melindungi transport. Bila bridge memakai `ALLOWED_DEVICE_IDS`, `--device` simulator harus ada di daftar itu.

## Struktur

- `src/constants.js` ambang dan konstanta (salinan dari `docs/assumptions.md`)
- `src/ats.js`, `src/soc.js`, `src/alarms.js`, `src/battery.js` logika murni (diuji)
- `src/device.js` model rangkaian dan perangkat, `src/engine.js` pembentuk payload per tick
- `src/scenarios.js` definisi skenario, `src/outbox.js` buffer WiFi putus
- `src/runner.js` koneksi MQTT (fungsi `connect` diinjeksi, dipakai juga oleh tes e2e di `bridge/`)
- `src/cli.js` CLI

## Kesetaraan dengan firmware (QA S-05, T-03)

- Tabel OCV sama persis dengan `docs/assumptions.md` (0 % 11,31 V sampai 100 % 12,73 V, interpolasi linear), di `src/battery.js`.
- Alarm `battery_low` hilang bila SOC > 61 % dan tidak sedang mengosongkan dengan V < 11,6 V; `battery_critical` hilang hanya bila V > 11,1 V.
- ATS: bila utility mati lagi dalam 60 s setelah transfer balik, tunggu pulih digandakan (5, 10, 20, ... maksimal 300 s); kembali 5 s setelah utility stabil 10 menit. Konstanta di `src/constants.js`.

## Asumsi khusus simulator (model rangkaian, bukan logika perangkat)

- Hambatan dalam 0,08 ohm, arus charger maksimal 1 A dengan taper, float 0,05 A: angka ilustratif, bukan hasil ukur.
- Lutut akhir pengosongan: di bawah SOC nyata 10 % tegangan terminal turun tambahan sampai 0,6 V saat mengosongkan. Tanpa ini tabel OCV bersama (0 % = 11,31 V) tidak pernah mencapai 11,0 V dan skenario `drain` tidak menghasilkan `battery_critical`. Ilustratif.
- Telemetry adalah nilai sesaat di akhir interval (bukan rata-rata 2 detik) dengan noise kecil.
- Selama 5 detik tunggu pulih, charger sudah aktif sementara beban masih di baterai, sehingga `load_p = max(0, -battery.p)` lebih kecil dari beban sebenarnya (sama dengan rumus firmware).
