// Light zones: the map is cut into DARK_ZONE-metre squares; some are dark (ceiling lights off)
// and some have lights that flicker hard. Pure and deterministic for the seed.
import { CFG } from '../config.js';
import { rand01 } from '../util/rng.js';

const SAFE_R = 30; // the spawn area is always lit

export function lightZone(seed, x, z, cfg = CFG) {
  const T = cfg.TORCH;
  if (Math.abs(x) < SAFE_R && Math.abs(z) < SAFE_R) return 'normal';
  const zx = Math.floor(x / T.DARK_ZONE);
  const zz = Math.floor(z / T.DARK_ZONE);
  const r = rand01(seed, zx, zz, 0x2a11);
  if (r < T.DARK_PROB) return 'dark';
  if (r < T.DARK_PROB + T.FLICKER_PROB) return 'flicker';
  return 'normal';
}
