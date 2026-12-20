# Alat pengembangan lokal: broker dan mock Apps Script

Folder ini dulu berisi bridge MQTT ke Apps Script. Arsitektur baru tidak memakai bridge: Node-RED Mas Danu yang mem-POST ke Apps Script. Yang tersisa adalah alat dev.

```
cd bridge
npm install
npm run broker        # broker aedes: mqtt://localhost:1883 dan ws://localhost:8080/mqtt
npm run mock          # tiruan Apps Script v2 di http://127.0.0.1:8787/exec
npm run mock:seed     # sama, riwayat 3 hari dari simulator (halaman tren terisi)
npm test
```
Simulator: `cd simulator && npm run demo`. Contoh alur lengkap: jalankan `broker`, `mock:seed`, lalu `node src/cli.js --scenario demo --post http://127.0.0.1:8787/exec --post-token local-dev-token-not-a-secret-0000000000`.

## Mock Apps Script (`mock-appsscript.js`)
In-memory, tanpa persistensi. Mengikuti `docs/data-contract.md`: POST `?token` (objek tunggal atau array 1 sampai 200, dedup per `ts_wib`, penolakan per item), GET `latest | range | events | export_csv`, amplop `{ok, data|error, meta}`, selalu HTTP 200, kode error `UNAUTHORIZED`, `BAD_REQUEST`, `PAYLOAD_TOO_LARGE`, `INVALID_ACTION`, `INVALID_PARAM`, `RANGE_TOO_LARGE`. Logika memakai `energy-monitor-contract/core` (`normalizePostBody`, `deriveEvents` dengan state, `resolveResolution`, `alignRange`). Resolusi 5m, 15m, 1h dihitung dari baris 1m dengan rata-rata berbobot `count`.

Token dev: `local-dev-token-not-a-secret-0000000000` (bukan rahasia). Ganti lewat `MOCK_TOKENS`. Seed: `MOCK_SEED_DAYS` atau `--seed-days N`.
Mock ini tidak meniru redirect 302, `LOCK_TIMEOUT`, `INTERNAL`, atau cache `latest` (`meta.cached` selalu false).

## Broker lokal (`scripts/local-broker.js`)
TCP 1883 dan WebSocket 8080 path `/mqtt`. Adaptor WebSocket menggabungkan pesan kecil dari mqtt.js agar aedes tidak macet.

## Tes
`npm test`: API mock (POST tunggal, batch, dobel, token salah, rentang dengan resolusi, events, export_csv, backfill, seed) dan e2e (broker lokal + simulator `--post` ke mock + subscriber TCP dan WebSocket). Paket kontrak dipasang lewat `file:../schema` (install-links): setelah kontrak berubah, hapus `node_modules/energy-monitor-contract` lalu `npm install`.
