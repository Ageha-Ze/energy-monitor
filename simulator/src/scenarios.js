// Scenario definitions. Times are physical seconds (scaled by timeFactor relative to wall clock).
// Each step fires when `after` seconds passed since the previous step AND `until(state)` (if any) holds.
// Step actions: utility (bool), adaptor ('weak'|'normal'), load (1|2), wifi ('down'|'up'), corrupt (list),
// timeFactor, note, end.

export const CORRUPTIONS = [
  'malformed_json',
  'missing_field',
  'out_of_range',
  'duplicate_seq',
  'ts_milliseconds',
  'ts_too_old',
  'unsupported_version',
  'too_large',
  'bad_event_type',
];

export const SCENARIOS = {
  normal: {
    description: 'Utility normal, beban tingkat 1, baterai float',
    timeFactor: 1,
    steps: [
      { after: 0, utility: true, load: 1, note: 'normal: utility aktif, beban 12 W' },
      { after: 60, end: true },
    ],
  },
  outage: {
    description: 'Utility mati lalu pulih (ATS ke baterai lalu kembali)',
    timeFactor: 1,
    steps: [
      { after: 0, utility: true, load: 1, note: 'outage: utility aktif' },
      { after: 10, utility: false, note: 'outage: PLN mati' },
      { after: 40, utility: true, note: 'outage: PLN kembali (transfer balik setelah stabil 5 s)' },
      { after: 20, end: true },
    ],
  },
  drain: {
    description: 'Baterai habis bertahap dengan beban 24 W (dipercepat), lalu PLN pulih dan mengisi',
    timeFactor: 120,
    steps: [
      { after: 0, utility: true, load: 2, note: 'drain: beban 24 W' },
      { after: 10, utility: false, note: 'drain: PLN mati, baterai mengosongkan' },
      { after: 0, until: (s) => s.alarms.battery_critical, note: 'drain: baterai kritis' },
      { after: 300, utility: true, note: 'drain: PLN pulih, mengisi' },
      { after: 0, until: (s) => s.socPct >= 80, note: 'drain: SOC kembali 80 %' },
      { after: 60, end: true },
    ],
  },
  load: {
    description: 'Ganti beban tingkat 1 dan 2, di utility dan di baterai',
    timeFactor: 1,
    steps: [
      { after: 0, utility: true, load: 1, note: 'load: tingkat 1 di utility' },
      { after: 20, load: 2, note: 'load: tingkat 2 di utility' },
      { after: 20, load: 1, note: 'load: tingkat 1' },
      { after: 10, utility: false, note: 'load: PLN mati' },
      { after: 20, load: 2, note: 'load: tingkat 2 di baterai' },
      { after: 20, load: 1, note: 'load: tingkat 1 di baterai' },
      { after: 10, utility: true, note: 'load: PLN pulih' },
      { after: 20, end: true },
    ],
  },
  wifi: {
    description: 'WiFi putus (LWT offline), PLN mati selama putus, data dibuffer lalu dikirim terlambat',
    timeFactor: 1,
    steps: [
      { after: 0, utility: true, load: 1, note: 'wifi: normal' },
      { after: 10, wifi: 'down', note: 'wifi: putus, data masuk buffer' },
      { after: 6, utility: false, note: 'wifi: PLN mati saat offline' },
      { after: 20, utility: true, note: 'wifi: PLN pulih saat offline' },
      { after: 14, wifi: 'up', note: 'wifi: tersambung, kirim buffer (event dulu)' },
      { after: 20, end: true },
    ],
  },
  chatter: {
    description: 'Adaptor lemah (10,3 V berbeban, 12,1 V tanpa beban) selama 1 jam: waktu tunggu pulih bertingkat membatasi transfer',
    timeFactor: 10,
    steps: [
      { after: 0, utility: true, load: 2, adaptor: 'normal', note: 'chatter: utility normal, beban 24 W' },
      { after: 10, adaptor: 'weak', note: 'chatter: adaptor lemah, ATS bolak balik dengan tunggu pulih bertingkat' },
      { after: 3600, adaptor: 'normal', note: 'chatter: adaptor normal kembali' },
      { after: 0, until: (s) => s.source === 'utility', note: 'chatter: kembali ke utility' },
      { after: 30, end: true },
    ],
  },
  corrupt: {
    description: 'Payload rusak: JSON rusak, field hilang, di luar rentang, duplikat seq, dan lain-lain',
    timeFactor: 1,
    steps: [
      { after: 0, utility: true, load: 1, note: 'corrupt: normal' },
      { after: 6, corrupt: CORRUPTIONS, note: 'corrupt: kirim payload rusak' },
      { after: 10, end: true },
    ],
  },
};

const DEMO_ORDER = ['normal', 'load', 'outage', 'wifi', 'corrupt', 'drain'];

/** Demo: all scenarios one after another (meant to loop). */
export function demoScenario() {
  const steps = [];
  for (const name of DEMO_ORDER) {
    const def = SCENARIOS[name];
    def.steps.forEach((s, i) => {
      const step = { ...s };
      if (i === 0) step.timeFactor = def.timeFactor;
      if (step.end) delete step.end;
      steps.push(step);
    });
  }
  steps.push({ after: 0, end: true, note: 'demo: putaran selesai' });
  return { description: 'Semua skenario berurutan, berulang', timeFactor: 1, steps };
}

export function getScenario(name) {
  if (name === 'demo') return demoScenario();
  const def = SCENARIOS[name];
  if (!def) throw new Error(`Unknown scenario "${name}". Available: ${[...Object.keys(SCENARIOS), 'demo'].join(', ')}`);
  return def;
}

export function createScenarioRunner(def, { loop = false } = {}) {
  let index = 0;
  let lastFireT = 0;
  let done = false;

  return {
    /** Returns { actions: [step...], done }. */
    advance(t, state) {
      const actions = [];
      while (!done && index < def.steps.length) {
        const step = def.steps[index];
        if (t - lastFireT < step.after) break;
        if (step.until && !step.until(state)) break;
        actions.push(step);
        lastFireT = t;
        index += 1;
        if (step.end) {
          if (loop) index = 0;
          else done = true;
          break;
        }
      }
      return { actions, done };
    },
    get done() {
      return done;
    },
  };
}
