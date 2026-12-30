# Dashboard web

Dashboard monitoring panel simulasi datacenter (Next.js App Router, TypeScript, Tailwind, Recharts, mqtt.js). Hanya baca: tidak ada perintah kontrol ke panel.

## Menjalankan

```
npm install          # paket kontrak ../schema dipasang lewat install-links; hapus node_modules/energy-monitor-contract bila versinya lama
cp .env.example .env.local   # lalu isi
npm run dev
npm test && npm run lint && npm run typecheck
```

Bila `NEXT_PUBLIC_MQTT_WS_URL` dan `NEXT_PUBLIC_TOPIC` kosong (atau URL diisi `demo`, atau `NEXT_PUBLIC_DEMO=1`), live memakai generator demo. Bila hanya satu yang diisi, yang lain memakai default kontrak. Bila `APPS_SCRIPT_URL` atau `APPS_SCRIPT_TOKEN` kosong, riwayat dan CSV memakai data demo.

## Halaman

| Rute | Menu | Isi |
|---|---|---|
| `/` | Panel | panel 4 ruang dari kiri (suhu, kelembaban, kipas efektif, indikator panas; relay K1 sampai K3 dan MCB di ruang 4), kartu PZEM dengan sparkline 5 menit |
| `/tren` | Tren | grafik riwayat |
| `/kejadian` | Kejadian | log kejadian dengan saringan |
| `/alarm` | Alarm | alarm aktif dan riwayat alarm 24 jam terakhir (catatan tersimpan dari `/api/events` ditambah kejadian live). Catatan itu juga meneruskan alarm rack yang belum normal saat halaman baru dibuka |
| `/diagnostik` | Diagnostik | status broker, jumlah pesan, duplikat, invalid, interval, payload mentah terakhir, status beku |
| `/ekspor` | Ekspor | CSV |

Kipas ditampilkan menyala hanya bila relay `kN = 1` dan MCB terhubung (`fanN` dari kontrak). Bila MCB trip, kipas tampil mati dengan keterangan "Diperintah menyala, MCB trip". Indikator panas (alarm rack panas) memakai histeresis kontrak `HOT_ON_C`/`HOT_OFF_C` dan mengikuti kipas: aktif saat kipas menyala atau suhu 36 °C, padam saat kipas mati dan suhu di bawah 35 °C.

### Pipeline live

`hooks/useLiveFeed.ts` subscribe satu topik (tanpa wildcard, tidak pernah publish). Tiap pesan masuk ke `liveReducer` (`lib/live.ts`): `normalizeGatewayRaw` dari `energy-monitor-contract/core` (tanpa ajv), pesan invalid dibuang dan dihitung dengan alasannya, dedup per `ts_wib`, urut menurut ts, timestamp lebih dari 60 detik ke depan ditolak. Buffer memori 30 menit untuk sparkline, event live dari `deriveEvents` dengan state histeresis di memori. Offline bila tidak ada pesan baru lebih dari `STALE_AFTER_S` (30 detik). Data beku (`isFrozen`, nilai sama 2 menit atau lebih) ditandai di panel dan banner.

### Mode layar penuh (kiosk)

Tombol "Layar penuh" di header halaman Panel, atau buka langsung `/#kiosk` (misalnya di TV). Sidebar dan header disembunyikan, jam WIB dan status koneksi tampil kecil di pojok kanan bawah, banner alarm tetap tampil.

Koneksi MQTT dibuka sekali di `components/LiveProvider.tsx` (root layout) sehingga tetap tersambung saat pindah halaman.

## Variabel lingkungan

| Nama | Sisi | Keterangan |
|---|---|---|
| `NEXT_PUBLIC_MQTT_WS_URL` | browser | default `wss://broker.emqx.io:8084/mqtt`; `demo` untuk mode demo |
| `NEXT_PUBLIC_TOPIC` | browser | default `datacenter/panel/smart_edge_module/telemetry` |
| `NEXT_PUBLIC_DEMO` | browser | `1` untuk memaksa mode demo |
| `NEXT_PUBLIC_SITE_URL` | browser | URL publik untuk pratinjau tautan; gambar dari `app/opengraph-image.png` |
| `APPS_SCRIPT_URL`, `APPS_SCRIPT_TOKEN` | server | hanya dipakai route handler, tidak pernah ke browser |

## Broker publik dan pesan iseng

Broker `broker.emqx.io` tidak punya autentikasi dan topiknya mudah ditebak, jadi siapa pun bisa publish. Dashboard hanya membaca, memvalidasi setiap payload terhadap kontrak, dan membuang yang invalid atau timestamp lebih dari 60 detik ke depan (dihitung di Diagnostik). Batas ini memakai jam browser; bila jam komputer penonton melenceng lebih dari 60 detik, data asli bisa ikut terbuang.

## Riwayat dan galat

Route handler `/api/latest`, `/api/range`, `/api/events`, `/api/export` memanggil Apps Script dengan cache singkat. Galat yang `retryable` (dan galat jaringan) dicoba ulang otomatis dengan backoff 5, 10, 20, 40, lalu 60 detik; teks "Dicoba lagi otomatis dalam N detik" hanya muncul bila percobaan berikutnya memang dijadwalkan. Galat lain hanya ditampilkan.
