# Firmware: hal yang perlu diuji di perangkat asli

Semua yang ada di sini belum bisa dipastikan tanpa board, sensor, dan rangkaian asli. Yang sudah terverifikasi tanpa hardware hanya: logika murni di `energy_monitor/src/core` (unit test) dan payload JSON terhadap `schema/`, serta kompilasi untuk target ESP32. Lihat juga `docs/needs-device-testing.md` (milik orkestrator).

Format: apa yang diuji, cara, kriteria lulus. Nilai konstanta ada di `energy_monitor/src/core/config.h` dan `energy_monitor/src/hw/board.h`.

## Relay dan ATS

- **Polaritas modul relay.** Firmware menganggap aktif LOW (`RELAY_ACTIVE_LOW=1`). Cara: flash, ukur dengan multimeter atau dengar klik relay saat boot dengan adaptor menyala. Lulus: hanya CH1 yang menutup. Bila terbalik, build dengan `-DRELAY_ACTIVE_LOW=0`.
- **Keadaan relay saat ESP32 boot atau reset.** Sebelum `setup()` berjalan pin GPIO 26/27 mengambang (input). Cara: amati relay saat menekan tombol EN dan saat menyalakan daya. Lulus: tidak ada relay yang menutup sesaat secara bersamaan. Catat berapa lama beban padam saat reset.
- **Level 3,3 V ke modul relay 5 V.** Modul aktif LOW dengan VCC 5 V bisa tidak benar-benar mati saat pin HIGH 3,3 V (LED optocoupler masih menyala redup). Cara: ukur tegangan di pin IN dan cek relay benar-benar lepas. Lulus: relay lepas penuh. Bila tidak, pakai jumper JD-VCC terpisah atau transistor/level shifter.
- **Waktu transfer nyata.** Dead time firmware minimal 50 ms, ditambah waktu mekanis relay (lepas dan tarik, biasanya beberapa ms sampai belasan ms, belum diketahui untuk modul ini) dan jitter loop (render LCD bisa menahan loop beberapa puluh ms). Cara: osiloskop atau logic analyzer di bus beban dan kedua pin IN, cabut adaptor. Lulus: kedua kontak tidak pernah menutup bersamaan; catat total putus beban.
- **Debounce 300 ms dan histeresis 10,5 / 11,5 V.** Cara: cabut dan pasang adaptor berulang, juga colok-cabut cepat (< 300 ms). Lulus: colok-cabut cepat tidak memicu transfer; event `utility_down` lalu `ats_transfer`, dan saat pulih `utility_restored` lalu `ats_transfer` setelah sekitar 5 detik.
- **Peluruhan tegangan adaptor saat PLN mati.** Kapasitor output adaptor membuat tegangan turun bertahap; deteksi baru dimulai saat V < 10,5 V. Cara: rekam `utility.v` per 100 ms (log serial) saat mencabut steker adaptor. Catat waktu dari cabut sampai transfer selesai.
- **Beban saat transfer.** Beban DC padam selama transfer (bukan UPS online). Cek apakah beban (dan ESP32 bila dayanya dari bus beban, yang tidak disarankan) tahan putus sesaat.
- **Inrush saat relay menutup.** Lonjakan arus kapasitor beban bisa melebihi 3,2 A dan membuat pembacaan INA219 jenuh sesaat, atau merusak kontak relay. Cara: osiloskop di shunt.

## INA219

- **Alamat I2C.** Utility 0x40 (A0, A1 ke GND), baterai 0x41 (A0 ke VS). Cara: log boot `[ina219] ... OK`.
- **Arah arus (tanda).** Cara: utility aktif dengan beban, `utility.i` harus positif. Charger mengisi, `battery.i` harus positif; saat sumber baterai, negatif. Bila terbalik, tukar VIN+/VIN- atau ubah `kUtilityCurrentSign` / `kBatteryCurrentSign`.
- **Kalibrasi 32 V / +-3,2 A.** Firmware memakai `setCalibration_32V_2A()` dari Adafruit_INA219 (PGA /8, LSB arus 0,1 mA, register arus mencakup sekitar +-3,2 A dengan shunt 0,1 ohm). Cara: bandingkan dengan multimeter pada beban 12 W dan 24 W, isi `k*CurrentGain` dan `k*CurrentOffsetA` di `board.h`. Lulus: selisih arus < 2 %, tegangan < 50 mV.
- **Nilai shunt sebenarnya.** Shunt modul diasumsikan 0,1 ohm (R100). Cek tulisan di resistor modul.
- **Offset nol dan noise ADC.** Tanpa beban, catat `utility.i` dan `battery.i` beberapa menit. Schema menoleransi `utility.i` sampai -0,1 A; offset di luar itu dipotong ke batas schema.
- **Akurasi tegangan bus + shunt** sebagai "tegangan sisi sumber" dibanding multimeter di terminal adaptor dan baterai.
- **Arus utility total.** Bila nanti charger ternyata mengambil daya dari adaptor (bukan AC sendiri), arus utility bisa mendekati batas 3,2 A. Topologi ini diasumsikan tidak terjadi.

## Baterai dan SOC

- **Tabel OCV VRLA** di `battery.cpp` adalah tabel generik (11,51 V = 0 %, 12,80 V = 100 %). Cara: istirahatkan baterai beberapa jam pada beberapa tingkat isi, ukur tegangan. Ganti tabel bila perlu.
- **SOC awal saat boot** diambil dari tabel OCV. Saat boot dengan charger aktif (tegangan float sekitar 13,6 V) SOC akan terbaca 100 % walau belum penuh; saat boot di bawah beban akan terbaca terlalu rendah. Ukur seberapa jauh meleset dan berapa lama koreksi (deteksi penuh atau koreksi istirahat) membetulkannya.
- **Deteksi penuh** (V >= 13,2 V dan arus isi < 0,35 A selama 10 menit). Tegangan float dan arus akhir charger belum diketahui. Cara: log saat charger berjalan sampai penuh.
- **Kapasitas efektif.** Efek Peukert diabaikan; pada 24 W (sekitar 2 A) kapasitas nyata lebih kecil dari 7 Ah. Cara: uji kosongkan dari penuh dengan beban 24 W sampai 11,0 V, bandingkan Ah terukur dengan 7 Ah, sesuaikan `kCapacityAh`.
- **Efisiensi pengisian** tidak dimodelkan (coulomb masuk dihitung 100 %). SOC saat mengisi cenderung naik lebih cepat dari kenyataan; deteksi penuh mengoreksi di akhir.
- **Estimasi runtime** dibandingkan waktu nyata sampai SOC 50 % pada beban 12 W dan 24 W.
- **Tegangan sag saat beban 24 W** di dekat ambang 11,5 V dan 11,0 V: cek alarm tidak berkedip (histeresis pemulihan 11,6 V / 11,1 V / SOC 61 % dan rata-rata 2 detik mungkin perlu disetel).

## Jaringan

- **WiFi dan reconnect.** Matikan access point 1 sampai 3 menit lalu nyalakan. Lulus: telemetry yang tertunda terkirim dengan `ts` asli, celah `seq` hanya bila lebih dari 60 telemetry (2 menit) tertahan; event tidak hilang (buffer 20).
- **LWT.** Cabut daya ESP32. Lulus: status `offline` retained muncul di broker sekitar 15 sampai 25 detik kemudian (keepalive 15 s).
- **NTP.** Waktu sinkron pertama setelah boot dan bahwa tidak ada publish sebelum sinkron.
- **QoS event.** PubSubClient hanya bisa publish QoS 0 (lihat README, Celah kontrak). Uji apakah ada event hilang saat koneksi tidak stabil.
- **Blocking connect.** Koneksi MQTT dan WiFi berjalan di task terpisah (core 0). Cek bahwa ATS tetap bereaksi dalam waktu yang sama saat broker tidak bisa dihubungi.
- **Memori.** Pantau heap bebas setelah beberapa jam (log serial bisa ditambah `ESP.getFreeHeap()` bila perlu).

## Lain-lain

- **LCD.** Alamat 0x27 atau 0x3F, kontras (potensiometer di backpack), tata letak 20 kolom. Backpack PCF8574 sering diberi daya 5 V dengan pull-up I2C ke 5 V; pin ESP32 tidak resmi toleran 5 V. Ukur tegangan SDA/SCL saat idle; bila 5 V, lepas pull-up backpack atau pakai level shifter.
- **Buzzer** aktif atau pasif (build flag `BUZZER_PASSIVE`), dan arus pin: buzzer lebih dari sekitar 20 mA butuh transistor.
- **LED** dengan resistor seri 220 sampai 330 ohm.
- **Sumber daya ESP32.** Harus tetap hidup saat PLN mati (misalnya buck 12 ke 5 V dari titik sambung baterai). Bila dari sisi baterai setelah INA219, konsumsi ESP32 + LCD + relay ikut terbaca sebagai arus baterai tetapi tidak masuk `load_p`. Ukur konsumsinya.
- **Brownout** saat relay menarik arus coil (cek datasheet modul, umumnya puluhan mA per kanal) bila disuplai dari 5 V yang sama dengan ESP32.
