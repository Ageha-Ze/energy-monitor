// Shared VRLA 12 V OCV table (rest, 25 C) from docs/assumptions.md, same as firmware.
// Literature values, must be verified on the real battery. Linear interpolation.
export const OCV_TABLE = [
  [0, 11.31], [10, 11.51], [20, 11.66], [30, 11.81], [40, 11.96], [50, 12.1],
  [60, 12.24], [70, 12.37], [80, 12.5], [90, 12.62], [100, 12.73],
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
