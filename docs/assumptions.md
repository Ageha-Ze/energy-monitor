# Asumsi proyek

Dokumen ini mencatat asumsi yang diambil karena hardware belum tersedia. Setiap asumsi yang memengaruhi angka di dashboard harus diverifikasi di perangkat (lihat `docs/needs-device-testing.md`). Status: disetujui pengguna di Fase 0 (2026-11-15).

## Topologi rangkaian

- "Utility" = listrik PLN. Adaptor 12 V 3 A dan charger float sama-sama mendapat daya dari PLN, sehingga saat PLN mati keduanya mati bersamaan.
- Charger float punya input AC sendiri dan terhubung langsung ke terminal baterai (tidak mengambil daya dari adaptor 12 V).
- Bus beban DC diberi daya oleh salah satu sumber lewat relay 2 kanal:
  - Relay CH1: adaptor ke bus beban (aktif saat sumber = utility).
  - Relay CH2: baterai ke bus beban (aktif saat sumber = battery).
  - Firmware menjamin interlock: kedua relay tidak pernah ON bersamaan, dengan jeda mati (dead time) singkat saat pindah. Beban akan mengalami putus sesaat selama transfer (bukan UPS online).

## Posisi INA219

- INA219 utility (0x40), high side, di antara output adaptor dan kontak relay CH1. Posisinya SEBELUM relay sehingga tegangan adaptor tetap terbaca walau relay CH1 terbuka; ini yang dipakai untuk mendeteksi utility pulih.
- INA219 baterai (0x41), high side, di antara terminal positif baterai dan titik sambung (charger + relay CH2). VIN+ di sisi titik sambung, VIN- di sisi baterai, sehingga arus masuk baterai (mengisi) terbaca positif dan arus keluar (mengosongkan) negatif, sesuai kontrak.
- Tegangan yang dilaporkan adalah bus voltage + shunt voltage (tegangan di sisi sumber).

## Perhitungan daya beban

- Sumber utility aktif: `load_p = utility.p` (arus charger tidak melewati INA219 utility karena charger terpisah).
- Sumber baterai aktif: `load_p = max(0, -battery.p)` (charger mati karena PLN mati).
- `load_level`: diturunkan dari daya terukur, bukan dari pin: `load_p < 18 W` dianggap tingkat 1 (beban 12 W), `>= 18 W` tingkat 2 (beban 24 W). Ambang sebagai konstanta.

## Ambang ATS

Semua sebagai konstanta yang mudah diubah di firmware.

| Parameter | Nilai awal | Keterangan |
|---|---|---|
| Utility dianggap mati | V adaptor < 10,5 V selama 300 ms | debounce cepat agar beban cepat pindah |
| Utility dianggap pulih | V adaptor > 11,5 V stabil 5 detik | histeresis 1 V dan waktu tunggu lebih lama |
| Dead time antar relay | 50 ms | break before make |
| Periode sampling INA219 | 100 ms | deteksi; telemetry dirata-rata dan dikirim tiap 2 detik |

## Baterai dan SOC

- VRLA 12 V 7 Ah nominal (rating 20 jam). Energi nominal 84 Wh.
- Kedalaman pakai (DoD) yang diizinkan: 50 % untuk umur VRLA. Konstanta.
- Tegangan cut-off di bawah beban: 11,0 V (proteksi, beban tetap di baterai tetapi alarm kritis). Konstanta.
- Alarm `battery_low`: SOC <= 60 % (artinya sisa energi pakai <= 20 % dari jatah DoD) ATAU V baterai < 11,5 V saat mengosongkan. Konstanta.
- SOC dihitung coulomb counting dari arus baterai bertanda, dikoreksi tegangan:
  - Saat utility aktif, V baterai >= 13,2 V dan arus isi < 0,05C (0,35 A) selama 10 menit: baterai dianggap penuh, SOC = 100 %.
  - Saat |i| < 0,1 A stabil 10 menit tanpa charger: SOC ditarik bertahap ke tabel tegangan istirahat (OCV) VRLA.
  - Saat boot: SOC awal dari tabel OCV (kurang akurat bila baterai baru diisi atau dibebani; dicatat di needs-device-testing).
- Histeresis pemulihan alarm (ditambahkan Fase 2, dipakai simulator): `battery_low` hilang bila SOC > 61 % dan tidak sedang mengosongkan dengan V < 11,6 V. `battery_critical` (V < 11,0 V) hilang bila V > 11,1 V. Firmware harus memakai nilai yang sama.
- Efek Peukert diabaikan. Pada beban 24 W (sekitar 2 A, 0,29C) kapasitas nyata VRLA 7 Ah lebih kecil dari nominal, jadi estimasi cenderung optimis. Konstanta kapasitas efektif bisa diturunkan setelah uji.
- `energy_wh_remaining` = energi yang masih boleh dipakai sampai batas DoD: `max(0, (SOC - (100 - DoD)) / 100) * 7 Ah * 12 V`.
- `runtime_min_est` = `energy_wh_remaining / load_p * 60`. Dihitung juga saat utility aktif (estimasi bila PLN mati sekarang). Bila `load_p < 0,5 W`, nilainya null.

## Batas INA219

- Shunt bawaan 0,1 ohm, PGA plus minus 320 mV: arus maksimum 3,2 A, bus maksimum 26 V. Kalibrasi 32 V / 3,2 A dengan LSB arus sekitar 0,1 mA.
- Arus utility maksimum sekitar 24 W / 11 V = 2,2 A, masih di bawah 3,2 A tetapi lonjakan inrush beban atau kapasitor bisa mendekati batas. Dicatat sebagai risiko.
- Arus charging diasumsikan <= 1 A (spesifikasi charger belum diketahui).

## Waktu, identitas, dan jaringan

- `ts` dari NTP (epoch detik). Telemetry tidak dikirim sebelum NTP tersinkron; data yang tertunda di buffer tetap membawa `ts` asli.
- `seq` reset ke 0 saat reboot. Agar dedup `device_id + seq` di bridge tidak salah membuang data setelah reboot, kontrak diusulkan menambah `boot_id` (acak per boot) sebagai bagian kunci dedup. Diputuskan oleh contract-architect.
- Buffer saat WiFi putus: ring buffer di RAM, sekitar 60 telemetry (2 menit) dan 20 event; event diprioritaskan. Data lebih lama dibuang (yang tertua dulu).
- Broker default `broker.hivemq.com`, TCP 1883 untuk ESP32 dan bridge, WebSocket TLS 8884 path `/mqtt` untuk browser (diverifikasi ke dokumentasi HiveMQ oleh agent terkait).
- `TOPIC_PREFIX` acak panjang. Karena browser subscribe langsung, prefix ini terlihat oleh siapa pun yang membuka dashboard. Ini diterima karena data tidak sensitif dan tidak ada perintah kontrol.

## Penyimpanan di Spreadsheet

- Telemetry 2 detik = 43.200 baris per hari. Dengan sekitar 20 kolom itu 864 ribu sel per hari, batas 10 juta sel habis dalam sekitar 11 hari.
- Rencana: sheet `readings` menyimpan data mentah 3 hari (dibersihkan trigger harian), sheet agregat per menit menyimpan riwayat jangka panjang, dan arsip bulanan ke spreadsheet terpisah bila perlu. Detail final oleh apps-script-dev, dijelaskan di docs.

## Lingkungan pengembangan

- Node.js 22 tersedia. Mosquitto dan Docker tidak terpasang, jadi uji offline memakai broker MQTT embedded berbasis Node (aedes) yang dijalankan dari `bridge/` atau `simulator/`.
