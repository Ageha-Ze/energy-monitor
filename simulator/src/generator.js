// Pembangkit pesan murni (tanpa jaringan, tanpa tidur). Dipakai CLI, tes, dan seed mock Apps Script.
// Tiap pesan: { simTime, delayS, kind, payload, text, note? }
// kind: normal | duplicate | frozen | invalid. delayS = jeda sejak pesan sebelumnya (detik waktu simulasi).
import { formatWib } from 'energy-monitor-contract/core';
import { createRng } from './rng.js';
import { createPanel, advance, snapshot } from './panel.js';
import { getSegments, nextIntervalS, corruptPayload } from './scenarios.js';

export const DUP_DELAY_S = 0.1;

/**
 * Opsi: scenario, seed, startTs (epoch detik), durationS (batas total, opsional), loop.
 * Tanpa loop berhenti setelah semua segmen selesai; dengan loop mengulang tanpa henti sampai durationS.
 */
export function* generateMessages({ scenario = 'normal', seed = 1, startTs = Math.floor(Date.now() / 1000), durationS = Infinity, loop = false } = {}) {
  const rng = createRng(seed);
  const panel = createPanel(rng);
  const segments = getSegments(scenario);
  const endT = startTs + durationS;
  let simT = startTs;
  let first = true;
  let lastPayload = null;
  let frozenCache = null;
  let pendingDelay = 0;

  do {
    for (const seg of segments) {
      const st = {};
      seg.begin(panel, st);
      const segStart = simT;
      while (simT - segStart < seg.durationS) {
        if (simT >= endT) return;
        seg.update(panel, st, simT - segStart);
        const ts = Math.floor(simT);

        let payload;
        let kind = 'normal';
        if (st.freeze) {
          frozenCache ??= lastPayload ?? snapshot(panel, ts);
          payload = { ...structuredClone(frozenCache), timestamp: formatWib(ts) };
          kind = 'frozen';
        } else {
          frozenCache = null;
          payload = snapshot(panel, ts);
          lastPayload = payload;
        }

        let text = JSON.stringify(payload);
        let note;
        let emitted = payload;
        if (seg.invalidP > 0 && rng() < seg.invalidP) {
          ({ text, note } = corruptPayload(payload, rng));
          emitted = null;
          kind = 'invalid';
        }
        const dup = kind !== 'invalid' && seg.dupP > 0 && rng() < seg.dupP;
        const intervalS = nextIntervalS(seg, rng);

        yield { simTime: simT, delayS: first ? 0 : pendingDelay, kind, payload: emitted, text, note };
        first = false;
        pendingDelay = intervalS;
        if (dup) {
          yield { simTime: simT + DUP_DELAY_S, delayS: DUP_DELAY_S, kind: 'duplicate', payload: emitted, text };
          pendingDelay = intervalS - DUP_DELAY_S;
        }
        advance(panel, intervalS);
        simT += intervalS;
      }
    }
  } while (loop);
}
