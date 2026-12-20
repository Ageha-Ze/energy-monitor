// Model fisika sederhana panel datacenter: 3 ruang, 3 kipas lewat relay, MCB, PZEM.
// Relay mengikuti histeresis gateway (ON >= 36, OFF <= 35) dari suhu ruangnya sendiri dan TIDAK peduli MCB.
// Kipas efektif = relay && MCB.
import { FAN_ON_C, FAN_OFF_C, formatWib } from 'energy-monitor-contract/core';

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export const PHYSICS = {
  tau: 240, // detik, konstanta waktu menuju suhu setimbang
  fanCool: 0.04, // derajat C per detik pada aliran udara penuh
  airTau: 15, // detik, kipas butuh waktu untuk berhenti mendinginkan
  idleW: 2.4, // daya dasar PZEM (W)
  fanW: 3.8, // tambahan daya per kipas efektif (W)
  volts: 219.5,
};

export function createPanel(rng, { startTemp = [31.2, 30.6, 31.8] } = {}) {
  const jitter = () => rng() - 0.5;
  return {
    rng,
    temps: [...startTemp], // suhu fisik (tidak dibulatkan)
    humid: [52, 50, 54],
    teq: [31, 31, 31], // suhu setimbang tiap ruang tanpa kipas (beban panas)
    relay: [0, 0, 0],
    air: [0, 0, 0], // aliran udara 0..1 (mengikuti kipas efektif dengan jeda)
    mcb: 1,
    eWh: 55 + Math.floor(rng() * 20),
    pzemAlarm: 0,
    lastPower: PHYSICS.idleW,
    jitter,
  };
}

export const effectiveFans = (panel) => panel.relay.map((k) => (k === 1 && panel.mcb === 1 ? 1 : 0));

/** Majukan fisika sebesar dtS detik (langkah <= 1 detik). */
export function advance(panel, dtS) {
  let left = dtS;
  while (left > 1e-9) {
    const dt = Math.min(1, left);
    left -= dt;
    const fans = effectiveFans(panel);
    for (let n = 0; n < 3; n++) {
      panel.air[n] += (fans[n] - panel.air[n]) * (1 - Math.exp(-dt / PHYSICS.airTau));
      const drift = (panel.teq[n] - panel.temps[n]) / PHYSICS.tau - PHYSICS.fanCool * panel.air[n];
      panel.temps[n] += drift * dt + panel.jitter() * 0.012 * dt;
      const hTarget = 52 - 1.6 * (panel.temps[n] - 31) + (n - 1) * 1.5;
      panel.humid[n] += (clamp(hTarget, 15, 95) - panel.humid[n]) * 0.04 * dt + panel.jitter() * 0.05 * dt;
      // relay gateway: histeresis dari suhu terbaca (satu desimal)
      const reading = round(panel.temps[n], 1);
      if (reading >= FAN_ON_C) panel.relay[n] = 1;
      else if (reading <= FAN_OFF_C) panel.relay[n] = 0;
    }
    const nFans = fans.reduce((a, b) => a + b, 0);
    panel.lastPower = PHYSICS.idleW + PHYSICS.fanW * nFans + panel.jitter() * 0.6;
    panel.eWh += (Math.max(panel.lastPower, 0) * dt) / 3600;
  }
}

/** Payload gateway mentah persis format kontrak untuk waktu epoch detik ts. */
export function snapshot(panel, ts) {
  const fans = effectiveFans(panel);
  const nFans = fans.reduce((a, b) => a + b, 0);
  const rng = panel.rng;
  const v = round(PHYSICS.volts + (rng() - 0.5) * 1.2, 1);
  const p = round(Math.max(panel.lastPower, 0.5), 1);
  const pf = round(clamp(0.28 + 0.12 * nFans + (rng() - 0.5) * 0.04, 0.2, 0.95), 2);
  const i = round(p / (v * pf), 3);
  const eWh = Math.floor(panel.eWh);
  const md02 = {};
  for (let n = 0; n < 3; n++) {
    md02[String(n + 1)] = { temperature: round(panel.temps[n], 1), humidity: round(panel.humid[n], 1) };
  }
  return {
    timestamp: formatWib(ts),
    pzem: { v, i, p, e_wh: eWh, e_kwh: round(eWh / 1000, 3), f: round(50 + (rng() - 0.5) * 0.1, 1), pf, alarm: panel.pzemAlarm },
    md02,
    control: { k1: panel.relay[0], k2: panel.relay[1], k3: panel.relay[2] },
    mcbClosedStatus: panel.mcb,
  };
}
