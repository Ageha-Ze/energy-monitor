# Progres

Ringkasan per fase agar sesi baru bisa melanjutkan.

## Fase 0, rencana (2026-11-15)
- Asumsi disetujui pengguna: charger float ber-input AC PLN sendiri, tingkat beban dideteksi dari daya terukur (ambang 18 W), arduino-cli boleh dipasang.
- Lihat `docs/assumptions.md`.
- Toolchain: Node 22. arduino-cli 1.6.0 di `~/tools/arduino-cli` (core esp32). Tanpa Mosquitto/Docker, uji offline memakai broker aedes.

## Fase 1, kontrak v1 (2026-11-15) BEKU
- `schema/` (JSON Schema telemetry, event, status, post-body; types.ts; validator index.js; 48 fixture) dan `docs/data-contract.md`.
- Tes: `cd schema && npm install && npm test` (58 lulus, termasuk tsc).
- Keputusan: seq telemetry dan event terpisah; dedup `kind|device_id|boot_id|seq`; LWT offline statis tanpa ts; bridge menolak ts > 900 s lalu atau > 60 s ke depan; downsample auto|raw|1m|5m|15m|1h; API Apps Script selalu HTTP 200 `{ok, data|error, meta}`.
- Tambahan: `alarms.battery_critical`, event `battery_critical_cleared`.
- Terbuka: dedup 24 jam di Apps Script, data terlambat setelah menit teragregasi, cara web mengimpor `schema/`.
