# Dashboard web

Next.js (App Router, TypeScript, Tailwind, Recharts). Hanya baca: tidak ada perintah kontrol ke perangkat.

## Menjalankan

```
npm install
cp .env.example .env.local   # lalu isi
npm run dev
npm test && npm run lint && npm run typecheck
```

Bila `NEXT_PUBLIC_TOPIC_PREFIX` kosong, live memakai generator demo. Bila `APPS_SCRIPT_URL` atau `APPS_SCRIPT_TOKEN` kosong, riwayat dan CSV memakai data demo.

## Halaman

Menu sidebar (bisa diciutkan, menjadi laci di layar kecil):

| Rute | Menu | Isi |
|---|---|---|
| `/` | Sistem Daya | diagram satu garis, status sistem, pengukuran dengan garis tren 5 menit dari buffer live, kejadian terakhir |
| `/tren` | Tren | grafik dengan pilihan rentang dan tombol CSV |
| `/kejadian` | Log Kejadian | tabel kejadian dengan saringan |
| `/alarm` | Alarm | alarm aktif dan riwayat alarm dari log kejadian |
| `/ekspor` | Ekspor CSV | rentang preset atau atur sendiri (WIB) dan resolusi |
| `/diagnostik` | Diagnostik | statistik koneksi dan status sistem |

Di layar di bawah 640 px diagram satu garis tampil versi potret (`components/PortraitDiagram.tsx`): rantai PLN di atas, bus beban di tengah, rantai baterai di bawah, memakai state yang sama dari `lib/diagram.ts`.

### Mode layar penuh (kiosk)

Tombol "Layar penuh" di header halaman Sistem Daya, atau buka langsung `/#kiosk` (misalnya di TV). Sidebar dan header disembunyikan; diagram dan tabel Status sistem mengisi layar, jam WIB dan status koneksi tampil kecil di pojok kanan bawah, banner alarm tetap tampil. Fullscreen API dipakai bila browser mengizinkan; bila ditolak, mode tetap berjalan sebagai tata letak biasa. Keluar lewat tombol yang sama, Esc, tombol back, atau saat browser keluar dari fullscreen.

Koneksi MQTT dibuka sekali di `components/LiveProvider.tsx` (root layout) sehingga tetap tersambung saat pindah halaman.

## Variabel lingkungan

| Nama | Sisi | Keterangan |
|---|---|---|
| `NEXT_PUBLIC_MQTT_WS_URL` | browser | default `wss://broker.hivemq.com:8884/mqtt` |
| `NEXT_PUBLIC_TOPIC_PREFIX` | browser | sama dengan firmware, simulator, dan bridge |
| `NEXT_PUBLIC_DEVICE_ID` | browser | **wajib di produksi**, lihat di bawah |
| `NEXT_PUBLIC_DEMO` | browser | `1` untuk memaksa mode demo |
| `NEXT_PUBLIC_SITE_URL` | browser | URL publik untuk pratinjau tautan (Open Graph, Twitter card); default `https://energy-monitor-delta.vercel.app`. Gambar pratinjau dari `app/opengraph-image.png` |
| `APPS_SCRIPT_URL`, `APPS_SCRIPT_TOKEN` | server | hanya dipakai route handler, tidak pernah ke browser |

## Broker publik dan pesan iseng

Broker `broker.hivemq.com` tidak punya autentikasi dan prefix topik ikut ke bundle browser, jadi siapa pun bisa publish ke topik yang sama. Mitigasi di dashboard:

- `NEXT_PUBLIC_DEVICE_ID` wajib diisi di produksi. Pesan dari `device_id` lain diabaikan. Bila kosong, dashboard mengikuti perangkat pertama yang terlihat dan menampilkan peringatan bila ada `device_id` lain.
- Telemetry, event, dan status dengan `ts` lebih dari 60 detik di depan jam browser dibuang (tidak mengubah kartu maupun buffer grafik) dan dihitung di panel Diagnostik pada baris "Dibuang, ts masa depan". Data terlambat tetap diterima. Status offline (LWT) tidak punya `ts` sehingga tidak terkena filter ini.
- Semua payload divalidasi terhadap schema kontrak sebelum dipakai.

Batas ini mengandalkan jam browser. Bila jam komputer penonton lebih lambat dari 60 detik, data asli bisa ikut terbuang; periksa sinkronisasi jam bila angka di Diagnostik terus naik.

## Riwayat dan galat

Route handler `/api/latest`, `/api/range`, `/api/events`, `/api/export` memanggil Apps Script dengan cache singkat. Galat yang `retryable` (dan galat jaringan) dicoba ulang otomatis dengan backoff 5, 10, 20, 40, lalu 60 detik; teks "Dicoba lagi otomatis dalam N detik" hanya muncul bila percobaan berikutnya memang dijadwalkan. Galat lain hanya ditampilkan.
