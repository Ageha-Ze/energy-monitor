// Template konfigurasi. Salin menjadi secrets.h (di-gitignore) lalu isi.
//   cp secrets.example.h secrets.h
// Jangan commit secrets.h. Bila secrets.h tidak ada, firmware memakai file ini,
// dan karena TOPIC_PREFIX di bawah sengaja tidak valid, MQTT tidak aktif.
#pragma once

// WiFi 2.4 GHz. Untuk Wokwi pakai SSID "Wokwi-GUEST" dengan password kosong.
#define WIFI_SSID "Wokwi-GUEST"
#define WIFI_PASSWORD ""

// Broker MQTT (TCP tanpa TLS). HiveMQ publik tidak butuh user/password.
#define MQTT_HOST "broker.hivemq.com"
#define MQTT_PORT 1883
#define MQTT_USER ""
#define MQTT_PASSWORD ""

// Pola: ^[a-z][a-z0-9-]{0,15}/[a-z0-9]{24,64}$, harus sama dengan TOPIC_PREFIX
// di .env bridge, simulator, dan web. Buat segmen acak:
//   node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
#define TOPIC_PREFIX "emon/GANTI_DENGAN_HEX_ACAK"

// Pola: ^[a-z][a-z0-9-]{2,31}$
#define DEVICE_ID "em-proto-01"
