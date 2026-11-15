# Apps Script energy monitor

Web App Google Apps Script yang menerima batch telemetry dan event dari bridge (`doPost`) dan melayani riwayat untuk route handler Next.js (`doGet`). Google Spreadsheet dipakai sebagai database. Kontrak (format body, respons, kode error, kolom sheet) ada di `docs/data-contract.md` dan `schema/`; kode ini mengikuti kontrak v1.

## Isi folder

| File | Isi |
|---|---|
| `Code.gs` | Entry point `doPost`, `doGet`, trigger `aggregateTrigger` dan `retentionTrigger`, `setup`, `clearConfigCache`. Semua panggilan `SpreadsheetApp`, `CacheService`, `PropertiesService`, `LockService`, `ContentService`, `ScriptApp` ada di sini. |
| `Lib.gs` | Logika murni: validasi item (setara schema), sanitasi formula, dedup, konversi baris, agregasi/downsample, parsing parameter, CSV, format waktu. Tidak memakai layanan Apps Script. |
| `appsscript.json` | Manifest: zona waktu Asia/Jakarta, runtime V8, web app Execute as Me, akses Anyone. |
| `test/` | Uji Node (`node:test`) untuk `Lib.gs` dan uji alur `doPost`/`doGet`/trigger dengan tiruan layanan Apps Script. |

Kenapa dua file `.gs`: Apps Script memuat semua file `.gs` ke satu ruang global, jadi `Code.gs` langsung memanggil fungsi di `Lib.gs`. Di Node, `test/helpers/load.js` memuat kedua file dengan `vm.runInThisContext` sehingga fungsi yang sama persis bisa diuji tanpa langkah build atau penyalinan kode.

## Menjalankan uji

```
cd apps-script
npm test
```

Butuh Node 22, tanpa dependensi. Uji diferensial terhadap validator ajv (`schema/index.js`) berjalan bila `schema/node_modules` sudah dipasang (`cd schema && npm install`), selain itu dilewati.

## Membuat Spreadsheet

1. Buat Google Spreadsheet baru, misalnya bernama `energy-monitor`. Cara cepat: unggah `apps-script/template/energy-monitor.xlsx` ke Google Drive, buka, lalu File, Save as Google Sheets. Template ini sudah berisi sheet `readings`, `readings_1m`, `events` dengan header yang benar. Langkah `setup` di bawah tetap wajib dijalankan (format kolom, zona waktu, trigger). Kerjakan langkah berikutnya di file Google Sheets hasil konversi, bukan di file .xlsx.
2. Menu Extensions, Apps Script. Proyek script yang terbuka terikat (bound) ke spreadsheet ini.
3. Di editor Apps Script, Project Settings, centang "Show appsscript.json manifest file in editor".
4. Tempel kode (lihat bagian berikut), simpan.
5. Pilih fungsi `setup` di toolbar, Run. Setujui izin (akses spreadsheet dan pengelolaan trigger). `setup` aman dijalankan ulang; ia:
   - mengatur zona waktu spreadsheet ke Asia/Jakarta,
   - membuat sheet `readings`, `readings_1m`, `events` dengan header baris 1 dan baris 1 dibekukan,
   - memangkas kolom kosong (setiap sel grid ikut dihitung ke batas 10 juta sel),
   - memberi format plain text pada kolom teks (`device_id`, `boot_id`, `active_source`, `type`, `severity`, `detail`) dan format tanggal pada kolom `time`,
   - menghapus sheet bawaan yang kosong,
   - memasang trigger `aggregateTrigger` (tiap 15 menit) dan `retentionTrigger` (harian, sekitar pukul 03.00 WIB).

Struktur kolom (persis seperti kontrak):

| Sheet | Kolom |
|---|---|
| `readings` (A sampai X) | `ts, time, device_id, boot_id, seq, utility_v, utility_i, utility_p, battery_v, battery_i, battery_p, load_p, active_source, load_level, soc_pct, energy_wh_remaining, runtime_min_est, alarm_utility_down, alarm_battery_low, alarm_battery_critical, rssi, uptime_s, received_at, schema_version` |
| `readings_1m` (A sampai T) | `bucket_ts, time, device_id, n, utility_v, utility_i, utility_p, battery_v, battery_i, battery_p, load_p, active_source, load_level, soc_pct, energy_wh_remaining, runtime_min_est, alarm_utility_down, alarm_battery_low, alarm_battery_critical, rssi` |
| `events` (A sampai P) | `ts, time, device_id, boot_id, seq, type, severity, detail, snap_utility_v, snap_battery_v, snap_battery_i, snap_load_p, snap_soc_pct, snap_active_source, received_at, schema_version` |

Jangan mengubah urutan kolom, menyisipkan kolom, atau mengurutkan sheet secara manual. Kode membaca kolom berdasarkan posisi dan mengandalkan `readings_1m` terurut menurut `bucket_ts`.

## Menempel kode

Cara manual: di editor, isi `Code.gs` dengan isi `apps-script/Code.gs`, tambah file script `Lib` (menjadi `Lib.gs`) berisi `apps-script/Lib.gs`, dan ganti isi `appsscript.json` dengan `apps-script/appsscript.json`.

Cara clasp (opsional):

```
npm install -g @google/clasp
clasp login
cd apps-script
clasp clone <SCRIPT_ID>      # Script ID dari Project Settings; membuat .clasp.json (diabaikan git)
clasp push                   # .claspignore membatasi ke Code.gs, Lib.gs, appsscript.json
```

`clasp clone` menimpa file lokal dengan versi di Google; jalankan di folder sementara lalu salin `.clasp.json` ke `apps-script/` bila sudah ada kode lokal.

## Token di Script Properties

Token tidak pernah ditulis di kode atau repo.

1. Buat token acak (32 sampai 128 karakter `[A-Za-z0-9_-]`):
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
2. Editor Apps Script, Project Settings, Script Properties, Add script property:
   - Property: `API_TOKENS`
   - Value: token tadi. Boleh dua token dipisah koma saat rotasi.
3. Isi token yang sama di env bridge dan env server Next.js (lihat `.env.example` masing-masing). Jangan pernah di kode browser.

Properti lain (opsional):

| Properti | Default | Arti |
|---|---|---|
| `SPREADSHEET_ID` | | Hanya bila script dibuat standalone (tidak bound). |
| `RAW_RETENTION_DAYS` | 3 | Umur maksimum data mentah di `readings`. |
| `AGG_RETENTION_DAYS` | 120 | Umur maksimum `readings_1m` di spreadsheet utama; lebih tua dipindah ke arsip bulanan. |

Properti yang dikelola script sendiri, jangan diubah: `AGG_WATERMARK`, `ARCHIVE_1M_YYYY_MM`, dan kunci berawalan `dd|` (status dedup).

Token disimpan di CacheService selama 60 detik untuk menghemat kuota Properties. Setelah mengubah `API_TOKENS`, jalankan `clearConfigCache` dari editor agar langsung berlaku.

## Deploy Web App

1. Deploy, New deployment, tipe Web app.
2. Execute as: **Me** (script menulis ke spreadsheet milik Anda).
3. Who has access: **Anyone** (bridge dan server Next.js memanggil tanpa login Google; keamanan dari token).
4. Deploy, salin URL yang berakhiran `/exec`. URL ini dipakai bridge (`APPS_SCRIPT_URL` atau nama env yang dipakai bridge) dan route handler web.
5. Setiap mengubah kode: Deploy, Manage deployments, edit deployment yang sama, Version: New version. URL tetap sama. Membuat "New deployment" menghasilkan URL baru.

Apps Script selalu menjawab HTTP 200; sukses atau gagal ditentukan field `ok`. Respons pertama berupa redirect 302 ke `script.googleusercontent.com`, klien harus mengikutinya.

## Uji dengan curl

Simpan token di variabel shell agar tidak tersimpan di riwayat perintah lewat teks literal, dan jangan bagikan URL lengkap berisi token.

```
export URL="https://script.google.com/macros/s/XXXX/exec"
export TOKEN="..."

# doPost dengan batch contoh (ganti token di fixture lewat jq)
jq --arg t "$TOKEN" '.token = $t' ../schema/fixtures/valid/post-body.batch.json > /tmp/body.json
curl -sL -H "Content-Type: application/json" --data @/tmp/body.json "$URL"
# ulangi perintah yang sama: semua item dihitung duplicate

# doGet
curl -sL "$URL?action=latest&token=$TOKEN"
curl -sL "$URL?action=range&downsample=1m&from=$(( $(date +%s) - 7200 ))&token=$TOKEN"
curl -sL "$URL?action=events&limit=20&token=$TOKEN"
curl -sL "$URL?action=export_csv&kind=readings&token=$TOKEN" | jq -r .data.csv | head
curl -sL "$URL?action=latest&token=salah"        # UNAUTHORIZED
```

`curl -L` dengan `--data` mengikuti 302 memakai GET; itu memang cara Apps Script mengirim respons POST. Fixture memakai `ts` tetap (November 2026), jadi untuk data "hari ini" ganti `ts` atau pakai simulator dan bridge.

## Rotasi token

1. Buat token baru (perintah di atas).
2. Script Properties: ubah `API_TOKENS` menjadi `lama,baru`. Jalankan `clearConfigCache`.
3. Ganti env token di bridge dan di server Next.js, restart keduanya. Antrian bridge yang gagal karena `UNAUTHORIZED` tetap tersimpan dan akan dikirim ulang.
4. Pastikan keduanya berjalan (log bridge tanpa `UNAUTHORIZED`, dashboard memuat riwayat).
5. Ubah `API_TOKENS` menjadi `baru` saja, jalankan `clearConfigCache`.

Bila token bocor: langsung set `API_TOKENS` ke token baru saja (langkah 5), lalu perbarui env. Data selama jeda tidak hilang karena bridge mengantri.

## Perilaku penting

- **Validasi** `doPost`: setiap item diperiksa dengan validator manual di `Lib.gs` yang setara dengan `schema/telemetry.schema.json` dan `schema/event.schema.json` (diuji terhadap fixture dan dibandingkan dengan ajv). Apps Script hanya menolak `ts` lebih dari 60 detik di masa depan; data lama dari antrian bridge diterima. Body yang bentuknya salah (bukan objek, `readings`/`events` bukan array, properti tingkat atas selain `token`, `readings`, `events`) ditolak `BAD_REQUEST`.
- **Urutan cek** (kontrak 1.0.1) `doPost`: body kosong (`BAD_REQUEST`), ukuran (`PAYLOAD_TOO_LARGE`), JSON (`BAD_REQUEST`), token (`UNAUTHORIZED`), bentuk termasuk properti top-level ekstra (`BAD_REQUEST`), jumlah item (`PAYLOAD_TOO_LARGE`), lalu lock (`LOCK_TIMEOUT` setelah 10 detik). `doGet`: token, `action`, `device_id`, parameter action, lalu batas titik (`RANGE_TOO_LARGE`).
- **Default `device_id`**: `latest`, `range`, `export_csv kind=readings` memakai perangkat reading terbaru; `events` dan `export_csv kind=events` mencakup semua perangkat. Nama file CSV `energy-{kind}-{device|all}-{from}-{to}.csv` (UTC `YYYYMMDDTHHMMZ`, rentang efektif).
- **Penyejajaran bucket**: resolusi dipilih dari rentang yang diminta, lalu untuk resolusi ber-bucket `from`/`to` dilebarkan ke grid UTC (`alignRange`) dan rentang efektif dikembalikan di respons. `raw` tetap `[from, to)`. Bila `from` efektif lebih tua dari retensi resolusi itu, respons `range` memuat `available_from` (raw: `RAW_RETENTION_DAYS`, bucket: `AGG_RETENTION_DAYS`, dibulatkan ke menit); nilai retensi di-cache 300 detik.
- **Data terlambat**: reading dengan `ts` di bawah `AGG_WATERMARK` tetap disimpan di `readings` (terlihat di `raw`) tetapi tidak mengubah `readings_1m`.
- **Penulisan**: di dalam `LockService` script lock, satu `setValues` per sheet per request. Grid ditambah 2.000 baris sekaligus bila perlu, dan baris baru langsung diformat plain text sebelum diisi (agar `boot_id` seperti `12345678` tidak menjadi angka).
- **Sanitasi**: setiap sel teks yang diawali `=`, `+`, `-`, `@`, tab, atau CR diberi awalan `'` (sama dengan `sanitizeCell` di `schema/index.js`), juga di CSV. Saat dibaca kembali untuk JSON, apostrof pelindung dibuang (`unsanitizeCell`) sehingga `detail` kembali seperti aslinya; CSV menyanitasi ulang nilai asli itu, jadi tidak pernah ada apostrof ganda.
- **Cache** (CacheService, script cache): `latest` 5 detik, `events` 10 detik, `range` 30 detik (`raw`, `1m`) atau 300 detik (lebih kasar). `latest` dan `events` diinvalidasi saat ada reading atau event baru (penghitung generasi di cache yang naik 1 per doPost di dalam lock, jadi dua doPost dalam milidetik yang sama tetap mengganti generasi; bila penghitung hilang dari cache, mulai lagi dari jam dalam milidetik). `range` hanya mengandalkan TTL, sesuai batas basi kontrak; kunci cache memakai parameter mentah, jadi permintaan tanpa `to` dalam 30 detik yang sama memakai hasil yang sama. Respons di atas 90 KB dipecah ke beberapa entri; di atas sekitar 1,8 MB tidak di-cache. `export_csv` tidak di-cache. Kunci cache tidak pernah memuat token.

### Dedup 24 jam

Kunci kontrak `{kind}|{device_id}|{boot_id}|{seq}`. Karena `seq` naik 1 per pesan dalam satu boot, script menyimpan per aliran (`kind`, `device_id`, `boot_id`) daftar rentang `seq` yang sudah tersimpan, misalnya `[[0,9120]]`, di Script Properties (kunci `dd|telemetry|em-proto-01|3fa92c10`). Dibaca dan ditulis di dalam lock, satu `getProperties` dan satu `setProperties` per request. CacheService tidak dipakai untuk dedup karena TTL maksimumnya 6 jam.

Keterbatasan:
- Satu aliran menyimpan paling banyak 200 rentang. Bila data sangat sering hilang (celah `seq`), rentang paling lama dibuang, dan duplikat untuk `seq` yang sangat lama itu bisa lolos.
- Aliran yang tidak menerima data selama 2 hari dihapus oleh trigger harian (jadi jaminan minimal 24 jam terpenuhi), dan paling banyak 1.000 aliran disimpan.
- Agar kuota total Properties tidak habis di antara dua run trigger harian, `doPost` juga memangkas: bila jumlah aliran (termasuk yang baru) lebih dari 950, aliran dengan pembaruan tertua dihapus sampai tersisa 900 (maksimal 100 hapus per request, aliran yang sedang ditulis tidak pernah dihapus).
- Status dedup disimpan setelah baris ditulis. Bila `setProperties` gagal (kuota, error sementara), kegagalan hanya dicatat `console.error` dan respons tetap `ok: true` karena baris sudah tersimpan; bridge menghapus batch sehingga tidak ada siklus retry yang menulis ulang. Akibatnya status dedup untuk batch itu hilang: bila batch yang sama tetap terkirim lagi (misalnya respons hilang di jaringan), bisa muncul satu baris ganda. Data tidak pernah hilang.
- Bila Script Properties dihapus manual, dedup mulai dari kosong.

### Retensi dan perhitungan sel

Batas Google Sheets: 10 juta sel per spreadsheet, dihitung dari ukuran grid (termasuk sel kosong).

| Sheet | Perhitungan | Sel |
|---|---|---|
| `readings` | 24 kolom x 43.200 baris/hari x maksimal sekitar 4 hari (3 hari retensi + 1 hari sampai trigger berikut) + 2.000 baris cadangan | sekitar 4,2 juta |
| `readings_1m` | 20 kolom x 1.440 baris/hari x 120 hari | sekitar 3,5 juta |
| `events` | 16 kolom x misalnya 50 event/hari x 365 hari | sekitar 0,3 juta per tahun |
| Total | satu perangkat | sekitar 8 juta, sisa sekitar 2 juta |

Alur:
1. `aggregateTrigger` tiap 15 menit: menit yang sudah berakhir lebih dari 20 menit lalu (melewati jendela ts bridge) dirata-rata dari `readings` ke `readings_1m` per `device_id`, mengikuti tabel agregasi kontrak. `AGG_WATERMARK` mencatat batas menit yang sudah diagregasi. Satu jendela maksimal 6 jam data; saat mengejar ketertinggalan, beberapa jendela diproses sampai anggaran 60 detik habis, sisanya pada run berikut.
2. `retentionTrigger` harian: menjalankan agregasi dulu, lalu menghapus baris `readings` dengan `ts` lebih tua dari `RAW_RETENTION_DAYS` dan di bawah watermark (data yang belum diagregasi tidak pernah dihapus). Penghapusan berupa satu blok baris teratas (`deleteRows`) di dalam write lock.
3. Baris `readings_1m` lebih tua dari `AGG_RETENTION_DAYS` dipindah ke spreadsheet arsip per bulan (`energy-monitor-archive-readings_1m-YYYY-MM`, dibuat otomatis di Drive Anda, ID di properti `ARCHIVE_1M_YYYY_MM`). Satu arsip bulanan sekitar 0,9 juta sel per perangkat.
4. Status dedup yang tidak aktif dipangkas, lalu jumlah sel dicatat di log; peringatan bila lebih dari 9 juta.

Konsekuensi:
- `range` dan `export_csv` hanya membaca spreadsheet utama: `raw` maksimal 3 hari ke belakang, bucket maksimal 120 hari. Data lebih tua hanya ada di arsip (buka manual).
- Reading yang datang setelah menitnya diagregasi tetap tersimpan di `readings` tetapi tidak mengubah agregat (keterbatasan yang diterima kontrak).
- Untuk dua perangkat atau lebih, turunkan `RAW_RETENTION_DAYS` dan `AGG_RETENTION_DAYS` (misalnya 2 dan 60) agar total tetap di bawah 10 juta.

## Kuota dan batas Apps Script yang relevan

Angka akun Google biasa (consumer); Google Workspace lebih longgar. Periksa halaman resmi "Quotas for Google Services" karena bisa berubah.

| Batas | Nilai | Dampak di sini |
|---|---|---|
| Waktu eksekusi per panggilan | 6 menit | `doPost` sekitar 8 sampai 500 item, jauh di bawah. Trigger dibatasi anggaran 60 detik (agregasi) dan sekitar 4 menit (retensi). |
| Total runtime trigger per hari | 90 menit | 96 run agregasi x beberapa detik + 1 run retensi, perkiraan di bawah 15 menit. |
| Eksekusi serentak | 30 per pengguna | Bridge mengirim berurutan; dashboard lewat cache route handler. Permintaan yang menunggu lock lebih dari 10 detik dijawab `LOCK_TIMEOUT` dan diulang bridge. |
| Properties read/write | 50.000 per hari | Per `doPost` 1 baca + 1 tulis (token dari cache), ditambah hapus aliran lama hanya saat lebih dari 950 aliran. Batch tiap 15 detik = sekitar 11.500 per hari. `doGet` biasanya 0 (token dan watermark dari cache). |
| Ukuran nilai Properties | 9 KB per nilai, 500 KB total | Satu aliran dedup maksimal sekitar 5 KB (200 rentang). |
| CacheService | nilai maksimal 100 KB, kunci 250 karakter, TTL maksimal 6 jam | Respons besar dipecah; kunci panjang di-hash MD5. |
| Trigger | 20 per pengguna per script | Dipakai 2. |
| Ukuran body POST | kontrak 512 KB | Dicek sebelum parse. |
| Sel spreadsheet | 10 juta | Lihat Retensi. |

## Hal yang hanya bisa diverifikasi di Google

- Perilaku apostrof di sel berformat plain text (disimpan literal atau dianggap escape). Kode menangani keduanya saat membaca.
- Waktu nyata `getValues` kolom `ts` sekitar 170 ribu baris dan `deleteRows` sekitar 43 ribu baris.
- `LockService.getDocumentLock()` tersedia pada script bound saat berjalan sebagai trigger dan web app.
- Pewarisan format plain text pada baris yang ditambah `insertRowsAfter`.
- Izin `SpreadsheetApp.create` untuk arsip dari trigger, dan redirect 302 Web App dengan klien bridge.
