# Checklist uji di perangkat asli

Hal yang belum bisa dipastikan tanpa board, sensor, dan rangkaian asli. Yang sudah terverifikasi tanpa hardware: logika firmware di `firmware/energy_monitor/src/core` (unit test di komputer), payload firmware terhadap `schema/`, dan alur penuh simulator, broker publik, bridge, Apps Script, Spreadsheet, dashboard.

Rincian cara uji dan kriteria lulus per butir firmware ada di `firmware/NEEDS_DEVICE_TESTING.md`. Langkah uji sistem ada di `docs/test-plan.md` (TP-22 untuk perangkat). Dokumen ini adalah urutan kerja dan ringkasannya.

## Urutan uji yang disarankan

Kerjakan berurutan. Jangan merangkai relay, baterai, dan beban sebelum langkah sebelumnya lulus.

### Tahap A: kompilasi dan board kosong

- [ ] Kompilasi pertama untuk ESP32, mode asli dan `SIMULATE_SENSORS=1`, tanpa error. Catat versi core dan library di tabel Library `firmware/README.md`.
- [ ] Flash mode simulasi, buka serial 115200. ESP32 tersambung WiFi, NTP sinkron sebelum publish pertama.
- [ ] Data muncul di MQTTX (topik `{TOPIC_PREFIX}/#`), di dashboard, dan baris baru masuk ke sheet `readings` lewat bridge.
- [ ] Tombol pin 18 (PLN) memicu `utility_down`, `ats_transfer`, lalu `utility_restored` di dashboard dan sheet `events`.
- [ ] `NEXT_PUBLIC_DEVICE_ID` di Vercel dan `ALLOWED_DEVICE_IDS` di bridge memuat `DEVICE_ID` di `secrets.h`.

### Tahap B: sensor dan LCD tanpa beban daya

- [ ] Alamat I2C terbaca: INA219 utility 0x40, baterai 0x41, LCD 0x27 atau 0x3F.
- [ ] Tegangan SDA dan SCL saat idle tidak 5 V (pull-up backpack LCD). Bila 5 V, lepas pull-up atau pakai level shifter.
- [ ] Tegangan `utility.v` dan `battery.v` dalam 50 mV dari multimeter. Baterai diukur di terminal baterai (bus voltage saja), utility di sisi adaptor.
- [ ] Tanda arus benar: `utility.i` positif saat mencatu beban, `battery.i` positif saat mengisi dan negatif saat mengosongkan.
- [ ] Kalibrasi arus pada beban 12 W dan 24 W: selisih kurang dari 2 % terhadap multimeter. Nilai shunt modul dicek (asumsi 0,1 ohm).
- [ ] Cabut INA219 utility saat sumber utility: dalam sekitar 1,1 detik pindah ke baterai, telemetry tidak menampilkan 0 V, log `[diag] ina_fail` naik.
- [ ] Pemulihan bus I2C bekerja (log `[i2c] ... pemulihan bus`), LCD tergambar ulang.
- [ ] Durasi tulis satu baris LCD (log `[diag] lcd_row_max`) dicatat.

### Tahap C: relay tanpa beban

- [ ] Polaritas modul relay: saat boot dengan adaptor menyala hanya CH1 yang menutup. Bila terbalik, build dengan `-DRELAY_ACTIVE_LOW=0`.
- [ ] Tidak ada pulsa ON pada kedua pin IN saat menyalakan daya, menekan EN, reset, dan brownout (logic analyzer). Kedua relay tidak pernah aktif bersamaan.
- [ ] Relay lepas penuh pada HIGH 3,3 V (modul 5 V aktif LOW). Bila tidak, pakai JD-VCC terpisah atau transistor.

### Tahap D: rangkaian lengkap

- [ ] Cabut adaptor: beban pindah ke baterai, dead time efektif dan total putus beban diukur (osiloskop atau logic analyzer). Beban dan ESP32 tidak reset.
- [ ] Colok-cabut adaptor cepat (kurang dari 300 ms) tidak memicu transfer.
- [ ] PLN pulih: transfer balik setelah sekitar 5 detik tegangan stabil di atas 11,5 V.
- [ ] Adaptor lemah atau PLN kedip selama 1 jam: jumlah `ats_transfer` per jam terbatas (sekitar 35 atau kurang), waktu tunggu pulih naik 5, 10, 20, ... sampai 300 detik, dan kembali 5 detik setelah stabil 10 menit.
- [ ] Inrush saat relay menutup: arus tidak merusak kontak dan pembacaan INA219 tidak jenuh lama (batas sekitar 3,2 A).
- [ ] Titik catu ESP32 tetap hidup saat PLN mati. Lompatan `load_p` saat transfer sesuai konsumsi beban kontrol terukur.

### Tahap E: baterai dan SOC

- [ ] Tabel OCV diukur pada baterai asli (istirahat beberapa jam di beberapa tingkat isi). Bila berbeda, ganti di firmware dan simulator bersamaan, lalu catat di `docs/assumptions.md`.
- [ ] SOC awal saat boot dengan charger aktif dan saat berbeban: seberapa meleset dan berapa lama terkoreksi.
- [ ] Deteksi penuh (V >= 13,2 V dan arus isi < 0,35 A selama 10 menit) sesuai charger yang dipakai.
- [ ] Kapasitas efektif pada beban 24 W (dari penuh sampai 11,0 V) dibandingkan 7 Ah; sesuaikan `kCapacityAh`.
- [ ] Estimasi runtime di dashboard dibandingkan waktu nyata sampai SOC 50 %, pada 12 W dan 24 W.
- [ ] Alarm `battery_low` dan `battery_critical` tidak berkedip saat tegangan di dekat ambang.
- [ ] Uji kosongkan selalu diawasi. Tidak ada pemutusan beban otomatis (LVD); catat tegangan terendah yang tercapai.

### Tahap F: jaringan

- [ ] Matikan access point 1 sampai 3 menit: data tertunda terkirim dengan `ts` asli setelah pulih, event tidak hilang (buffer 60 telemetry, 20 event).
- [ ] Cabut daya ESP32: status `offline` (LWT) muncul sekitar 15 sampai 25 detik kemudian, dashboard menandai perangkat offline.
- [ ] ATS tetap bereaksi normal saat broker tidak bisa dihubungi.
- [ ] Heap bebas stabil setelah beberapa jam.
- [ ] Opsional: MQTT TLS 8883 di ESP32 (saat ini TCP 1883). Butuh sertifikat root CA broker di firmware.

## Hasil uji

Catat hasil setiap butir (tanggal, nilai terukur, lulus atau tidak). Nilai yang berbeda dari asumsi diperbarui di `docs/assumptions.md` dan di konstanta `firmware/energy_monitor/src/core/config.h` atau `src/hw/board.h`.
