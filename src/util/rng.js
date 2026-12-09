// Integer hash and seeded PRNG helpers. Only Math.imul and >>> are used so
// results are identical on every peer.

export function hash32(seed, a, b, salt) {
  const mix = (h) => {
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
  };
  let h = mix((seed >>> 0) ^ 0x9e3779b9);
  h = mix(h ^ Math.imul(a | 0, 0x27d4eb2d));
  h = mix(h ^ Math.imul(b | 0, 0x165667b1));
  h = mix(h ^ Math.imul(salt | 0, 0x9e3779b1));
  return h >>> 0;
}

export function rand01(seed, a, b, salt) {
  return hash32(seed, a, b, salt) / 4294967296;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed() {
  return Math.floor(Math.random() * 4294967296) >>> 0;
}
