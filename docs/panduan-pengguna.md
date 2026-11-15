# Panduan pengguna dashboard

Dashboard menampilkan kondisi sistem backup power secara langsung, menyimpan riwayat di Google Spreadsheet, dan bisa mengekspor data ke CSV. Dashboard hanya untuk melihat: tidak ada tombol yang mengendalikan perangkat. Semua waktu ditampilkan dalam WIB.

## Tata letak

Di kiri ada sidebar menu (bisa diciutkan; di HP menjadi laci yang dibuka dengan tombol menu). Di atas ada header berisi nama halaman, nama perangkat, status koneksi, jam WIB, dan tombol tema terang atau gelap. Koneksi data live tetap tersambung saat berpindah halaman.

| Status koneksi | Arti |
|---|---|
| Online | Perangkat tersambung dan data baru terus masuk |
| Menunggu data | Dashboard sudah tersambung ke broker, data pertama belum datang |
| Perangkat offline | Perangkat mengirim tanda offline (mati, reset, atau WiFi putus) |
| Data basi | Belum ada data baru beberapa saat walau perangkat belum menyatakan offline |
| Broker terputus | Browser tidak tersambung ke broker MQTT (cek internet) |

Bila dashboard belum dikonfigurasi, muncul keterangan Mode demo: data yang tampil hanya contoh, bukan dari perangkat.

Banner alarm muncul di bagian atas bila ada kondisi yang perlu perhatian:

- PLN padam: beban sedang dicatu baterai.
- Baterai lemah: SOC rendah atau tegangan di bawah 11,5 V saat mengosongkan.
- Baterai kritis: tegangan di bawah 11,0 V. Segera kembalikan PLN atau kurangi beban, karena sistem tidak memutus beban otomatis.

Bila data tidak terbaru, banner memberi tanda bahwa angka yang tampil adalah data terakhir yang diterima.

## Menu

### Sistem Daya

Halaman utama.

- Diagram satu garis: PLN (adaptor), sensor, relay ATS CH1 dan CH2, bus beban, beban, serta baterai dengan charger. Saklar relay digambar tertutup atau terbuka sesuai sumber yang aktif. Garis punya tiga gaya: aliran (garis putus-putus bergerak sesuai arah arus, termasuk ke baterai saat mengisi), bertegangan (jalur bertegangan tetapi tidak mengalirkan daya), dan mati (abu-abu). Angka kecil di samping peralatan menunjukkan tegangan, arus, daya, SOC, energi, dan perkiraan waktu bertahan. Di layar kecil, diagram bisa digeser ke samping.
- Status sistem: sumber aktif, kondisi PLN, kondisi baterai (mengisi, mengosongkan, lemah, kritis), dan koneksi perangkat, dengan warna hijau, kuning, atau merah.
- Pengukuran: tegangan, arus, dan daya PLN dan baterai, daya beban, SOC, energi tersisa, dan perkiraan waktu bertahan. Arus baterai positif berarti mengisi, negatif berarti mengosongkan. Perkiraan waktu dihitung dari beban saat ini dan hanya perkiraan.
- Kejadian terakhir: beberapa kejadian terbaru.

### Tren

Grafik tegangan, arus, daya, dan SOC dalam rentang 15 menit, 1 jam, 6 jam, 24 jam, atau 7 hari. Rentang pendek memakai data mentah tiap 2 detik; rentang panjang memakai rata-rata per menit atau lebih. Grafik menggabungkan riwayat dari Spreadsheet dan data live. Tombol ekspor untuk rentang yang sedang tampil juga ada di sini.

### Log Kejadian

Tabel kejadian dengan waktu dan tingkat kepentingannya, misalnya PLN padam, ATS pindah ke baterai, PLN pulih, baterai lemah, perangkat menyala ulang.

### Alarm

Alarm yang sedang aktif dan riwayat alarm (kapan muncul dan kapan hilang), diambil dari log kejadian.

### Ekspor CSV

Pilih rentang waktu sendiri (dalam WIB) lalu unduh:

- CSV pembacaan: tegangan, arus, daya, SOC, dan alarm. Resolusi bisa dipilih.
- CSV kejadian: daftar kejadian.

File bisa dibuka di Excel atau Google Sheets. Kolom waktu tersedia dalam UTC dan WIB.

### Diagnostik

Untuk pemeriksaan teknis: alamat broker, jumlah pesan yang diterima, pesan yang dibuang (misalnya dari perangkat lain atau dengan waktu tidak wajar), versi firmware, kekuatan sinyal WiFi, dan sumber riwayat.

## Data di Google Spreadsheet

| Sheet | Isi | Disimpan |
|---|---|---|
| `readings` | Data mentah tiap 2 detik | 3 hari |
| `readings_1m` | Rata-rata per menit | 120 hari, lebih lama dipindah ke file arsip bulanan di Drive |
| `events` | Semua kejadian | Tidak dihapus otomatis |

Jangan mengubah urutan kolom, menyisipkan kolom, atau mengurutkan sheet secara manual, karena kode membaca kolom berdasarkan posisinya. Untuk analisis, salin data ke file lain atau gunakan ekspor CSV.

## Bila ada masalah

| Gejala | Yang dicek |
|---|---|
| Dashboard menampilkan Perangkat offline atau Data basi | Perangkat menyala dan tersambung WiFi 2,4 GHz |
| Data live tampil tetapi riwayat dan CSV tidak bertambah | Bridge sedang berjalan di komputer yang ditentukan |
| Riwayat menampilkan galat | Apps Script masih ter-deploy dan token di server sama dengan `API_TOKENS` |
| Muncul peringatan perangkat lain | `NEXT_PUBLIC_DEVICE_ID` belum diisi di konfigurasi dashboard |
| Angka Dibuang, ts masa depan terus naik | Jam komputer yang membuka dashboard tidak sinkron |
