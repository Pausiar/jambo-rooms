// Piece placement (PLAN2 B.2). Pure and deterministic for world.seed; no DOM work.
import { CFG } from '../config.js';
import { mulberry32, hash32, rand01 } from '../util/rng.js';
import { clamp, dist2D } from '../util/math.js';

const FALLBACK_RADIUS = 25;

/**
 * computePieces(world, cfg=CFG) -> [{idx, id, key, name, img, x, z}]
 * One entry per PIECES.LIST item, ordered by idx. x,z is the center of an open
 * cell that is reachable from the spawn area and has open 4-neighbours.
 */
export function computePieces(world, cfg = CFG) {
  const P = cfg.PIECES;
  const CELL = cfg.CELL;
  const N = P.LIST.length;
  const center = (g) => (g + 0.5) * CELL;
  const cellOf = (v) => Math.floor(v / CELL);

  // 1. Grid window and reachability from the open cell nearest the origin.
  const R = Math.ceil((P.RING_MAX + P.JITTER) / CELL) + 4;
  const W = 2 * R + 1;
  const idxOf = (gx, gz) => (gz + R) * W + (gx + R);
  const inWin = (gx, gz) => gx >= -R && gx <= R && gz >= -R && gz <= R;

  const passable = new Uint8Array(W * W);
  for (let gz = -R; gz <= R; gz++) {
    for (let gx = -R; gx <= R; gx++) {
      passable[idxOf(gx, gz)] = world.isSolidCell(gx, gz) ? 0 : 1;
    }
  }
  const isOpen = (gx, gz) => inWin(gx, gz) && passable[idxOf(gx, gz)] === 1;

  let sgx = 0;
  let sgz = 0;
  let bestD = Infinity;
  for (let gz = -R; gz <= R; gz++) {
    for (let gx = -R; gx <= R; gx++) {
      if (!isOpen(gx, gz)) continue;
      const d = gx * gx + gz * gz;
      if (d < bestD) { bestD = d; sgx = gx; sgz = gz; }
    }
  }

  const reach = new Uint8Array(W * W);
  const queue = new Int32Array(W * W);
  let qh = 0;
  let qt = 0;
  reach[idxOf(sgx, sgz)] = 1;
  queue[qt++] = idxOf(sgx, sgz);
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (qh < qt) {
    const cur = queue[qh++];
    const gx = (cur % W) - R;
    const gz = Math.floor(cur / W) - R;
    for (const [dx, dz] of DIRS) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (!isOpen(nx, nz)) continue;
      const ni = idxOf(nx, nz);
      if (reach[ni]) continue;
      reach[ni] = 1;
      queue[qt++] = ni;
    }
  }

  const isReach = (gx, gz) => inWin(gx, gz) && reach[idxOf(gx, gz)] === 1;
  const valid = (gx, gz) =>
    isReach(gx, gz) &&
    isOpen(gx + 1, gz) && isOpen(gx - 1, gz) && isOpen(gx, gz + 1) && isOpen(gx, gz - 1);

  // 2. Placement order: shuffled angular sectors.
  const rng = mulberry32((world.seed ^ P.SALT) >>> 0);
  const sectors = [];
  for (let i = 0; i < N; i++) sectors.push(i);
  for (let i = N - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [sectors[i], sectors[j]] = [sectors[j], sectors[i]];
  }

  // 3. Each piece on its ring, in its sector.
  const placed = []; // {gx, gz}
  const sepOk = (gx, gz) =>
    placed.every((p) => dist2D(center(gx), center(gz), center(p.gx), center(p.gz)) >= P.MIN_SEP);
  const isTaken = (gx, gz) => placed.some((p) => p.gx === gx && p.gz === gz);

  const out = [];
  for (let i = 0; i < N; i++) {
    const base = P.RING_MIN + ((P.RING_MAX - P.RING_MIN) * i) / (N - 1);
    let cell = null;
    for (let t = 0; t < 80 && !cell; t++) {
      const ang = ((sectors[i] + 0.15 + 0.7 * rng()) * 2 * Math.PI) / N;
      const d = clamp(base + (rng() * 2 - 1) * P.JITTER, P.RING_MIN, P.RING_MAX);
      const gx = cellOf(Math.cos(ang) * d);
      const gz = cellOf(Math.sin(ang) * d);
      if (!valid(gx, gz)) continue;
      if (!sepOk(gx, gz)) continue;
      cell = { gx, gz };
    }

    // 4. Fallback: nearest valid cell by Chebyshev ring around the sector's midline target.
    if (!cell) {
      const ang = ((sectors[i] + 0.5) * 2 * Math.PI) / N;
      const tgx = cellOf(Math.cos(ang) * base);
      const tgz = cellOf(Math.sin(ang) * base);
      for (let r = 0; r <= FALLBACK_RADIUS && !cell; r++) {
        for (let dz = -r; dz <= r && !cell; dz++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const gx = tgx + dx;
            const gz = tgz + dz;
            if (valid(gx, gz) && !isTaken(gx, gz)) { cell = { gx, gz }; break; }
          }
        }
      }
    }
    // Last resort (not expected in practice): nearest valid cell in the window.
    if (!cell) {
      let bd = Infinity;
      for (let gz = -R; gz <= R; gz++) {
        for (let gx = -R; gx <= R; gx++) {
          if (!valid(gx, gz) || isTaken(gx, gz)) continue;
          const d = gx * gx + gz * gz;
          if (d < bd) { bd = d; cell = { gx, gz }; }
        }
      }
    }
    if (!cell) throw new Error('computePieces: no reachable cell with open neighbours');

    placed.push(cell);
    const entry = P.LIST[i];
    out.push({
      idx: i,
      id: 'pc_' + i,
      key: entry.key,
      name: entry.name,
      img: entry.img,
      x: center(cell.gx),
      z: center(cell.gz),
    });
  }
  return out;
}

// ---- Frontier pieces ----------------------------------------------------------------------
// The first N pieces (computePieces) sit inside RING_MAX. Beyond that ring the world is cut into
// REGION-metre squares and every region may hold extra copies of any piece, decided by a hash of
// (seed, region, idx). Picking up ANY copy collects that piece for the whole team, so clients only
// show copies of pieces the team does not have yet. Pure and deterministic for world.seed.

const regionCache = new WeakMap(); // world -> Map('rx,rz' -> instances[])

export function regionPieces(world, rx, rz, cfg = CFG) {
  let cache = regionCache.get(world);
  if (!cache) { cache = new Map(); regionCache.set(world, cache); }
  const key = rx + ',' + rz;
  const hit = cache.get(key);
  if (hit) return hit;

  const P = cfg.PIECES;
  const CELL = cfg.CELL;
  const regM = P.REGION;
  const cx = (rx + 0.5) * regM;
  const cz = (rz + 0.5) * regM;
  const out = [];
  if (Math.hypot(cx, cz) >= (P.FRONTIER_MIN ?? P.RING_MAX)) {
    const cellsPer = Math.round(regM / CELL);
    const open = (gx, gz) => !world.isSolidCell(gx, gz);
    for (let idx = 0; idx < P.LIST.length; idx++) {
      if (rand01(world.seed, rx, rz, 0x7100 + idx) >= P.FRONTIER_PROB) continue;
      const rng = mulberry32(hash32(world.seed, rx, rz, 0x7200 + idx));
      for (let t = 0; t < P.REGION_TRIES; t++) {
        const gx = rx * cellsPer + Math.floor(rng() * cellsPer);
        const gz = rz * cellsPer + Math.floor(rng() * cellsPer);
        if (!open(gx, gz) || !open(gx + 1, gz) || !open(gx - 1, gz) || !open(gx, gz + 1) || !open(gx, gz - 1)) continue;
        const entry = P.LIST[idx];
        out.push({
          idx,
          id: `pc_${idx}_${rx}_${rz}`,
          key: entry.key,
          name: entry.name,
          img: entry.img,
          x: (gx + 0.5) * CELL,
          z: (gz + 0.5) * CELL,
        });
        break;
      }
    }
  }
  cache.set(key, out);
  return out;
}

/** Frontier copies in the 3x3 regions around (x,z). */
export function piecesNear(world, x, z, cfg = CFG) {
  const regM = cfg.PIECES.REGION;
  const rx = Math.floor(x / regM);
  const rz = Math.floor(z / regM);
  const out = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) out.push(...regionPieces(world, rx + dx, rz + dz, cfg));
  }
  return out;
}
