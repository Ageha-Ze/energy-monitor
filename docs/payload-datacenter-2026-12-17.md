# Payload gateway panel datacenter (dari Mas Danu, 2026-12-17)

Sumber: screenshot debug Node-RED (`msg.payload`) yang dikirim Mas Danu lewat WhatsApp.

Topik: `datacenter/panel/smart_edge_module/telemetry`

```json
{
  "timestamp": "2026-12-17 14:39:53",
  "pzem": {
    "v": 218.4,
    "i": 0.051,
    "p": 3.6,
    "e_wh": 29,
    "e_kwh": 0.029,
    "f": 50,
    "pf": 0.32,
    "alarm": 0
  },
  "md02": {
    "1": { "temperature": null, "humidity": null },
    "2": { "temperature": null, "humidity": null },
    "3": { "temperature": 34.7, "humidity": 63.1 }
  },
  "control": { "k1": 0, "k2": 0, "k3": 0 },
  "mcbClosedStatus": true
}
```

Nilai md02 nomor 1 dan 2 tidak terlihat di screenshot (tertutup); bentuknya diasumsikan sama dengan nomor 3.

## Catatan

- `timestamp` ditambahkan Node-RED di VPS Mas Danu, format teks `YYYY-MM-DD HH:mm:ss` tanpa zona waktu (diduga WIB, belum dikonfirmasi).
- `e_wh` dan `e_kwh` adalah energi yang sama dalam dua satuan.
- `control` hanya k1 sampai k3, sedangkan gambar panel punya K1 sampai K4.
- Data power meter tambahan akan menyusul (alat belum ada).

## Jawaban Mas Danu

- Broker live: `broker.emqx.io`, WSS port 8084, path `/mqtt`, tanpa username dan password (broker publik). Subscribe ke topik di atas.
- Interval kirim: 5 detik.
- `timestamp` dalam WIB, format `YYYY-MM-DD HH:mm:ss`.
- k1 sampai k3 terhubung ke 3 kipas. Dashboard untuk saat ini cukup memantau (tanpa kendali relay).
- Node-RED di VPS Mas Danu baru meneruskan data live ke MQTT; belum ada penyimpanan riwayat.

- Panel dibagi 4 ruang, nomor 1 sampai 4 dari kiri. md02 nomor 1, 2, 3 ada di ruang 1, 2, 3 (masing-masing dengan satu kipas k1, k2, k3 di bawahnya). Ruang 4 berisi relay dan MCB.

## Pengamatan langsung (2026-12-20, 11:49 sampai 11:50 WIB, subscribe WSS 8084)

- Koneksi dan topik benar, pesan tidak retained.
- Interval tidak teratur: jeda 2 sampai 8 detik, sekali jeda sekitar 25 detik, dan beberapa pesan terkirim dua kali dengan `timestamp` sama (selisih sekitar 100 ms). Dashboard perlu dedup per `timestamp`.
- Semua nilai sensor identik dengan screenshot MQTTX pukul 09:52 (v 219.1, i 0.042, p 2.2, e_wh 55, suhu 31 di ketiga ruang). Hanya `timestamp` yang berubah. Dugaan: data dari gateway tidak diperbarui dan Node-RED mengulang nilai terakhir dengan waktu baru. Perlu dikonfirmasi ke Mas Danu.
- `mcbClosedStatus` sekarang angka `0`, sebelumnya boolean `true`. Tipenya tidak konsisten; dashboard harus menerima keduanya.

## Tanggapan Mas Danu (2026-12-20)

- Nilai beku: gateway sempat macet (diduga terlalu banyak variabel yang dibaca); setelah dimatikan dan dinyalakan lagi data kembali terbarui. Akan dibahas dengan Mas Girham. Dashboard tetap perlu mendeteksi data beku.
- Tidak ada flow ganda menurut Mas Danu.
- `mcbClosedStatus` kini angka: `1` = terhubung, `0` = trip.

## Pengamatan kedua (2026-12-20, 15:53 sampai 15:54 WIB)

- Nilai sudah berubah: suhu ruang 1/2/3 = 39.4/37.4/38.2, e_wh 74, k1 sampai k3 = 1 (kipas menyala).
- Pesan masih datang beruntun (3 pesan dalam 0,5 detik, 2 di antaranya timestamp sama), lalu jeda sekitar 25 detik.
- `mcbClosedStatus` = 0 (trip) padahal tegangan 219.9 V dan k1 sampai k3 = 1.
- Mas Danu: MCB hanya memutus jalur kipas. Jadi tegangan PZEM tetap ada saat MCB trip, dan `control.kN` adalah perintah relay, bukan bukti kipas berputar. Kipas benar-benar menyala hanya bila `kN = 1` dan `mcbClosedStatus = 1`. Dashboard menampilkan status kipas efektif dan alarm bila ada kipas diperintah menyala tetapi MCB trip. Dikonfirmasi Mas Danu: MCB saat itu memang trip, data benar. Relay kipas digerakkan otomatis oleh threshold (diduga suhu), jadi tetap 1 walau MCB trip. Keputusan: di web, bila `mcbClosedStatus = 0` status kipas ditampilkan mati meskipun `kN = 1` di MQTT. Threshold (Mas Danu, 2026-12-20): relay kipas aktif saat suhu mencapai 36 °C, mati di 35 °C (histeresis 1 °C).

## Riwayat data (keputusan 2026-12-20)

Mas Danu setuju menambah node HTTP request di Node-RED yang mem-POST payload yang sama ke Apps Script kita (pilihan A). URL dan token dikirim setelah Apps Script disesuaikan ke format baru. Token akan ada di Node-RED VPS Mas Danu, bukan di browser.

## Belum diketahui
- Topik tidak acak dan broker publik tanpa autentikasi: siapa pun bisa membaca dan mengirim data palsu ke topik ini. Dashboard harus memvalidasi payload dan hanya baca.

## Payload baru (2026-12-25)

Contoh nyata dari `broker.emqx.io`, topik yang sama:

```json
{"timestamp":"2026-12-25 19:44:10","pzem":{"v":226.3,"i":0.051,"f":50},"pm":{"v":226.1,"i":0,"f":0},"md02":{"1":{"temperature":31.8,"humidity":67},"2":{"temperature":31.9,"humidity":66},"3":{"temperature":31.9,"humidity":68.1}},"control":{"k1":0,"k2":0,"k3":0},"mcbClosedStatus":1}
```

- `pzem` hanya berisi `v`, `i`, `f`. `p`, `e_wh`, `e_kwh`, `pf`, `alarm` tidak dikirim lagi (keterbatasan alat). Kontrak 2.1.0 menjadikannya opsional (tidak ada = `null`), payload lama tetap valid.
- Objek baru `pm` = power meter PLN (`v`, `i`, `f`). `pm.f` saat ini selalu 0.

Pembaruan 2026-12-25 20:12 WIB: gateway juga menghapus `pm.f`. `pm` kini hanya berisi `v` dan `i`; `pm_f` tersimpan kosong.

Konfirmasi Mas Danu 2026-12-25: power meter hanya `v` dan `i`, `f` tidak bisa ditarik dari alat. UI tidak menampilkan frekuensi PLN; kolom `pm_f` di Sheet tetap ada tetapi kosong.

## Catatan 2026-12-25: alarm 40/35 dan jawaban Mas Danu

- Alarm "rack panas" muncul di 40 °C (kipas sudah jalan tetapi rack masih panas) dan hilang di bawah 35 °C, sama untuk ketiga rack. Tidak ada alarm suhu rendah. Relay kipas tetap 36 ON / 35 OFF. Paket kontrak 2.2.0.
- Arus power meter (`pm.i`) lebih kecil daripada arus PZEM: wajar untuk alat tersebut.
- Saat PLN padam, gateway ikut kehilangan daya, sehingga tidak ada data masuk dan dashboard menampilkan "Gateway offline".

## Catatan 2026-12-26: alarm rack mengikuti kipas (menggantikan 40/35)

- Keputusan Mas Girham: 40 °C terlalu tinggi. Alarm muncul saat kipas rack efektif menyala (`kN = 1` dan `mcb = 1`) atau suhu >= 36 °C, dan hilang saat kipas mati dan suhu < 35 °C. Paket kontrak 2.3.0.

## Catatan 2026-12-26: gateway di-backup UPS

- Koreksi Mas Girham: saat PLN padam, UPS mengambil alih dan gateway tetap mengirim data. Ini menggantikan catatan 2026-12-25 bahwa gateway ikut mati. Alarm "PLN padam" (`pm.v` < 50 V) berlaku; belum diuji dengan pemadaman nyata.
