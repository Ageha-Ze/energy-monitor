# Panduan pengguna dashboard

Dashboard menampilkan kondisi sistem backup power secara langsung, menyimpan riwayat di Google Spreadsheet, dan bisa mengekspor data ke CSV. Dashboard hanya untuk melihat: tidak ada tombol yang mengendalikan perangkat. Semua waktu ditampilkan dalam WIB.

## Bagian halaman

### Header

Nama perangkat, status koneksi, jam, dan tombol tema terang atau gelap.

| Status | Arti |
|---|---|
| Online | Perangkat tersambung dan data baru terus masuk |
| Menunggu data | Dashboard sudah tersambung ke broker, data pertama belum datang |
| Perangkat offline | Perangkat mengirim tanda offline (mati, reset, atau WiFi putus) |
| Data basi | Belum ada data baru beberapa saat walau perangkat belum menyatakan offline |
| Broker terputus | Browser tidak tersambung ke broker MQTT (cek internet) |

Bila dashboard belum dikonfigurasi, muncul keterangan Mode demo: data yang tampil hanya contoh, bukan dari perangkat.

### Banner alarm

Muncul di bagian atas bila ada kondisi yang perlu perhatian:

- PLN padam: beban sedang dicatu baterai.
- Baterai lemah: SOC rendah atau tegangan di bawah 11,5 V saat mengosongkan.
- Baterai kritis: tegangan di bawah 11,0 V. Segera kembalikan PLN atau kurangi beban, karena sistem tidak memutus beban otomatis.
Bila data tidak terbaru, banner memberi tanda bahwa angka yang tampil adalah data terakhir yang diterima.

### Kartu ringkasan

Sumber yang aktif (PLN atau baterai), daya beban, SOC baterai, energi yang masih bisa dipakai, dan perkiraan waktu bertahan bila mencatu dari baterai. Perkiraan waktu dihitung dari beban saat ini dan hanya perkiraan.

### Diagram aliran daya

Gambar jalur PLN, baterai, relay, dan beban. Jalur yang sedang mengalirkan daya menyala dengan garis bergerak sesuai arah arus. Saat PLN aktif dan baterai mengisi, garis bergerak ke arah baterai. Saat PLN padam, jalur baterai ke beban yang menyala. Jalur yang tidak aktif berwarna abu-abu.

### Panel sumber

Tegangan, arus, dan daya untuk PLN (adaptor) dan baterai. Arus baterai positif berarti mengisi, negatif berarti mengosongkan.

### Grafik tren

Tegangan, arus, dan daya dalam rentang waktu yang dipilih: 15 menit, 1 jam, 6 jam, 24 jam, atau 7 hari. Rentang pendek memakai data mentah tiap 2 detik; rentang panjang memakai rata-rata per menit atau lebih. Grafik menggabungkan riwayat dari Spreadsheet dan data live.

### Ekspor CSV

Di panel grafik ada dua tombol:

- CSV pembacaan: tegangan, arus, daya, SOC, dan alarm untuk rentang waktu yang sedang dipilih.
- CSV kejadian: daftar kejadian (PLN padam, pindah sumber, baterai lemah, dan lain-lain).

File bisa dibuka di Excel atau Google Sheets. Kolom waktu tersedia dalam UTC dan WIB.

### Log kejadian

Daftar kejadian terbaru dengan waktu dan tingkat kepentingannya, misalnya PLN padam, ATS pindah ke baterai, PLN pulih, baterai lemah, perangkat menyala ulang.

### Diagnostik koneksi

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
