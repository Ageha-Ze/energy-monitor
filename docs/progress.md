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

## Fase 2, implementasi paralel (2026-11-15)
Semua tes diverifikasi ulang oleh orkestrator:
- `apps-script`: `npm test` 31 lulus. Code.gs + Lib.gs (logika murni dimuat di Node via vm). Dedup per boot di Script Properties, readings_1m 120 hari lalu arsip bulanan.
- `bridge`: `npm test` 29 lulus (termasuk e2e aedes + simulator + bridge + mock). Port: broker TCP 1883, WS 8080 `/mqtt`, mock 8787.
- `simulator`: `npm test` 29 lulus. `node src/cli.js --scenario demo --broker local`.
- `web`: lint, build, `npm test` 54 lulus. Mode demo bila env kosong. `.npmrc install-links=true` (schema disalin, perlu `npm install` ulang setelah schema berubah).
- `firmware`: `node firmware/test/run-tests.mjs` PASS (clang NDK ke wasm32). Kompilasi ESP32 BELUM: core sedang dipasang ulang ke `E:\arduino-cli-data` karena disk C: penuh.
- Histeresis alarm ditambahkan ke `docs/assumptions.md`.

Celah kontrak terkumpul untuk revisi v1.0.1 (klarifikasi):
- export_csv kind=events: default device_id; nama file untuk events atau semua perangkat.
- Properti ekstra di body doPost: kode error.
- Apostrof sanitasi dibuang saat dibaca atau tidak.
- Batas bucket from/to yang tidak sejajar menit; range > 120 hari (arsip).
- Urutan cek token vs action di doGet.
- Kode error untuk upstream tak terjangkau di route web.
- PubSubClient hanya QoS 0 untuk publish (LWT tetap QoS 1).

## Fase 3, integrasi (2026-11-15, berjalan)
- Kontrak v1.0.1 (klarifikasi, schema_version tetap 1): lihat riwayat di `docs/data-contract.md`. `UPSTREAM_UNAVAILABLE` baru; perangkat publish QoS 0 kecuali LWT.
- E2E lokal (broker aedes + mock + bridge + simulator + web dev) LULUS untuk skenario outage, corrupt, wifi, drain. Route web latest/range/events/export dan error 400 benar. Jalur WebSocket browser diverifikasi dengan klien mqtt Node; visual dashboard belum dicek (ekstensi Chrome tidak terhubung).
- Penyesuaian v1.0.1 selesai di apps-script (33 tes), bridge (33, termasuk e2e), simulator (30), web (57). Semua diverifikasi ulang orkestrator.
- Catatan: paket `energy-monitor-contract` disalin (install-links); setelah schema berubah hapus `node_modules/energy-monitor-contract` lalu `npm install file:../schema` di bridge, simulator, web.
- Catatan: aedes 1.2 bisa membuang status retained (bug dedupe); dimatikan di broker lokal. HiveMQ tidak terdampak.
- Firmware: kompilasi ESP32 tertunda. Unduhan core dihentikan Claude Code karena memori sistem rendah; menunggu keputusan pengguna.
