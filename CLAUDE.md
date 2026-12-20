# Datacenter Panel Monitor: MQTT, Google Sheets, dashboard web

Proyek (tugas kuliah): dashboard monitoring panel simulasi datacenter. Hardware dibuat dan dioperasikan tim Mas Danu; kita TIDAK menulis firmware. Kita membuat: dashboard web, penyimpanan riwayat (Apps Script + Google Sheet), simulator untuk pengembangan.

Versi lama (ESP32 + INA219 + ATS DC 12 V) ada di branch `master`. Branch kerja: `datacenter`. Folder `firmware/` dan `bridge/src/` adalah warisan dan tidak dipakai lagi (jangan dihapus tanpa izin orkestrator).

## Hardware (milik tim Mas Danu)
Gateway "Smart Edge Module" (RS485 + DI/DO), power meter PZEM di jalur UPS, 3 sensor suhu dan kelembaban XY-MD02, 3 kipas lewat relay K1 sampai K3, MCB yang hanya memutus jalur kipas, PS 24 VDC. Panel dibagi 4 ruang, nomor 1 sampai 4 dari kiri: ruang 1, 2, 3 masing-masing berisi MD02 nomor sama dan kipas K nomor sama; ruang 4 berisi relay dan MCB.
Relay kipas otomatis oleh gateway: ON saat suhu 36 °C, OFF saat 35 °C. Power meter tambahan akan menyusul (format belum ada).

## Arsitektur (diputuskan 2026-12-20)
Gateway -> Node-RED di VPS Mas Danu (menambah `timestamp` WIB) -> MQTT broker publik `broker.emqx.io`, topik `datacenter/panel/smart_edge_module/telemetry`, kira-kira tiap 5 detik.
- Live: browser subscribe langsung lewat WSS `wss://broker.emqx.io:8084/mqtt`.
- Riwayat: Node-RED Mas Danu juga mem-POST payload yang sama ke Google Apps Script web app (`/exec?token=...`, token di query karena Apps Script tidak bisa membaca header) -> Google Spreadsheet. Kita tidak menjalankan server 24 jam sendiri.
- Dashboard Next.js (Vercel): riwayat, kejadian, dan CSV dari Apps Script lewat route handler server.

## Kontrak data (sumber kebenaran: schema/ dan docs/data-contract.md)
Payload mentah dan pengamatan nyata: `docs/payload-datacenter-2026-12-17.md`. Aturan penting:
- `timestamp` teks `YYYY-MM-DD HH:mm:ss` WIB (UTC+7).
- `mcbClosedStatus`: 1 = terhubung, 0 = trip; dulu sempat boolean, harus diterima keduanya.
- `control.kN` adalah perintah relay, bukan bukti kipas berputar. Kipas efektif menyala hanya bila `kN = 1` DAN MCB terhubung. Di UI kipas ditampilkan mati bila MCB trip.
- Pesan bisa dobel dengan `timestamp` sama dan interval tidak teratur: dedup per `timestamp`.
- Gateway bisa macet sehingga nilai beku dengan timestamp baru: deteksi dan tampilkan peringatan.
Perubahan kontrak hanya oleh agent contract-architect atau orkestrator.

## Keamanan
- Broker publik tanpa autentikasi, topik mudah ditebak: siapa pun bisa publish. Dashboard read-only, validasi setiap payload, abaikan yang tidak valid dan timestamp jauh di masa depan. Tanpa perintah kontrol jarak jauh.
- Tidak ada secret di repo. Hanya `.env.example`.
- Sanitasi sebelum ke Sheet (sel teks berawalan = + - @ diberi apostrof).
- Token Apps Script hanya di server (route handler Next.js dan Node-RED Mas Danu), tidak pernah di browser.

## Konvensi
- Identifier kode bahasa Inggris. UI dan dokumentasi bahasa Indonesia.
- Teks UI dan copy dashboard: tanpa tanda em dash, tanpa penomoran gaya 01/02/03.
- Kode sederhana, komentar singkat untuk logika non-obvious. Unit test untuk logika murni.
- Jangan mengarang perilaku hardware. Asumsi ditulis di `docs/assumptions.md`.

## Cara kerja
Orkestrasi lewat subagent di `.claude/agents/`. Masing-masing agent hanya menulis di folder miliknya.
