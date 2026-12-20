# Simulator gateway panel datacenter

Alat pengembangan lokal. Menghasilkan payload gateway persis format kontrak v2 (`docs/data-contract.md`): `timestamp` WIB teks, `pzem`, `md02` "1" sampai "3", `control` k1 sampai k3, `mcbClosedStatus` 0/1.

## Fisika
- Suhu ruang naik saat kipas efektif mati dan turun saat menyala (ada jeda aliran udara), kelembaban bergerak berlawanan suhu.
- Relay kN mengikuti histeresis gateway: ON saat suhu terbaca >= 36, OFF saat <= 35, dari suhu ruangnya sendiri dan tidak peduli MCB.
- Kipas efektif = kN dan MCB terhubung. Daya PZEM bertambah per kipas efektif, `e_wh` terakumulasi.

## Pakai
```
cd simulator
npm install
npm run demo                              # demo berulang ke broker lokal
node src/cli.js --scenario heatup --broker local --print
node src/cli.js --scenario mcb_trip --no-mqtt --post http://127.0.0.1:8787/exec --post-token local-dev-token-not-a-secret-0000000000
node src/cli.js --list
```
Jalankan dulu broker (`cd bridge && npm run broker`) dan, bila perlu, mock (`npm run mock`).

## Skenario
| Nama | Isi |
|---|---|
| `normal` | tenang, suhu sekitar 31, kipas mati |
| `heatup` | suhu naik melewati 36, kipas ON, turun di bawah 35, kipas OFF |
| `mcb_trip` | MCB trip saat kipas diperintah menyala, suhu terus naik, lalu pulih |
| `freeze` | nilai beku dengan timestamp baru selama 3 menit |
| `duplicates` | sebagian pesan dikirim dua kali (timestamp sama, selisih 0,1 detik) |
| `jitter` | interval 2 sampai 8 detik, sesekali jeda 25 detik |
| `invalid` | sesekali payload rusak atau di luar rentang |
| `demo` | gabungan semua skenario, berulang |

## Opsi penting
- `--broker local|emqx|<url>`, `--topic` (default `datacenter-sim/panel/smart_edge_module/telemetry`).
- Topik asli `datacenter/panel/smart_edge_module/telemetry` DITOLAK di broker selain localhost, karena itu data panel nyata Mas Danu.
- `--post <url>` dan `--post-token`, `--post-batch <n>` (array n payload, maks 200).
- `--seed <n>` agar dapat diulang, `--time-factor <n|max>`, `--start`, `--duration <detik>`, `--loop`.
- Dengan percepatan waktu, timestamp mulai 2 hari lalu supaya lolos jendela waktu Apps Script (maks 60 detik ke depan).

## Tes
`npm test` (node:test): validitas tiap payload menurut `normalizeGatewayPayload`, histeresis, freeze dengan `isFrozen`, duplikat, jitter, invalid, seed, larangan topik asli. Tes e2e ada di `bridge/test`.
