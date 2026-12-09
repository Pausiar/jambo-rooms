// A* over the cell grid used by world/mapgen.js. Pure JS (no DOM/three).
import { CFG } from '../config.js';

const SQRT2 = Math.SQRT2;

// [dgx, dgz, cost]
const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
];

// Binary min-heap ordered by f, then by larger g (prefer deeper nodes on ties).
class MinHeap {
  constructor() {
    this.a = [];
  }

  get size() {
    return this.a.length;
  }

  static less(x, y) {
    return x.f < y.f || (x.f === y.f && x.g > y.g);
  }

  push(n) {
    const a = this.a;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!MinHeap.less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }

  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && MinHeap.less(a[l], a[m])) m = l;
        if (r < a.length && MinHeap.less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * findPath(world, sx, sz, tx, tz, maxNodes=3000) -> [{x,z}] | null
 * Positions are world coordinates. The result holds cell centers, excluding
 * the start cell, ending with the target cell. Returns null when the target is
 * solid, unreachable, or the search expands more than maxNodes cells.
 * Only `world.isSolidCell(gx,gz)` is used, so mock worlds work.
 */
export function findPath(world, sx, sz, tx, tz, maxNodes = 3000) {
  const CELL = CFG.CELL;
  const sgx = Math.floor(sx / CELL);
  const sgz = Math.floor(sz / CELL);
  const tgx = Math.floor(tx / CELL);
  const tgz = Math.floor(tz / CELL);

  if (world.isSolidCell(tgx, tgz)) return null;
  if (sgx === tgx && sgz === tgz) return [];

  const key = (gx, gz) => gx + ',' + gz;
  const heur = (gx, gz) => {
    const dx = Math.abs(gx - tgx);
    const dz = Math.abs(gz - tgz);
    return Math.max(dx, dz) + (SQRT2 - 1) * Math.min(dx, dz);
  };

  const gScore = new Map([[key(sgx, sgz), 0]]);
  const parent = new Map(); // key -> {gx,gz} of predecessor
  const closed = new Set();
  const heap = new MinHeap();
  heap.push({ f: heur(sgx, sgz), g: 0, gx: sgx, gz: sgz });

  let expanded = 0;
  while (heap.size > 0) {
    const cur = heap.pop();
    const ck = key(cur.gx, cur.gz);
    if (closed.has(ck)) continue;
    if (cur.gx === tgx && cur.gz === tgz) {
      // Reconstruct from target back to (excluding) start.
      const path = [];
      let gx = cur.gx;
      let gz = cur.gz;
      while (!(gx === sgx && gz === sgz)) {
        path.push({ x: (gx + 0.5) * CELL, z: (gz + 0.5) * CELL });
        const p = parent.get(key(gx, gz));
        gx = p.gx;
        gz = p.gz;
      }
      path.reverse();
      return path;
    }

    closed.add(ck);
    expanded++;
    if (expanded > maxNodes) return null;

    for (const [dgx, dgz, cost] of DIRS) {
      const nx = cur.gx + dgx;
      const nz = cur.gz + dgz;
      const nk = key(nx, nz);
      if (closed.has(nk)) continue;
      if (world.isSolidCell(nx, nz)) continue;
      if (dgx !== 0 && dgz !== 0) {
        // No diagonal squeezing past solid corners.
        if (world.isSolidCell(cur.gx + dgx, cur.gz) || world.isSolidCell(cur.gx, cur.gz + dgz)) continue;
      }
      const ng = cur.g + cost;
      const old = gScore.get(nk);
      if (old === undefined || ng < old) {
        gScore.set(nk, ng);
        parent.set(nk, { gx: cur.gx, gz: cur.gz });
        heap.push({ f: ng + heur(nx, nz), g: ng, gx: nx, gz: nz });
      }
    }
  }
  return null;
}
