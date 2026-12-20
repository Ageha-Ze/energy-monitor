// Skenario simulator. Tiap segmen mengatur suhu setimbang ruang (beban panas), MCB, dan perilaku jaringan.
// Segmen: { description, durationS, interval: 'fixed'|'jitter', dupP, invalidP, begin(panel, st), update(panel, st, t) }.
// update dapat mengisi st.freeze (true = gateway macet, nilai beku dengan timestamp baru).
const COOL = [31.0, 30.5, 31.5];

const base = (over) => ({
  durationS: 300,
  interval: 'fixed',
  dupP: 0,
  invalidP: 0,
  begin(panel) {
    panel.teq = [...COOL];
    panel.mcb = 1;
  },
  update() {},
  ...over,
});

export const SCENARIOS = {
  normal: base({ description: 'Panel tenang, suhu sekitar 31 derajat C, kipas mati.' }),

  heatup: base({
    description: 'Suhu naik melewati 36, relay kipas ON, turun di bawah 35, relay OFF.',
    durationS: 900,
    begin(panel, st) {
      panel.teq = [40, 39, 38];
      panel.mcb = 1;
      st.sawOn = [false, false, false];
      st.cycled = [false, false, false];
    },
    update(panel, st) {
      for (let n = 0; n < 3; n++) {
        if (panel.relay[n] === 1) st.sawOn[n] = true;
        else if (st.sawOn[n] && panel.temps[n] <= 35.05) st.cycled[n] = true;
      }
      if (st.cycled.every(Boolean)) panel.teq = [...COOL];
    },
  }),

  mcb_trip: base({
    description: 'MCB trip saat kipas diperintah menyala, suhu terus naik, lalu MCB pulih.',
    durationS: 900,
    begin(panel, st) {
      panel.teq = [40, 39.5, 39];
      panel.mcb = 1;
      st.tripAt = null;
      st.restored = false;
    },
    update(panel, st, t) {
      if (st.tripAt === null && panel.relay.some((k) => k === 1)) {
        panel.mcb = 0;
        st.tripAt = t;
      } else if (st.tripAt !== null && !st.restored && t - st.tripAt >= 150) {
        panel.mcb = 1;
        st.restored = true;
        panel.teq = [...COOL];
      }
    },
  }),

  freeze: base({
    description: 'Gateway macet: semua nilai beku dengan timestamp baru selama 3 menit.',
    durationS: 420,
    begin(panel) {
      panel.teq = [33.5, 33, 33.5];
      panel.mcb = 1;
    },
    update(panel, st, t) {
      st.freeze = t >= 60 && t < 240;
    },
  }),

  duplicates: base({ description: 'Sebagian pesan terkirim dua kali dengan timestamp sama.', dupP: 0.3 }),

  jitter: base({
    description: 'Interval tak teratur 2 sampai 8 detik dengan jeda sesekali sekitar 25 detik.',
    durationS: 600,
    interval: 'jitter',
  }),

  invalid: base({ description: 'Sesekali payload rusak atau di luar rentang.', invalidP: 0.2 }),
};

export const DEMO_ORDER = ['normal', 'heatup', 'duplicates', 'mcb_trip', 'jitter', 'freeze', 'invalid'];
export const SCENARIO_NAMES = [...Object.keys(SCENARIOS), 'demo'];

export function getSegments(name) {
  if (name === 'demo') return DEMO_ORDER.map((n) => SCENARIOS[n]);
  if (!SCENARIOS[name]) throw new Error(`Skenario tidak dikenal: ${name}. Pilihan: ${SCENARIO_NAMES.join(', ')}`);
  return [SCENARIOS[name]];
}

/** Interval ke pesan berikutnya (detik bulat). */
export function nextIntervalS(segment, rng) {
  if (segment.interval === 'jitter') return rng() < 0.04 ? 25 : 2 + Math.floor(rng() * 7);
  return 5;
}

/** Payload rusak. Hasil { text, note }; semua varian harus ditolak kontrak. */
export function corruptPayload(payload, rng) {
  const p = structuredClone(payload);
  const variants = [
    ['json terpotong', () => JSON.stringify(payload).slice(0, 60)],
    ['md02 hilang', () => { delete p.md02; return JSON.stringify(p); }],
    ['suhu di luar rentang', () => { p.md02['2'].temperature = 150; return JSON.stringify(p); }],
    ['mcb bukan 0/1', () => { p.mcbClosedStatus = 'yes'; return JSON.stringify(p); }],
    ['tanggal tidak ada', () => { p.timestamp = '2026-02-30 10:00:00'; return JSON.stringify(p); }],
    ['k1 bukan 0/1', () => { p.control.k1 = 2; return JSON.stringify(p); }],
    ['v bukan angka', () => { p.pzem.v = 'abc'; return JSON.stringify(p); }],
    ['bukan json', () => 'NaN,,,'],
  ];
  const [note, make] = variants[Math.floor(rng() * variants.length)];
  return { text: make(), note };
}
