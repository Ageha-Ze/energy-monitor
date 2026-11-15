---
name: energy-monitor
description: Orkestrasi pembangunan sistem monitoring energi ESP32 + MQTT (HiveMQ) + bridge Node.js + Google Apps Script/Spreadsheet + dashboard Next.js, dengan membagi pekerjaan ke subagent paralel. Gunakan skill ini setiap kali pengguna menyebut dashboard monitoring energi, backup power, ATS, INA219, MQTT HiveMQ, bridge ke Apps Script, simulator ESP32, atau ingin melanjutkan, memperbaiki, menguji, atau memperluas proyek ini, walaupun tidak menyebut nama skill secara eksplisit.
---

# Energy Monitor: playbook orkestrasi

Kamu (sesi utama) adalah orkestrator. Subagent tidak bisa memanggil subagent lain, jadi SEMUA delegasi dilakukan olehmu. Tugasmu: merencanakan, mendelegasikan dengan brief yang lengkap, memverifikasi hasil, mengintegrasikan, dan commit. Jangan mengerjakan sendiri pekerjaan yang sudah punya agent pemilik, kecuali integrasi kecil.

Baca dulu: `CLAUDE.md` dan `references/spec.md` (spesifikasi lengkap). Subagent yang tersedia ada di `.claude/agents/`:

| Agent | Memiliki (boleh menulis) | Tanggung jawab |
|---|---|---|
| contract-architect | `schema/`, `docs/data-contract.md` | Kontrak data, JSON Schema, tipe TS, fixture, API Apps Script |
| apps-script-dev | `apps-script/` | doPost/doGet, lock, batch, cache, retensi, panduan deploy |
| bridge-dev | `bridge/`, `simulator/` | Bridge MQTT ke Apps Script, simulator ESP32, mock Apps Script lokal |
| web-dev | `web/` | Dashboard Next.js |
| firmware-dev | `firmware/` | Sketch ESP32, logika ATS, SOC, MQTT, Wokwi |
| qa-reviewer | `docs/test-plan.md`, `docs/review-*.md` (read-only untuk kode) | Review independen, test plan, laporan temuan |

## Fase

**Fase 0, rencana (plan mode).** Tulis rencana singkat dan `docs/assumptions.md` (posisi INA219 di rangkaian, cara hitung daya beban, ambang ATS, kapasitas dan cut-off baterai). Tanyakan ke pengguna hanya hal yang benar-benar menghalangi (maksimal 3 pertanyaan). Tunggu persetujuan sebelum menulis kode.

**Fase 1, kontrak (berurutan).** Delegasikan ke `contract-architect`. Verifikasi hasilnya: JSON Schema valid, fixture lolos validasi, API Apps Script (action, parameter, bentuk respons) terdokumentasi. Setelah ini kontrak DIBEKUKAN. Commit.

**Fase 2, implementasi (PARALEL).** Panggil `apps-script-dev`, `bridge-dev`, `web-dev`, `firmware-dev` dalam SATU pesan agar jalan bersamaan. Mereka independen karena semua berpegang pada kontrak beku dan masing-masing hanya menulis di direktorinya. Jika sebuah agent butuh perubahan kontrak, ia melapor padamu, bukan mengubah sendiri; kamu putuskan, lalu kembali ke contract-architect dan beri tahu agent terkait.

**Fase 3, integrasi.** Jalankan end-to-end secara lokal: simulator -> HiveMQ (atau broker lokal Mosquitto bila offline) -> bridge -> mock Apps Script -> web. Skenario minimal: utility mati lalu pulih, baterai lemah, WiFi putus, payload rusak. Perbaiki ketidakcocokan dengan mengembalikan ke agent pemilik. Commit.

**Fase 4, QA independen.** Panggil `qa-reviewer`. Ia menulis `docs/test-plan.md` yang bisa dieksekusi dan `docs/review-<tanggal>.md` berisi temuan berprioritas (bug, risiko keamanan, celah kontrak, hal yang perlu uji di perangkat). Kirim setiap temuan ke agent pemilik, lalu minta review ulang pada item yang kritis.

**Fase 5, dokumentasi dan penutup.** README dengan langkah setup dari nol (Sheet dan deploy Apps Script, jalankan bridge, deploy web ke Vercel, flash firmware), `docs/needs-device-testing.md`, `docs/assumptions.md`. Commit akhir.

## Cara menulis brief delegasi (wajib)
Subagent TIDAK melihat percakapan ini. Setiap brief harus berdiri sendiri:
- Tujuan satu kalimat dan fase yang sedang berjalan
- Path file yang harus dibaca dulu (`CLAUDE.md`, `schema/`, `docs/data-contract.md`, bagian relevan di `references/spec.md`)
- Direktori yang boleh ditulis, dan larangan menyentuh yang lain
- Kriteria selesai yang bisa diperiksa (perintah yang harus lulus, perilaku yang harus terlihat)
- Format laporan balik, maksimal 200 kata: file yang diubah, cara menjalankan, asumsi, masalah terbuka, hal yang perlu uji di perangkat

## Aturan orkestrasi
- Paralel hanya untuk pekerjaan yang tidak berbagi file dan tidak saling menunggu hasil.
- Verifikasi laporan subagent dengan menjalankan sendiri perintah tes. Jangan percaya klaim "sudah lulus" tanpa bukti.
- Satu commit per fase, pesan commit jelas. Subagent tidak melakukan commit.
- Jika sebuah agent gagal dua kali pada hal yang sama, hentikan, ringkas masalahnya, dan tanyakan ke pengguna.
- Jangan mengubah arsitektur yang sudah diputuskan di `CLAUDE.md`.
- Konteks panjang: setelah tiap fase, ringkas hasil ke `docs/progress.md` agar sesi baru bisa melanjutkan.

## Definition of done
Simulasi utility mati terlihat di dashboard live, tercatat di Sheet (atau mock), dan bisa diekspor CSV. Semua test lulus. Firmware kompilasi bersih dan siap flash dengan pin map terdokumentasi. README bisa diikuti dari nol.
