# Energy Monitor: ESP32, MQTT, Google Sheets, dashboard web

Proyek: dashboard monitoring untuk prototype sistem distribusi daya dan backup power DC 12 V (mirip UPS mini). Hardware belum tersedia, jadi semua harus bisa dikembangkan dan diuji tanpa ESP32 (pakai simulator), lalu disambungkan ke board asli.

## Hardware target
ESP32 DevKit V1 (WROOM-32), 2x INA219 (utility 0x40, baterai 0x41), LCD 20x4 I2C (0x27), relay 2 kanal 5 V sebagai ATS, LED, buzzer, baterai VRLA 12 V 7 Ah + charger float, adaptor 12 V 3 A, beban DC 12 W dan 24 W.

## Arsitektur (SUDAH DIPUTUSKAN, jangan diganti)
ESP32 -> MQTT publish ke broker publik HiveMQ `broker.hivemq.com` (TLS 8883, WSS 8884 untuk browser; HiveMQ Cloud gratis sudah tidak tersedia, dikonfirmasi pengguna 2026-11-15) -> bridge Node.js (subscribe) -> POST ke Google Apps Script -> Google Spreadsheet.
Dashboard: grafik live subscribe MQTT via WebSocket di browser, riwayat dan CSV dari Apps Script lewat route handler Next.js.
Apps Script TIDAK bisa subscribe MQTT, itu alasan bridge ada.

## Struktur repo
firmware/ (Arduino C++), simulator/ (Node), bridge/ (Node), apps-script/Code.gs, web/ (Next.js App Router, TypeScript, Tailwind, Recharts), schema/ (JSON Schema, tipe, fixture), docs/.

## Kontrak data (sumber kebenaran: schema/ dan docs/data-contract.md)
Topik: `{TOPIC_PREFIX}/telemetry` (2 detik), `{TOPIC_PREFIX}/event`, `{TOPIC_PREFIX}/status` (retained, LWT).
Arus baterai bertanda: positif = mengisi, negatif = mengosongkan.
Perubahan kontrak hanya boleh oleh agent contract-architect atau orkestrator, bukan agent lain.

## Keamanan
- Broker publik tanpa autentikasi: siapa pun bisa publish ke topik. Mitigasi wajib: allowlist `device_id` dan batas laju di bridge, dashboard mengabaikan ts di masa depan. Prefix topik acak panjang dari env, tanpa data sensitif, tanpa perintah kontrol jarak jauh. Dashboard read-only.
- Tidak ada secret di repo. Hanya `.env.example`.
- Sanitasi input MQTT sebelum ke Sheet (cegah formula injection: sel teks berawalan = + - @ diberi awalan apostrof).
- Token Apps Script hanya di server (bridge dan route handler), tidak pernah di browser.

## Konvensi
- Identifier kode bahasa Inggris. UI dan dokumentasi bahasa Indonesia.
- Teks UI dan copy dashboard: tanpa tanda em dash, tanpa penomoran gaya 01/02/03.
- Kode sederhana, komentar singkat untuk logika non-obvious. Unit test untuk logika murni.
- Jangan mengarang perilaku hardware. Yang tidak bisa diverifikasi tanpa board ditulis di `docs/needs-device-testing.md`.
- Asumsi yang diambil ditulis di `docs/assumptions.md`.

## Cara kerja
Gunakan skill `energy-monitor` (`/energy-monitor`) untuk mengorkestrasi pekerjaan lewat subagent di `.claude/agents/`. Spesifikasi lengkap: `.claude/skills/energy-monitor/references/spec.md`.
