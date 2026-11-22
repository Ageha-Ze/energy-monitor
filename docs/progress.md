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

## Fase 4, QA dan perbaikan (2026-11-15)
- Review QA: `docs/review-2026-11-15.md`, test plan `docs/test-plan.md` (0 kritis, 4 tinggi, 9 sedang, 11 rendah).
- Broker: HiveMQ Cloud gratis tidak tersedia untuk akun baru, kembali ke broker publik `broker.hivemq.com` dengan mitigasi (keputusan pengguna). Proyek ini tugas kuliah; prioritas demo, bukan hardening produksi.
- Diperbaiki dan diverifikasi ulang orkestrator: firmware T-03, S-01 sampai S-05 (`run-tests.mjs` PASS, 62.149 cek); bridge T-01, S-09, TLS 8883 (44 tes); simulator T-03 skenario `chatter`, S-05 (39 tes); apps-script T-02, R-01 (38 tes, integrasi 5x stabil); web T-01, R-10 (69 tes, lint, typecheck).
- Ditunda (dicatat sebagai keterbatasan): T-04, S-06, S-07, S-08, sebagian besar R.
- Belum: kompilasi ESP32 (disk C: penuh), review ulang QA untuk temuan tinggi, Fase 5 (README root, `docs/needs-device-testing.md`), Wokwi.

## Fase 5, dokumentasi (2026-11-15)
- `README.md` root: arsitektur, mulai cepat lokal, setup dari nol (Sheet dan Apps Script, bridge, Vercel, firmware), pin map, tes, keamanan dan keterbatasan.
- `docs/needs-device-testing.md`: checklist uji perangkat bertahap (A sampai F), rincian di `firmware/NEEDS_DEVICE_TESTING.md`.
- `docs/panduan-pengguna.md`: panduan dashboard untuk klien.
- Alur nyata terverifikasi: simulator, broker publik (TLS 8883), bridge, Apps Script ter-deploy, Google Sheet, dashboard lokal. Repo di GitHub.
- Belum: kompilasi ESP32 dan Wokwi, deploy Vercel (sedang dilakukan pengguna).

## Peningkatan tampilan (2026-11-21 sampai 2026-11-22)
- Ikon peralatan isometrik dari Blender (`assets/blender/build_icons.py`, ICON_FORMAT=WEBP untuk dashboard; 8 ikon total 54 KB).
- Tahap 1: animasi kejadian (saklar relay, cahaya sumber aktif, denyut banner), judul tab ikut alarm, kerangka memuat, sorotan perubahan nilai.
- Tahap 2: sparkline 5 menit di Pengukuran, favicon dan logo, metadata Open Graph dan gambar pratinjau link.
- Tahap 3: mode kiosk (`/#kiosk`, Fullscreen API) dan diagram potret untuk HP (< 640 px).
- Tahap 4: kontrak dipecah tanpa mengubah isi: `schema/contract-core.js` (konstanta dan fungsi murni tanpa ajv) diekspor ulang oleh `index.js` dan tersedia di sub-path `energy-monitor-contract/core`. Web mengimpor nilai dari `/core` sehingga ajv tidak lagi masuk muatan awal (sekitar 139 KB). Lighthouse lokal: Accessibility, Best Practices, SEO 100; Performance 64 sampai 81 tergantung beban laptop.
- Pratinjau setiap tahap di `E:\pratinjau-energy-monitor\`. Vercel akun gratis: setelah push, redeploy manual.
