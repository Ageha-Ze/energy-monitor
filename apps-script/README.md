# Apps Script riwayat panel datacenter

Web app Google Apps Script yang menerima payload gateway dari Node-RED Mas Danu (`doPost`) dan melayani riwayat untuk route handler server Next.js (`doGet`). Google Spreadsheet menjadi database. Format body, amplop respons, kode error, dan kolom sheet mengikuti kontrak v2 di `docs/data-contract.md` dan `schema/`.

## Update 2026-12-26: alarm rack mengikuti kipas

Alarm "rack panas" aktif saat kipas rack menyala atau suhu 36 °C, dan hilang saat kipas mati dan suhu di bawah 35 °C. PLN padam dan PLN kembali (`pm.v` 50 V) kini juga ditulis ke sheet `events`. Sensor suhu yang tidak terbaca (di bawah 10 °C) ditulis sebagai `sensor_fault`. Sensor bermasalah menunggu dua pesan berurutan; PLN padam menunggu lima (sekitar 35 detik, sejak 2026-12-30). Ini menggantikan versi 40/35. Hanya `Lib.gs` yang berubah, `Code.gs` tidak. Tempel ulang `Lib.gs` (dan `Code.gs` bila versi "payload baru" di bawah belum terpasang), lalu Deploy, Manage deployments, Edit, Version: New version, Deploy. State alarm dari kedua script lama terbaca tanpa langkah tambahan.

## Update 2026-12-25: payload baru (pm)

Gateway kini mengirim `pzem` hanya berisi `v`, `i`, `f`, ditambah objek `pm` (power meter PLN). Script baru juga toleran: kunci tambahan disimpan di kolom `extra`, kunci `pzem`/`pm` yang hilang menjadi kosong. Script lama menolak semua pesan baru sehingga Sheet berhenti terisi. Yang perlu dilakukan:

1. Tempel ulang isi `Code.gs` dan `Lib.gs` terbaru ke editor Apps Script, simpan.
2. Deploy, Manage deployments, Edit, Version: New version, Deploy. URL `/exec` dan token tetap sama.

Header bertambah otomatis pada tulisan atau agregasi berikutnya (atau jalankan `setup`): `pm_v`, `pm_i`, `pm_f` di ujung `readings` dan `pm_v_avg`, `pm_i_avg`, `pm_f_avg` di ujung `readings_1m`. Data lama tidak diubah, sel barunya terbaca `null`. Data yang ditolak selama script lama aktif tidak tersimpan, kecuali dikirim ulang dalam 7 hari.

## Isi folder

| File | Isi |
|---|---|
| `Code.gs` | Semua panggilan layanan Google: `doPost`, `doGet`, trigger `aggregateTrigger` dan `retentionTrigger`, `setup`, `generateToken`. |
| `Lib.gs` | Logika murni: salinan `schema/contract-core.js` (normalisasi, `deriveEvents`, `sanitizeCell`, dan lain-lain), rencana batch POST, agregasi 1 menit, downsample, parameter, CSV. Tanpa layanan Apps Script. |
| `appsscript.json` | Zona waktu Asia/Jakarta, runtime V8, web app Execute as Me, akses Anyone. |
| `test/` | Uji Node: paritas dengan `schema/contract-core.js`, logika murni, dan alur penuh dengan tiruan layanan Apps Script. |

Apps Script memuat semua `.gs` ke satu ruang global, jadi `Code.gs` langsung memanggil fungsi `Lib.gs`. Di Node, `test/helpers/load.js` memuat keduanya dengan `vm`, tanpa langkah build.

## Menjalankan uji

```
cd apps-script
npm install
npm test
```

Tanpa dependensi, butuh Node 22. `test/parity.test.js` menjalankan `Lib.gs` dan `schema/contract-core.js` pada semua fixture (`schema/fixtures/manifest.json`, `schema/fixtures/derive/*.json`) dan konstanta kolom, lalu membandingkan hasilnya. Bila `contract-core.js` berubah, tes ini gagal sampai bagian "Salinan contract-core" di `Lib.gs` disamakan.

## Membuat Spreadsheet dan memasang script

1. Buat Google Spreadsheet kosong, misalnya `datacenter-panel`.
2. Extensions, Apps Script. Project ini terikat ke spreadsheet tersebut. (Alternatif: script mandiri, lalu isi Script Property `SPREADSHEET_ID`.)
3. Project Settings, centang "Show appsscript.json manifest file in editor". Isi `appsscript.json` dengan file di folder ini.
4. Buat file `Code.gs` dan `Lib.gs` lalu tempel isinya. Atau pakai `clasp push` (`.claspignore` sudah membatasi file yang diunggah).
5. Pilih fungsi `setup`, Run, setujui izin. `setup` aman diulang. Ia mengatur zona waktu spreadsheet ke Asia/Jakarta, membuat sheet `readings`, `readings_1m`, `events` dengan header dan baris 1 dibekukan, memangkas kolom dan baris kosong (setiap sel grid dihitung ke batas 10 juta), memberi format teks pada kolom `ts_wib`, `extra`, `type`, `severity`, `detail` (agar `2026-12-20 15:54:00` tidak diubah Sheets menjadi tanggal), menghapus sheet bawaan yang kosong, dan memasang trigger:

| Fungsi | Jadwal | Tugas |
|---|---|---|
| `aggregateTrigger` | tiap 5 menit | mengisi `readings_1m` untuk menit yang sudah tertutup (idempoten) |
| `retentionTrigger` | harian sekitar pukul 03.00 WIB | menghapus baris yang melewati retensi |

Kolom sheet persis `READING_COLUMNS`, `READING_1M_COLUMNS`, `EVENT_COLUMNS` di kontrak.

## Token

Token ada di Script Property `API_TOKENS`, daftar dipisah koma (boleh lebih dari satu agar rotasi tanpa putus). Perbandingan memakai waktu konstan.

1. Jalankan fungsi `generateToken` di editor, buka Execution log, salin token 64 karakter heksadesimal. Buat satu token untuk Node-RED dan satu untuk Next.js.
2. Project Settings, Script Properties, tambah `API_TOKENS` bernilai `tokenNodeRed,tokenNextjs`.
3. Rotasi: tambahkan token baru di belakang daftar, ganti di klien, lalu hapus token lama.

Token tidak boleh masuk repo. Token hanya dipakai server (Node-RED dan Next.js), tidak pernah di browser.

## Deploy web app

1. Deploy, New deployment, tipe Web app.
2. Execute as: Me. Who has access: Anyone.
3. Salin Web app URL. Setiap perubahan kode butuh Manage deployments, Edit, New version, supaya URL `/exec` yang sama memakai kode terbaru.

URL untuk Mas Danu (token Node-RED):

```
https://script.google.com/macros/s/<ID>/exec?token=<TOKEN>
```

Pengecekan cepat: buka `https://script.google.com/macros/s/<ID>/exec?action=latest&token=<TOKEN>` di browser. Hasilnya JSON amplop `{"ok":true,...}`. Token salah memberi `UNAUTHORIZED` (tetap HTTP 200, lihat kontrak).

## Konfigurasi node HTTP request di Node-RED

Hanya memakai pengaturan yang ada di node `http request` bawaan.

1. Letakkan node `http request` setelah node yang menambahkan `timestamp` WIB, pada alur yang payload-nya sama dengan yang dikirim ke MQTT.
2. Method: POST.
3. URL: `https://script.google.com/macros/s/<ID>/exec?token=<TOKEN>`.
4. Body: kirim `msg.payload` sebagai JSON. Pastikan header `Content-Type: application/json`, misalnya dengan node `change` atau `function` sebelumnya yang mengisi `msg.headers = {"Content-Type": "application/json"}`. `msg.payload` boleh satu objek atau array 1 sampai 200 objek.
5. Return: parsed JSON object (agar balasan `{"ok":true,"data":{"accepted":1,...}}` mudah diperiksa), atau UTF-8 string.
6. Redirect: Apps Script membalas POST dengan 302 ke alamat `script.googleusercontent.com`; balasan JSON diambil dari alamat itu. Klien harus mengikuti redirect. Periksa pada instance Mas Danu: bila `msg.statusCode` akhir 200 dan payload berisi `ok`, redirect sudah diikuti. Bila `msg.statusCode` 302, redirect tidak diikuti; tambahkan node `http request` kedua dengan method GET dan URL dari `msg.headers.location` (tanpa body). Data tetap tersimpan karena `doPost` berjalan pada permintaan pertama, redirect hanya untuk mengambil balasan.
7. Periksa `msg.payload.ok`. `LOCK_TIMEOUT` dan `INTERNAL` bertanda `retryable: true`; pesan bisa dikirim ulang dengan aman karena dedup per `timestamp`.

Catatan: perilaku redirect di atas belum diuji pada Node-RED Mas Danu (versi tidak diketahui), jadi langkah 6 harus diverifikasi saat uji sambung pertama.

## Perilaku doPost

Urutan, semuanya di dalam `LockService` (tunggu maksimal 20 detik, lalu `LOCK_TIMEOUT`):

1. Token, ukuran body (1 MiB), JSON, bentuk (objek atau array 1 sampai 200).
2. Tiap item divalidasi dengan `normalizeGatewayPayload` (nowS = waktu terima). Item ditolak per item: `SCHEMA_INVALID`, `TS_IN_FUTURE`, `TS_TOO_OLD`, atau `PAYLOAD_TOO_LARGE` (item di atas 4 KB).
3. Dedup per `ts_wib`: daftar 2000 kunci terbaru (sekitar 2,8 jam) disimpan di `CacheService` (6 jam). Bila cache kosong, daftar dibangun dari 2000 baris terakhir sheet; lima baris terakhir sheet selalu diperiksa juga. Duplikat di luar jendela itu tidak terdeteksi.
4. Item baru diurutkan menurut `ts`, ditambahkan sekaligus dengan satu `setValues`.
5. Event: `deriveEvents(reading terakhir, reading ini, state)` per item; reading terakhir (`LAST_READING`) dan state histeresis (`EVENT_STATE`) ada di Script Properties. Item yang lebih tua dari reading terakhir (backfill) tidak menurunkan event. Event dedup per `ts_wib|type|room`.
6. Bila data masuk di belakang watermark agregasi, `AGG_DIRTY_FROM` diisi agar menit itu dihitung ulang oleh trigger.

Sel teks melewati `sanitizeCell` (awalan `= + - @ tab CR` diberi apostrof) dan dibalik `unsanitizeCell` saat dibaca. Bila proses gagal di tengah (sangat jarang), kiriman ulang dideduplikasi oleh readings, tetapi event dari batch itu bisa hilang.

## Perilaku doGet

Semua respons HTTP 200 dengan amplop kontrak. `meta` selalu berisi `schema_version`, `server_ts`, `cached`. Tambahan untuk `range`, `events`, `export_csv`:

| Field meta | Arti |
|---|---|
| `retention_days` | retensi sumber data yang dipakai (raw 7, 1m 45, events 180) |
| `available_from` | epoch detik batas terlama yang masih disimpan |
| `truncated` | true bila `from` lebih lama dari `available_from`: respons hanya memuat data yang tersedia, bukan error |

- `range`: `raw` dari `readings`; `1m` dan di atasnya dari `readings_1m`, `5m`, `15m`, `1h` dihitung ulang (rata-rata berbobot `count`, min/max, nilai terakhir). Menit yang belum diagregasi trigger (beberapa menit terakhir) dihitung langsung dari data mentah, jadi ujung kanan tetap lengkap. Rentang bucket diperlebar ke bucket utuh (`alignRange`). Rentang tengah-terbuka `[from, to)`.
- `latest`: reading terbaru, `age_s` dari `received_at`, maksimal 20 event; di-cache `CacheService` 5 detik (`meta.cached`).
- `events`: default 24 jam terakhir, terbaru dulu, `limit` default 200, nilai di atas 500 dipotong ke 500.
- `export_csv`: `kind=readings` memakai resolusi yang sama dengan `range`; `kind=events` urut naik menurut waktu. Sel CSV melewati `sanitizeCell`.
- Lebih dari 90 hari atau lebih dari 20000 baris: `RANGE_TOO_LARGE`.

## Retensi dan batas 10 juta sel

Google Sheets menghitung seluruh grid (baris x kolom yang dialokasikan), bukan hanya sel terisi. Karena itu `setup` memangkas kolom, baris ditambah per 2000, dan `retentionTrigger` menghapus baris (grid ikut mengecil).

| Sheet | Kolom | Retensi | Baris maksimal | Sel |
|---|---|---|---|---|
| `readings` | 27 | 7 hari (dihapus harian, jadi paling lama 8 hari) | 17.280 x 8 = 138.240 | 3.732.480 |
| `readings_1m` | 33 | 45 hari (paling lama 46) | 1.440 x 46 = 66.240 | 2.185.920 |
| `events` | 7 | 180 hari | asumsi 500 per hari = 90.000 | 630.000 |
| Total | | | | sekitar 6,55 juta |

Bahkan bila `events` menghasilkan 2000 baris per hari (360.000 baris, 2,52 juta sel), total sekitar 8,44 juta, masih di bawah 10 juta. Jumlah sel aktual disimpan di Script Property `CELL_COUNT` tiap `setup` dan `retentionTrigger`; peringatan ditulis ke log bila lewat 8,5 juta. Retensi bisa diubah lewat Script Properties `RETENTION_RAW_DAYS`, `RETENTION_1M_DAYS`, `RETENTION_EVENTS_DAYS`.

Retensi hanya menghapus awalan baris yang berurutan lebih tua dari batas (baca kolom `ts`, hapus per potongan 20000 baris dengan lock per potongan). Data backfill yang tersisip tidak berurutan baru terhapus setelah menjadi awalan. Data lebih tua dari 7 hari tidak bisa di-backfill karena POST menolaknya.

## Kuota dan batas eksekusi

- Satu `doPost` diperkirakan di bawah 1 detik (satu tulis ke sheet, beberapa pembacaan ringan); angka ini belum diukur di Apps Script asli. Dengan satu payload tiap 5 detik eksekusi tidak tumpang tindih; lock melindungi bila Node-RED mengirim paralel.
- `aggregateTrigger` memproses paling banyak 360 menit per eksekusi dan mengejar ketinggalan di eksekusi berikutnya. `retentionTrigger` berhenti setelah 4,5 menit (batas satu eksekusi 6 menit) dan melanjutkan keesokan harinya.
- Kuota harian akun (waktu trigger total, jumlah eksekusi web app) berbeda untuk akun Gmail biasa dan Workspace dan dapat berubah; periksa dokumentasi kuota Google dan dashboard Executions setelah beberapa hari berjalan (sekitar 17 ribu `doPost` per hari).
