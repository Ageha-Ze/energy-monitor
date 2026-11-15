// VRLA 12 V open-circuit voltage table (typical values at rest, 25 C). Illustrative, not measured.
const OCV_TABLE = [
  [0, 10.8], [10, 11.3], [20, 11.58], [30, 11.75], [40, 11.9], [50, 12.05],
  [60, 12.2], [70, 12.35], [80, 12.5], [90, 12.65], [100, 12.8],
];

export function ocvFromSoc(soc) {
  const s = Math.min(100, Math.max(0, soc));
  for (let k = 1; k < OCV_TABLE.length; k++) {
    const [s1, v1] = OCV_TABLE[k];
    if (s <= s1) {
      const [s0, v0] = OCV_TABLE[k - 1];
      return v0 + ((v1 - v0) * (s - s0)) / (s1 - s0);
    }
  }
  return OCV_TABLE[OCV_TABLE.length - 1][1];
}

export function socFromOcv(v) {
  if (v <= OCV_TABLE[0][1]) return 0;
  for (let k = 1; k < OCV_TABLE.length; k++) {
    const [s1, v1] = OCV_TABLE[k];
    if (v <= v1) {
      const [s0, v0] = OCV_TABLE[k - 1];
      return s0 + ((s1 - s0) * (v - v0)) / (v1 - v0);
    }
  }
  return 100;
}
