# Firmware energy monitor (ESP32)

Firmware Arduino C++ untuk ESP32 DevKit V1 (WROOM-32): membaca 2x INA219, menjalankan ATS dengan relay 2 kanal, menghitung SOC dan estimasi backup, menampilkan di LCD 20x4, lalu mempublish telemetry, event, dan status ke MQTT sesuai kontrak v1 (`schema/`, `docs/data-contract.md`). Asumsi rangkaian di `docs/assumptions.md`. Hal yang hanya bisa dipastikan dengan hardware ada di `NEEDS_DEVICE_TESTING.md`.

## Struktur

```
firmware/
  energy_monitor/              sketch Arduino (nama folder = nama sketch)
    energy_monitor.ino         setup/loop, perakitan modul
    secrets.example.h          template konfigurasi (salin ke secrets.h, di-gitignore)
    diagram.json, wokwi.toml   project Wokwi (mode simulasi)
    src/core/                  logika murni tanpa Arduino, diuji di komputer
      config.h                 semua ambang dan konstanta
      ats.*                    state machine ATS: debounce, histeresis, interlock, dead time,
                               anti osilasi (waktu tunggu pulih bertingkat), fallback sensor gagal
      battery.*                SOC coulomb counting + koreksi, energi, runtime, load_p, load_level
      alarms.*                 alarm baterai + histeresis, pola LED dan buzzer
      monitor.*                perangkai: sampel 100 ms -> event dan telemetry 2 s
      json_writer.*, payloads.* serialisasi telemetry/event/status, validasi device_id dan prefix
      averager.h               rata-rata jendela 2 s, sampel gagal dilewati
      i2c_health.h             penghitung kegagalan INA219 dan keputusan pemulihan bus I2C
      lcd_frame.h              isi LCD per baris, hanya bagian yang berubah yang ditulis
      ring_buffer.h, num.h
      sim_plant.*              model listrik sederhana untuk SIMULATE_SENSORS
    src/hw/                    pin map (board.h), INA219/simulasi, relay, LED, buzzer, LCD
    src/net/                   WiFi, NTP, MQTT, buffer offline (task FreeRTOS terpisah)
  test/                        unit test native + validasi payload ke schema/
```

## Pin map

| Fungsi | GPIO | Catatan |
|---|---|---|
| I2C SDA | 21 | INA219 utility 0x40, INA219 baterai 0x41, LCD 0x27 (fallback 0x3F) |
| I2C SCL | 22 | 100 kHz |
| Relay CH1 (adaptor ke bus beban) | 26 | aktif LOW secara default (`RELAY_ACTIVE_LOW`) |
| Relay CH2 (baterai ke bus beban) | 27 | aktif LOW secara default |
| LED alarm (merah) | 32 | resistor seri 220 sampai 330 ohm |
| LED online MQTT (hijau) | 33 | resistor seri 220 sampai 330 ohm |
| Buzzer | 25 | aktif (on/off) secara default, pasif dengan `BUZZER_PASSIVE=1` |
| Tombol simulasi PLN | 18 | hanya `SIMULATE_SENSORS`, tombol ke GND (pull-up internal) |
| Tombol simulasi beban | 19 | hanya `SIMULATE_SENSORS`, tombol ke GND |

Pin yang dihindari: strapping 0, 2, 5, 12, 15; flash 6 sampai 11; 34 sampai 39 (input saja, tanpa pull-up). Pin bisa diubah di `src/hw/board.h`.

## Wiring

Semua ground disatukan: minus adaptor, minus baterai, minus charger, minus beban, GND ESP32, GND INA219, GND LCD, GND modul relay.

### Jalur daya dan posisi INA219 (high side, shunt 0,1 ohm di modul)

```
Adaptor 12V (+) --> [INA219 utility 0x40: VIN+ ... VIN-] --> Relay CH1 COM, CH1 NO --> Bus beban (+)

Charger (+) ----+
                +-- titik sambung --> [INA219 baterai 0x41: VIN+ ... VIN-] --> Baterai (+)
Relay CH2 COM --+
Relay CH2 NO --> Bus beban (+)
```

- INA219 utility: VIN+ ke sisi adaptor, VIN- ke COM relay CH1. Posisinya sebelum relay sehingga tegangan adaptor tetap terbaca saat CH1 terbuka (dipakai untuk mendeteksi PLN pulih). Arus adaptor ke beban terbaca positif.
- INA219 baterai: VIN+ ke titik sambung (output charger dan COM relay CH2), VIN- ke terminal positif baterai. Arus masuk baterai (mengisi) terbaca positif, arus keluar (mengosongkan) negatif, sesuai kontrak.
- Tegangan utility dilaporkan sebagai bus voltage + shunt voltage (sisi VIN+, yaitu sisi adaptor). Tegangan baterai dilaporkan sebagai bus voltage saja (VIN-, yaitu terminal baterai), karena ambang 11,0 / 11,5 / 13,2 V dan tabel OCV mengacu ke terminal (QA S-01). Pada 2 A selisih kedua titik sekitar 0,2 V (2 A x 0,1 ohm).
- Alamat: modul utility A0 dan A1 terbuka (0x40). Modul baterai A0 dijumper ke VS (0x41). Periksa jumper pada modul yang dipakai.
- VCC INA219 dari 3V3 ESP32.
- Kontak relay: pakai COM dan NO (normally open), sehingga saat ESP32 mati atau reset kedua sumber terputus dari bus beban. Firmware menjamin CH1 dan CH2 tidak pernah menutup bersamaan, dengan jeda minimal 50 ms. Beban padam sesaat saat transfer.

### Modul relay, LCD, LED, buzzer

- Modul relay 2 kanal 5 V: VCC ke 5 V (pin VIN ESP32 bila ESP32 diberi daya 5 V lewat USB atau buck), GND, IN1 ke GPIO 26, IN2 ke GPIO 27. Modul aktif LOW dengan logika 3,3 V bisa tidak lepas penuh; lihat `NEEDS_DEVICE_TESTING.md`.
- LCD 20x4 dengan backpack PCF8574: SDA 21, SCL 22, VCC 5 V, GND. Bila backpack menarik SDA/SCL ke 5 V, lepas pull-up atau pakai level shifter.
- LED: GPIO ke resistor ke anoda, katoda ke GND.
- Buzzer aktif: GPIO 25 langsung bila arusnya kecil (di bawah sekitar 20 mA), selain itu lewat transistor NPN.

### Daya ESP32

ESP32 harus tetap hidup saat PLN mati, jadi jangan mengambil daya dari bus beban (bus padam saat transfer). Usulan: buck 12 V ke 5 V dari titik sambung (output charger dan COM relay CH2, sisi VIN+ INA219 baterai). Efeknya pada angka (konsumsi ESP32 + LCD + coil relay, selanjutnya "beban kontrol", belum diukur):

- Sumber utility: charger mencatu beban kontrol langsung, arusnya tidak lewat shunt baterai maupun shunt utility. `battery.i` (arus isi) dan `load_p = utility.p` tidak memuatnya. Bila charger sedang membatasi arus, arus isi baterai berkurang sebesar beban kontrol.
- Sumber baterai: beban kontrol diambil dari baterai lewat shunt, jadi ikut di `battery.i` (lebih negatif), ikut dihitung coulomb counting (SOC benar), dan ikut di `load_p = max(0, -battery.p)`. Akibatnya `load_p` melompat naik sebesar beban kontrol saat pindah ke baterai, dan `runtime_min_est` memakai beban total yang sebenarnya ditarik dari baterai.
- Alternatif buck langsung di terminal baterai (sisi VIN-): beban kontrol tidak pernah terukur, `load_p` tidak melompat, tetapi SOC terlalu optimis karena arusnya tidak terhitung. Tidak disarankan.

Titik catu final dan besar beban kontrol perlu dipastikan di perangkat (`NEEDS_DEVICE_TESTING.md`).

## Batas INA219

Shunt 0,1 ohm dengan PGA /8 (+-320 mV) memberi rentang sekitar +-3,2 A, bus maksimum 26 V. Firmware memakai `setCalibration_32V_2A()` dari Adafruit_INA219: rentang bus 32 V, PGA /8, LSB arus 0,1 mA (nama fungsi menyebut 2 A, tetapi register arus dengan kalibrasi ini mencakup sekitar 3,2 A). Beban 24 W pada sekitar 11 V menarik 2,2 A, masih di bawah batas, tetapi inrush saat relay menutup bisa mendekati atau melewati 3,2 A sesaat. Nilai di luar rentang schema dipotong ke batas schema saat serialisasi.

## Library

Dipasang lewat arduino-cli. Firmware ini belum pernah dikompilasi untuk ESP32 (core belum terpasang di mesin pengembang), jadi versi belum bisa dicatat. Catat versi hasil `arduino-cli core list` dan `arduino-cli lib list` di tabel ini pada kompilasi pertama.

| Komponen | Versi | Dipakai untuk |
|---|---|---|
| Core `esp32:esp32` (arduino-esp32) | belum dicatat; ditulis untuk 3.x, tanpa API khusus 3.x | board ESP32 |
| Adafruit INA219 | belum dicatat | INA219 (tidak dipakai bila `SIMULATE_SENSORS=1`) |
| Adafruit BusIO | belum dicatat | dependensi Adafruit INA219 |
| PubSubClient (Nick O'Leary) | belum dicatat | MQTT |
| LiquidCrystal I2C (Frank de Brabander) | belum dicatat | LCD 20x4 |

Versi core penting untuk relay saat boot (QA S-03): pin relay dikendalikan lewat ESP-IDF (`gpio_set_level` dan `gpio_config` dari `driver/gpio.h`), bukan `digitalWrite`, karena pada arduino-esp32 3.x `digitalWrite` diabaikan untuk pin yang belum di-`pinMode`. Level "mati" ditulis ke register keluaran sebelum pin dijadikan output, dan pin CH2 baru dikonfigurasi setelah CH1 mati. API IDF ini ada di core 2.x dan 3.x; tetap perlu dikonfirmasi saat kompilasi pertama.

ArduinoJson tidak dipakai: serializer sendiri di `src/core/json_writer.*` agar format angka deterministik (jumlah desimal sesuai kontrak, tanpa `-0`) dan bisa diuji tanpa libc.

```
arduino-cli core install esp32:esp32
arduino-cli lib install "Adafruit INA219" "PubSubClient" "LiquidCrystal I2C"
```

## Konfigurasi (tanpa rahasia di repo)

```
cd firmware/energy_monitor
cp secrets.example.h secrets.h
```

Isi `secrets.h`: `WIFI_SSID`, `WIFI_PASSWORD`, `MQTT_HOST` (default `broker.hivemq.com`), `MQTT_PORT` (1883), `MQTT_USER`/`MQTT_PASSWORD` (kosong untuk HiveMQ publik), `TOPIC_PREFIX` (sama persis dengan `.env` bridge, simulator, web), `DEVICE_ID`. `secrets.h` di-gitignore (root dan `firmware/.gitignore`). Bila `secrets.h` tidak ada, sketch memakai `secrets.example.h`; prefix contoh sengaja tidak lolos pola sehingga firmware menolak terhubung ke MQTT (ATS, LCD, LED tetap jalan) dan mencatat alasannya di serial. Firmware juga menolak `DEVICE_ID` yang tidak sesuai pola kontrak.

## Kompilasi dan flash

Dari root repo (`arduino-cli` di PATH, di mesin ini `~/tools/arduino-cli/arduino-cli.exe`):

```
# hardware asli
arduino-cli compile --fqbn esp32:esp32:esp32 --warnings all firmware/energy_monitor

# mode simulasi (tanpa INA219)
arduino-cli compile --fqbn esp32:esp32:esp32 --warnings all \
  --build-property "compiler.cpp.extra_flags=-DSIMULATE_SENSORS=1" firmware/energy_monitor

# flash (ganti COM5 dengan port board) dan monitor serial 115200
arduino-cli upload --fqbn esp32:esp32:esp32 -p COM5 firmware/energy_monitor
arduino-cli monitor -p COM5 -c baudrate=115200
```

Flag build lain (digabung di `compiler.cpp.extra_flags`, dipisah spasi): `-DRELAY_ACTIVE_LOW=0` untuk modul relay aktif HIGH, `-DBUZZER_PASSIVE=1` untuk buzzer pasif. Versi firmware `1.0.0`, atau `1.0.0-sim` pada mode simulasi (field `fw_version` di status).

## Mode simulasi dan Wokwi

`SIMULATE_SENSORS=1` mengganti INA219 dengan model listrik sederhana (`src/core/sim_plant.*`): adaptor 12,2 V dengan resistansi sumber, baterai dengan tabel OCV dan resistansi dalam, charger float 13,6 V dengan arus mengecil di dekat penuh, beban resistif 12 W atau 24 W. Model ini hanya untuk demo dan uji alur, bukan gambaran perilaku hardware asli. Relay, ATS, SOC, alarm, LCD, LED, buzzer, dan MQTT tetap memakai kode yang sama dengan mode asli.

- Pola otomatis: PLN nyala 90 detik, mati 45 detik, berulang; beban berganti 12 W dan 24 W tiap 60 detik.
- Setelah tombol pertama ditekan, kendali manual: tombol GPIO 18 membalik PLN nyala/mati, tombol GPIO 19 membalik tingkat beban.

Wokwi tidak menyediakan part INA219, jadi project Wokwi memakai mode simulasi (sensor dimodelkan di firmware). Alternatif yang lebih realistis adalah custom chip Wokwi yang meniru register INA219, belum dibuat. Komponen Wokwi: ESP32 DevKit V1, LCD2004 I2C (0x27), dua relay module, dua LED, buzzer, dua tombol.

```
arduino-cli compile --fqbn esp32:esp32:esp32 --output-dir firmware/energy_monitor/build \
  --build-property "compiler.cpp.extra_flags=-DSIMULATE_SENSORS=1 -DRELAY_ACTIVE_LOW=0 -DBUZZER_PASSIVE=1" \
  firmware/energy_monitor
```

Lalu buka `firmware/energy_monitor/diagram.json` dengan ekstensi Wokwi untuk VS Code atau `wokwi-cli` (membaca `wokwi.toml`). WiFi di Wokwi: `WIFI_SSID "Wokwi-GUEST"`, password kosong; isi `TOPIC_PREFIX` yang valid di `secrets.h` agar publish ke HiveMQ. Relay module Wokwi aktif HIGH dan buzzernya pasif, karena itu dua flag di atas. Project Wokwi belum dijalankan oleh pembuatnya (lihat bagian Status verifikasi).

## Unit test di komputer

```
node firmware/test/run-tests.mjs
```

Script mengompilasi `src/core/*.cpp` bersama `test/test_main.cpp`, menjalankan tes, lalu memvalidasi setiap payload yang di-dump serializer (telemetry, semua tipe event, status online/offline, nilai ekstrem, panjang terburuk) dengan `schema/index.js` (`validateRaw`, termasuk batas 1024 byte). Dump tersimpan di `firmware/test/build/dumps/`. Butuh `schema/node_modules` (`cd schema && npm install`).

Compiler: bila `CXX` di-set (misalnya `CXX=g++`), tes dibangun sebagai program native. Bila tidak, script mencari clang dari Android NDK (atau `WASM_CLANG=/path/clang++`) dan membangun ke WebAssembly 32 bit lalu menjalankannya di Node. Kode `src/core` sengaja freestanding (tanpa libc, tanpa Arduino) agar dua jalur ini bisa dipakai.

## Perilaku ringkas

- Sampling INA219 tiap 100 ms. Telemetry tiap 2 detik dari rata-rata sampel jendela itu (`p = v * i` dari nilai rata-rata). Presisi: V dan A 3 desimal, W dan Wh 2, % dan menit 1.
- ATS: utility dinyatakan mati bila V adaptor < 10,5 V selama 300 ms, pulih bila > 11,5 V stabil selama waktu tunggu pulih (awal 5 detik). Urutan event: `utility_down` lalu `ats_transfer`; `utility_restored` lalu `ats_transfer`. Saat boot tanpa PLN, langsung ke baterai dan event `utility_down` (detail `utility mati saat boot`), tanpa `ats_transfer`.
- Anti osilasi (QA T-03): bila utility mati lagi dalam 60 detik sejak `utility_restored`, waktu tunggu pulih digandakan: 5, 10, 20, 40, 80, 160, lalu maksimal 300 detik. Kembali ke 5 detik setelah utility bertahan 10 menit sejak transfer balik. Detail event `utility_restored` memuat waktu tunggu yang dipakai (misalnya `V adaptor > 11.5 V stabil 20.0 s`). Simulasi adaptor lemah (10,3 V berbeban, 12,1 V tanpa beban) selama 1 jam: 33 `ats_transfer`, 17 `utility_down`, 16 `utility_restored` (sebelumnya 1359 transfer). Konstanta `kRelapseWindowMs`, `kUtilityUpMaxMs`, `kBackoffResetMs` di `config.h`.
- Sensor gagal (QA S-02): sampel INA219 yang gagal tidak masuk rata-rata telemetry, LCD, maupun snapshot event; bila satu jendela 2 detik gagal seluruhnya, kanal itu mengulang nilai rata-rata terakhir. Bila sumber utility dan INA219 utility gagal lebih dari 1 detik berturut-turut, ATS pindah ke baterai (event `utility_down` dengan detail `sensor utility gagal > 1 s`); termasuk saat boot tanpa sensor utility. Selama sensor utility gagal, ATS tidak kembali ke utility; kembali normal setelah sensor terbaca lagi dan V > 11,5 V selama waktu tunggu pulih. Bila kedua INA219 gagal 5 sampel berturut-turut, firmware memulihkan bus I2C (sampai 9 pulsa SCL lalu STOP, paling sering sekali per 2 detik) dan menginisialisasi ulang INA219. Kontrak v1 tidak punya field kesehatan sensor, jadi penanda kegagalan hanya ada di log serial `[diag]` tiap 10 detik (penghitung gagal per sensor, jumlah pemulihan bus, jendela yang diulang).
- LCD (QA S-04): isi disusun tiap 1 detik tanpa transaksi I2C, lalu tiap iterasi loop paling banyak satu baris yang berubah ditulis, dan hanya rentang kolom yang berubah. Durasi tulis baris terlama tercatat di log `[diag] lcd_row_max`.
- SOC: awal dari tabel OCV, lalu coulomb counting. Penuh: PLN ada, V >= 13,2 V, dan -0,1 A < i < 0,35 A selama 10 menit, maka SOC = 100 %. Istirahat: tanpa PLN, |i| < 0,1 A selama 10 menit, SOC ditarik ke OCV dengan konstanta waktu 10 menit.
- `energy_wh_remaining = max(0, (SOC - 50) / 100) * 7 Ah * 12 V`, `runtime_min_est = energi / load_p * 60` (null bila `load_p < 0,5 W`, maksimum 10080).
- Tabel OCV (istirahat, 25 C, sama dengan simulator dan `docs/assumptions.md`): 0 % 11,31 V; 10 % 11,51; 20 % 11,66; 30 % 11,81; 40 % 11,96; 50 % 12,10; 60 % 12,24; 70 % 12,37; 80 % 12,50; 90 % 12,62; 100 % 12,73 V, interpolasi linear.
- Alarm dievaluasi pada nilai rata-rata 2 detik. `battery_low`: SOC <= 60 % atau (mengosongkan, i < -0,05 A, dan V < 11,5 V). `battery_critical`: mengosongkan dan V < 11,0 V; hilang hanya bila V > 11,1 V (tidak bergantung arus). Tidak ada pemutusan beban otomatis (LVD): beban tetap di baterai saat kritis.
- LED merah: menyala tetap saat PLN mati, kedip 1 Hz saat baterai lemah, kedip cepat saat kritis. Buzzer: bip singkat tiap 5 detik selama 30 detik pertama PLN mati, dua bip tiap 10 detik saat lemah, 1 detik nyala/mati saat kritis. LED hijau: MQTT terhubung.
- Jaringan di task FreeRTOS terpisah (core 0) sehingga connect WiFi/MQTT yang blocking tidak menunda ATS (loop Arduino di core 1). Urutan: WiFi, NTP (UTC), MQTT connect dengan LWT `offline` retained, status `online` retained, event `boot` (seq event 0, `ts` saat connect), lalu antrian. Tidak ada publish sebelum NTP sinkron. Keepalive 15 detik, reconnect dengan backoff 2 sampai 30 detik, WiFi dicoba ulang tiap 15 detik.
- Buffer RAM: 60 telemetry (2 menit) dan 20 event, yang tertua dibuang saat penuh; event dikirim lebih dulu. `ts` dihitung saat publish dari cap `millis()` saat pengukuran sehingga data tertunda tetap membawa waktu asli; record yang lebih tua dari 900 detik dibuang. `seq` diberikan saat record dibuat, jadi celah `seq` menandakan data hilang.
- Buffer PubSubClient diatur `payload maks 512 + topik 96 + 16` byte. Telemetry terpanjang yang mungkin sekitar 443 byte (diuji).
- Client ID MQTT: `{device_id}-{boot_id}`.

## Celah kontrak dan penyimpangan yang diketahui

- **QoS publish.** Sesuai kontrak v1.0.1: telemetry, event, dan status online dipublish QoS 0 (batas PubSubClient); LWT `offline` didaftarkan QoS 1 retained. Event tetap di buffer sampai `publish()` sukses ditulis ke socket dan bridge melakukan dedup, tetapi pesan yang sudah ditulis ke socket lalu hilang karena koneksi putus tidak dikirim ulang (risiko yang diterima kontrak).
- **TLS ke broker.** Firmware saat ini hanya TCP tanpa TLS (port 1883). TLS 8883 dengan root CA belum diimplementasikan.
- **Kesehatan sensor.** Tidak ada field di payload untuk menandai sensor gagal atau nilai yang diulang (usulan `sensors_ok` untuk kontrak v2, belum diputuskan).
- **Histeresis alarm.** Alarm baterai di-set persis sesuai rumus kontrak, lalu dibersihkan dengan histeresis yang sama dengan simulator (`docs/assumptions.md`): `battery_low` hilang bila SOC > 61 % dan tidak (mengosongkan dan V < 11,6 V); `battery_critical` hilang bila V > 11,1 V (konstanta `kLowSocClearPct`, `kLowVClearV`, `kCriticalClearV` di `config.h`). Di pita histeresis nilai alarm bisa `true` walau rumus set kontrak memberi `false`. Set `battery_critical` tetap mensyaratkan sedang mengosongkan (i < -0,05 A) sesuai schema; pembersihannya hanya bergantung pada V > 11,1 V.
- **Pemotongan nilai.** Nilai di luar rentang schema (misalnya offset arus utility < -0,1 A, inrush > 3,2 A, NaN dari sensor) dipotong ke batas schema sebelum dikirim, agar payload tidak ditolak bridge.

## Status verifikasi

Terverifikasi tanpa hardware (2026-11-15, Fase 4):

- `node firmware/test/run-tests.mjs`: PASS, 62.149 cek, 23 payload valid terhadap schema (wasm32 lewat clang Android NDK, dijalankan di Node 22). Termasuk tes baru: waktu tunggu pulih bertingkat dan reset 10 menit, adaptor lemah 1 jam, rata-rata tanpa sampel gagal, fallback sensor utility, keputusan pemulihan bus, LCD per baris, titik tabel OCV, pemulihan `battery_critical`.

Belum terverifikasi:

- Kompilasi untuk ESP32 (`src/hw`, `src/net`, sketch): core `esp32:esp32` belum terpasang, jadi lapisan hardware belum pernah dikompilasi dan bisa saja berisi kesalahan kompilasi. Yang sudah dilakukan hanya cek sintaks `outputs.cpp`, `display.cpp`, `sensors.cpp` (mode asli dan simulasi) dengan clang terhadap header tiruan (stub) Arduino, Wire, ESP-IDF gpio, INA219, dan LCD; ini tidak membuktikan kecocokan dengan API asli.
- Project Wokwi belum dijalankan.
- Semua perilaku hardware: lihat `NEEDS_DEVICE_TESTING.md`.
