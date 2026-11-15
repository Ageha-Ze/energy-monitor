# Simulator energy monitor

CLI Node yang berperilaku seperti ESP32: publish telemetry tiap 2 detik, event, dan status (retained dengan LWT) sesuai kontrak v1 (`docs/data-contract.md`, `schema/`). Fisika sederhana mengikuti `docs/assumptions.md`: SOC coulomb counting dengan koreksi tegangan, ATS dengan debounce 300 ms dan histeresis 10,5 / 11,5 V stabil 5 detik, `load_p`, `load_level`, energi sampai batas DoD 50 %, dan estimasi runtime.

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
| `--broker` (`local`, `hivemq`, atau URL) | `MQTT_URL` | `local` (mqtt://localhost:1883) |
| `--prefix` | `TOPIC_PREFIX` | wajib |
| `--device` | `DEVICE_ID` | `em-sim-01` |
| `--interval` (ms) | `SIM_INTERVAL_MS` | 2000 |
| `--time-factor` | `SIM_TIME_FACTOR` | bawaan skenario |
| `--soc`, `--seed`, `--loop` | | 95, acak, mati |

`--time-factor` mempercepat waktu fisika saja. `ts` tetap jam dinding (NTP), jadi lolos jendela ts bridge (900 detik lalu, 60 detik depan).

## Skenario

| Nama | Isi |
|---|---|
| `normal` | utility aktif, beban 12 W, 60 detik |
| `outage` | PLN mati 40 detik lalu pulih: `utility_down`, `ats_transfer`, `utility_restored`, `ats_transfer` |
| `drain` | beban 24 W, PLN mati sampai `battery_critical` (faktor waktu 120), lalu PLN pulih dan mengisi sampai SOC 80 % |
| `load` | ganti beban tingkat 1 dan 2 di utility dan di baterai |
| `wifi` | koneksi diputus paksa (broker mengirim LWT offline), PLN mati dan pulih selama offline, data dibuffer (60 telemetry, 20 event) lalu dikirim saat tersambung, event dulu, dengan `ts` asli |
| `corrupt` | JSON rusak, field hilang, nilai di luar rentang, duplikat seq, ts milidetik, ts kuno, versi schema 2, payload > 1024 byte, tipe event tidak dikenal |
| `demo` | semua di atas berurutan, berulang |

Semua publish QoS 0 seperti perangkat (PubSubClient, kontrak 1.0.1); hanya LWT yang QoS 1 retained. Urutan boot sesuai kontrak: connect dengan LWT, status online (retained, QoS 0), event `boot` (seq event 0), lalu telemetry. Counter seq telemetry dan event terpisah; `boot_id` baru setiap start. Saat berhenti normal simulator mempublish payload offline secara manual. Payload rusak tidak memakai nomor seq.

## Jalan lokal penuh (tanpa internet)

Empat terminal, dengan `TOPIC_PREFIX` yang sama:

```
cd bridge && npm run broker     # aedes: TCP 1883, WebSocket ws://localhost:8080/mqtt
cd bridge && npm run mock       # mock Apps Script: http://127.0.0.1:8787/exec
cd bridge && npm start          # .env: MQTT_URL=mqtt://localhost:1883, APPS_SCRIPT_URL=http://127.0.0.1:8787/exec
cd simulator && node src/cli.js --scenario demo --broker local
```

Lihat `bridge/README.md` untuk detail bridge dan mock.

## Ke HiveMQ publik

```
node src/cli.js --scenario demo --broker hivemq --prefix emon/<hex acak>
```

Broker publik bisa dibaca siapa pun; simulator tidak mengirim data sensitif.

## Struktur

- `src/constants.js` ambang dan konstanta (salinan dari `docs/assumptions.md`)
- `src/ats.js`, `src/soc.js`, `src/alarms.js`, `src/battery.js` logika murni (diuji)
- `src/device.js` model rangkaian dan perangkat, `src/engine.js` pembentuk payload per tick
- `src/scenarios.js` definisi skenario, `src/outbox.js` buffer WiFi putus
- `src/runner.js` koneksi MQTT (fungsi `connect` diinjeksi, dipakai juga oleh tes e2e di `bridge/`)
- `src/cli.js` CLI

## Asumsi khusus simulator

- Tabel OCV VRLA, hambatan dalam 0,08 ohm, arus charger maksimal 1 A dengan taper, float 0,05 A: angka ilustratif, bukan hasil ukur.
- Alarm `battery_low` hilang bila SOC > 61 % dan (tidak mengosongkan atau V >= 11,6 V); `battery_critical` hilang bila tidak mengosongkan atau V >= 11,1 V. Histeresis ini tidak ada di `docs/assumptions.md`.
- Telemetry adalah nilai sesaat di akhir interval (bukan rata-rata 2 detik) dengan noise kecil.
- Selama 5 detik tunggu pulih, charger sudah aktif sementara beban masih di baterai, sehingga `load_p = max(0, -battery.p)` lebih kecil dari beban sebenarnya (sama dengan rumus firmware).
