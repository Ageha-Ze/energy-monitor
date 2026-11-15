// Small seeded PRNG (mulberry32) so runs and tests are reproducible.
export function createRng(seed = Date.now()) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomBootId(random) {
  return Math.floor(random() * 0x100000000).toString(16).padStart(8, '0');
}
