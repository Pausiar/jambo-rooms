// La Llosa (Castellón): finite grid world built from the real OpenStreetMap data
// in src/data/llosa.json. Same interface as mapgen.createWorld. Pure: no three, no DOM.
// Everything is derived from the data plus integer hashes, so every peer builds the same world.
import { CFG } from '../config.js';
import { rand01 } from '../util/rng.js';
import { clamp } from '../util/math.js';
import data from '../data/llosa.json' with { type: 'json' };

export const LLOSA_SEED = 0x11051;
export const SQUARE = 300;                 // playable square: |x|,|z| <= 300 m around the Ajuntament
export const LLOSA_KIND = { ROAD: 0, OPEN: 1, BUILDING: 2, TREE: 3, POOL: 4, TH_WALL: 5, BOUNDARY: 6 };

const WIDTH = { residential: 8, unclassified: 8, pedestrian: 6, track: 5, service: 5, trunk: 10 };
const DEFAULT_WIDTH = 8;
const BAND_MIN = 2, BAND_MAX = 16;         // building band: distance from road edge (m)
const FIELD_FAR = 40;                      // beyond this, open fields with trees
const BLOCK_CELLS = 5;                     // building blocks of 5x5 cells (10 m)
const BLOCK_DENSITY = 0.75;
const FILL_DENSITY = 0.92;
const TREE_DENSITY = 0.03;
const TH = { x: 0, z: 0, w: 16, d: 12, h: 9 };       // town hall, centred on the Ajuntament POI
const DOOR_CELLS = 2;                                 // 2-cell gap in the north wall (door faces the plaza)
const CERT = { x: 1, z: 1 };                          // inside the town hall
const APPROACH = { x0: -6, x1: 6, z0: -26, z1: -6 }; // open forecourt in front of the door
const LEVER_DIST = 3;
// Urban area of La Llosa (red dotted boundary of the map), local metres, hand-traced from Google Maps.
const TOWN_PX = [[215,590],[250,440],[330,330],[345,170],[360,60],[460,0],[1030,0],[1000,200],[950,330],[930,450],[920,590]];
const TOWN_POLY = TOWN_PX.map(([x, y]) => [(x - 560) * 0.63, (y - 290) * 0.63]);
const SPAWN_AT = { x: -123, z: -120 };     // N-340 roundabout, north-west of the town
const TOWN_BAND_MAX = 44;                  // inside town buildings fill the blocks
const TOWN_DENSITY = 0.9;
const SPAWN_MIN_DIST = 200;

const SALT_BLOCK = 201, SALT_FILL = 202, SALT_TREE = 203, SALT_TSIZE = 204;
const SALT_HEIGHT = 205, SALT_COLOR = 206, SALT_LEVER = 207;
const HOUSE_COLORS = [0xd9c9a3, 0xe8e0cf, 0xc9a27e, 0xb8b2a6, 0xd6b98f];
const ROOF_COLORS = [0x8a4b3a, 0x6b6f75, 0x9c5b3d, 0x5b5f66];
const BLOCK_COLOR = 0xd7d2c5, BLOCK_ROOF = 0x9d988d;
const POOL_COLOR = 0x3fa9d6;
const SIGN_EVERY = 40, SIGN_SIDE = 1.5;

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const r1 = (v) => Math.round(v * 10) / 10;

// ---- geometry helpers --------------------------------------------------

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0;
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function inPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function polyBox(poly) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of poly) {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return { x0, x1, z0, z1 };
}

// Liang-Barsky clip of a segment to the playable square.
function clipSeg(ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const p = [-dx, dx, -dz, dz];
  const q = [ax + SQUARE, SQUARE - ax, az + SQUARE, SQUARE - az];
  let t0 = 0, t1 = 1;
  for (let k = 0; k < 4; k++) {
    if (p[k] === 0) {
      if (q[k] < 0) return null;
    } else {
      const r = q[k] / p[k];
      if (p[k] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
  }
  return [ax + t0 * dx, az + t0 * dz, ax + t1 * dx, az + t1 * dz];
}

// Minimal binary heap of [cost, index].
function minHeap() {
  const a = [];
  return {
    get size() { return a.length; },
    push(d, i) {
      a.push([d, i]);
      let k = a.length - 1;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (a[p][0] <= a[k][0]) break;
        [a[p], a[k]] = [a[k], a[p]];
        k = p;
      }
    },
    pop() {
      const top = a[0];
      const last = a.pop();
      if (a.length) {
        a[0] = last;
        let k = 0;
        for (;;) {
          const l = 2 * k + 1, r = l + 1;
          let m = k;
          if (l < a.length && a[l][0] < a[m][0]) m = l;
          if (r < a.length && a[r][0] < a[m][0]) m = r;
          if (m === k) break;
          [a[m], a[k]] = [a[k], a[m]];
          k = m;
        }
      }
      return top;
    },
  };
}

// ---- layout (built once per createLlosaWorld call) ---------------------

function buildLayout(CELL) {
  const HALF = SQUARE / CELL;       // gx in [-HALF, HALF-1] covers [-300, 300)
  const N = 2 * HALF;
  const total = N * N;
  const idx = (gx, gz) => (gx + HALF) * N + (gz + HALF);
  const inGrid = (gx, gz) => gx >= -HALF && gx < HALF && gz >= -HALF && gz < HALF;
  const centre = (g) => (g + 0.5) * CELL;

  // Road centrelines (with half-width) and polygon edges (half-width 0), for distance.
  const segs = [];
  const addEdges = (pts, hw) => {
    for (let k = 0; k < pts.length - 1; k++) {
      segs.push({ ax: pts[k][0], az: pts[k][1], bx: pts[k + 1][0], bz: pts[k + 1][1], hw });
    }
  };
  const plazaPolys = [];
  const poolPolys = [];
  const roads = [];
  for (const r of data.roads) {
    const width = WIDTH[r.c] ?? DEFAULT_WIDTH;
    if (r.closed) {
      plazaPolys.push(r.p);
      addEdges(r.p.concat([r.p[0]]), 0);
    } else {
      addEdges(r.p, width / 2);
      roads.push({ n: r.n, c: r.c, width, p: r.p });
    }
  }
  for (const poi of data.pois) {
    if (poi.c === 'place' && poi.poly) {
      plazaPolys.push(poi.poly);
      addEdges(poi.poly, 0);
    }
    if (poi.t === 'sports_centre' && poi.poly) poolPolys.push(poi.poly);
  }

  const roadDist = new Float32Array(total).fill(1e9);
  for (const s of segs) {
    const R = FIELD_FAR + 2;
    const gxLo = Math.max(-HALF, Math.floor((Math.min(s.ax, s.bx) - R) / CELL));
    const gxHi = Math.min(HALF - 1, Math.floor((Math.max(s.ax, s.bx) + R) / CELL));
    const gzLo = Math.max(-HALF, Math.floor((Math.min(s.az, s.bz) - R) / CELL));
    const gzHi = Math.min(HALF - 1, Math.floor((Math.max(s.az, s.bz) + R) / CELL));
    for (let gx = gxLo; gx <= gxHi; gx++) {
      for (let gz = gzLo; gz <= gzHi; gz++) {
        const d = segDist(centre(gx), centre(gz), s.ax, s.az, s.bx, s.bz) - s.hw;
        const i = idx(gx, gz);
        if (d < roadDist[i]) roadDist[i] = d;
      }
    }
  }

  const inAny = (polys) => {
    const mark = new Uint8Array(total);
    for (const poly of polys) {
      const b = polyBox(poly);
      const gxLo = Math.max(-HALF, Math.floor(b.x0 / CELL)), gxHi = Math.min(HALF - 1, Math.floor(b.x1 / CELL));
      const gzLo = Math.max(-HALF, Math.floor(b.z0 / CELL)), gzHi = Math.min(HALF - 1, Math.floor(b.z1 / CELL));
      for (let gx = gxLo; gx <= gxHi; gx++) {
        for (let gz = gzLo; gz <= gzHi; gz++) {
          if (inPoly(centre(gx), centre(gz), poly)) mark[idx(gx, gz)] = 1;
        }
      }
    }
    return mark;
  };
  const plazaIn = inAny(plazaPolys);
  const townIn = inAny([TOWN_POLY]);
  const poolIn = inAny(poolPolys);

  const solid = new Uint8Array(total);
  const kind = new Uint8Array(total).fill(LLOSA_KIND.OPEN);
  const roadFlag = new Uint8Array(total);

  const thHX = (TH.w / 2) / CELL, thHZ = (TH.d / 2) / CELL;   // 4, 3 cells
  const doorG0 = -DOOR_CELLS / 2, doorG1 = DOOR_CELLS / 2 - 1; // gx -1..0 on the north wall
  const inApproach = (x, z) => x >= APPROACH.x0 && x <= APPROACH.x1 && z >= APPROACH.z0 && z <= APPROACH.z1;
  const blockSolid = (gx, gz) =>
    rand01(LLOSA_SEED, Math.floor(gx / BLOCK_CELLS), Math.floor(gz / BLOCK_CELLS), SALT_BLOCK) < BLOCK_DENSITY;

  for (let gz = -HALF; gz < HALF; gz++) {
    for (let gx = -HALF; gx < HALF; gx++) {
      const i = idx(gx, gz);
      const cx = centre(gx), cz = centre(gz);
      // Town hall footprint: walls with a door gap on the north face, open interior.
      if (gx >= -thHX && gx < thHX && gz >= -thHZ && gz < thHZ) {
        const ring = gx === -thHX || gx === thHX - 1 || gz === -thHZ || gz === thHZ - 1;
        const door = gz === -thHZ && gx >= doorG0 && gx <= doorG1;
        if (ring && !door) { solid[i] = 1; kind[i] = LLOSA_KIND.TH_WALL; }
        continue;
      }
      const e = roadDist[i];
      if (e <= 0) { roadFlag[i] = 1; kind[i] = LLOSA_KIND.ROAD; continue; }
      if (plazaIn[i] || inApproach(cx, cz)) continue;
      if (poolIn[i]) { solid[i] = 1; kind[i] = LLOSA_KIND.POOL; continue; }
      const inTown = townIn[i] === 1;
      if (e >= BAND_MIN && e <= (inTown ? TOWN_BAND_MAX : BAND_MAX) &&
          (inTown || blockSolid(gx, gz)) &&
          rand01(LLOSA_SEED, gx, gz, SALT_FILL) < (inTown ? TOWN_DENSITY : FILL_DENSITY)) {
        solid[i] = 1; kind[i] = LLOSA_KIND.BUILDING; continue;
      }
      if (e > FIELD_FAR && rand01(LLOSA_SEED, gx, gz, SALT_TREE) < TREE_DENSITY) {
        solid[i] = 1; kind[i] = LLOSA_KIND.TREE; continue;
      }
    }
  }

  // ---- graph helpers --------------------------------------------------
  const walkable = (i) => solid[i] === 0;

  function reachable4(start) {
    const seen = new Uint8Array(total);
    const q = [start];
    seen[start] = 1;
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      const gx = Math.floor(i / N) - HALF, gz = (i % N) - HALF;
      for (const [dx, dz] of DIRS4) {
        const nx = gx + dx, nz = gz + dz;
        if (!inGrid(nx, nz)) continue;
        const j = idx(nx, nz);
        if (seen[j] || !walkable(j)) continue;
        seen[j] = 1;
        q.push(j);
      }
    }
    return { seen, order: q };
  }

  // Dijkstra. costOf(j) = cost of entering j (Infinity = blocked).
  function dijkstra(starts, costOf, dirs, isGoal) {
    const dist = new Float64Array(total).fill(Infinity);
    const prev = new Int32Array(total).fill(-1);
    const heap = minHeap();
    for (const s of starts) { dist[s] = 0; heap.push(0, s); }
    while (heap.size) {
      const [d, i] = heap.pop();
      if (d > dist[i]) continue;
      if (isGoal(i)) return { goal: i, prev };
      const gx = Math.floor(i / N) - HALF, gz = (i % N) - HALF;
      for (const [dx, dz] of dirs) {
        const nx = gx + dx, nz = gz + dz;
        if (!inGrid(nx, nz)) continue;
        const j = idx(nx, nz);
        const c = costOf(j);
        if (!(c < Infinity)) continue;
        const diag = dx !== 0 && dz !== 0;
        if (diag && (!(costOf(idx(gx + dx, gz)) < Infinity) || !(costOf(idx(gx, gz + dz)) < Infinity))) continue;
        const nd = d + c * (diag ? Math.SQRT2 : 1);
        if (nd < dist[j]) { dist[j] = nd; prev[j] = i; heap.push(nd, j); }
      }
    }
    return null;
  }

  function pathTo(prev, goal) {
    const out = [];
    for (let i = goal; i !== -1; i = prev[i]) out.push(i);
    return out.reverse();
  }

  const cellOfPoint = (x, z) => idx(Math.floor(x / CELL), Math.floor(z / CELL));
  const cellXZ = (i) => [centre(Math.floor(i / N) - HALF), centre((i % N) - HALF)];

  // ---- spawn: farthest road cell (by road hops) from the town hall, inside the square
  const doorGz = -thHZ;                           // north wall row
  const doorX = 0, doorZ = TH.z - TH.d / 2;       // -6
  const doorOutGx = 0, doorOutGz = Math.floor((doorZ - 1) / CELL); // cell just outside the door
  const doorIdx = idx(0, doorGz);
  const doorOutIdx = idx(doorOutGx, doorOutGz);

  // Spawn: the road cell nearest to the N-340 roundabout (north-west entrance of the town).
  let spawnIdx = -1, best = Infinity;
  for (let i = 0; i < total; i++) {
    if (!roadFlag[i] || !walkable(i)) continue;
    const [x, z] = cellXZ(i);
    const d = Math.hypot(x - SPAWN_AT.x, z - SPAWN_AT.z);
    if (d < best) { best = d; spawnIdx = i; }
  }
  const [spawnX, spawnZ] = cellXZ(spawnIdx);

  // ---- lever: a road cell about 3 m from the spawn
  let leverIdx = -1, leverScore = Infinity;
  for (let i = 0; i < total; i++) {
    if (!roadFlag[i] || !walkable(i) || i === spawnIdx) continue;
    const [x, z] = cellXZ(i);
    const d = Math.hypot(x - spawnX, z - spawnZ);
    const score = Math.abs(d - LEVER_DIST) + rand01(LLOSA_SEED, i, 0, SALT_LEVER) * 0.01;
    if (score < leverScore) { leverScore = score; leverIdx = i; }
  }
  const [leverX, leverZ] = cellXZ(leverIdx);

  // ---- make sure spawn, lever, door and certificate are connected (carve if not)
  const certIdx = cellOfPoint(CERT.x, CERT.z);
  const carveTargets = [leverIdx, doorIdx, certIdx, doorOutIdx];
  for (const t of carveTargets) {
    const comp = reachable4(spawnIdx).seen;
    if (comp[t]) continue;
    const costOf = (j) => {
      if (solid[j] === 0) return 1;
      if (kind[j] === LLOSA_KIND.BUILDING || kind[j] === LLOSA_KIND.TREE) return 10;
      return Infinity;
    };
    const res = dijkstra([t], costOf, DIRS4, (j) => comp[j] === 1);
    if (!res) continue;
    for (const j of pathTo(res.prev, res.goal)) {
      if (solid[j]) { solid[j] = 0; kind[j] = LLOSA_KIND.OPEN; }
    }
  }

  // ---- road path spawn -> town hall, signs along it (right-hand side)
  const roadCost = (j) => {
    if (solid[j]) return Infinity;
    return roadFlag[j] ? 1 : 2.5;
  };
  const route = dijkstra([spawnIdx], roadCost, DIRS8, (j) => j === doorOutIdx);
  const pathIdx = route ? pathTo(route.prev, route.goal) : [spawnIdx];
  const pathPts = pathIdx.map(cellXZ);
  pathPts.push([doorX, doorZ + 1]);  // inside the forecourt, in front of the door

  // Yaw convention: forward = (-sin yaw, -cos yaw).
  const yawOf = (fx, fz) => Math.atan2(-fx, -fz);
  const signs = [];
  {
    let total_len = 0;
    const seg = [];
    for (let k = 0; k < pathPts.length - 1; k++) {
      const [ax, az] = pathPts[k], [bx, bz] = pathPts[k + 1];
      const l = Math.hypot(bx - ax, bz - az);
      seg.push(l);
      total_len += l;
    }
    for (let target = SIGN_EVERY; target < total_len - 5; target += SIGN_EVERY) {
      let acc = 0;
      for (let k = 0; k < seg.length; k++) {
        if (acc + seg[k] >= target && seg[k] > 0) {
          const t = (target - acc) / seg[k];
          const [ax, az] = pathPts[k], [bx, bz] = pathPts[k + 1];
          const fx = (bx - ax) / seg[k], fz = (bz - az) / seg[k];
          const rx = -fz, rz = fx;   // right-hand side of the direction of travel
          signs.push({
            x: r1(ax + (bx - ax) * t + rx * SIGN_SIDE),
            z: r1(az + (bz - az) * t + rz * SIGN_SIDE),
            ry: Math.round(yawOf(fx, fz) * 1000) / 1000,
            text: 'AJUNTAMENT',
            kind: 'ayto',
          });
          break;
        }
        acc += seg[k];
      }
    }
  }

  // Street-name signs at open road ends (max 20).
  {
    const named = new Set();
    for (const r of roads) {
      if (signs.filter((s) => s.kind === 'street').length >= 20) break;
      if (named.has(r.n) || r.p.length < 2) continue;
      const end = r.p[r.p.length - 1], prevPt = r.p[r.p.length - 2];
      if (Math.abs(end[0]) > SQUARE - 10 || Math.abs(end[1]) > SQUARE - 10) continue;
      named.add(r.n);
      const fx = end[0] - prevPt[0], fz = end[1] - prevPt[1];
      const l = Math.hypot(fx, fz) || 1;
      signs.push({
        x: r1(end[0] + (-fz / l) * SIGN_SIDE), z: r1(end[1] + (fx / l) * SIGN_SIDE),
        ry: Math.round(yawOf(fx / l, fz / l) * 1000) / 1000, text: r.n, kind: 'street',
      });
    }
  }

  // ---- buildings and trees as merged boxes
  const visited = new Uint8Array(total);
  const mergeRects = (want) => {
    const rects = [];
    visited.fill(0);
    for (let gz = -HALF; gz < HALF; gz++) {
      for (let gx = -HALF; gx < HALF; gx++) {
        const i = idx(gx, gz);
        if (visited[i] || kind[i] !== want) continue;
        let gx1 = gx;
        while (gx1 + 1 < HALF && !visited[idx(gx1 + 1, gz)] && kind[idx(gx1 + 1, gz)] === want) gx1++;
        let gz1 = gz;
        for (;;) {
          if (gz1 + 1 >= HALF) break;
          let ok = true;
          for (let k = gx; k <= gx1; k++) {
            const j = idx(k, gz1 + 1);
            if (visited[j] || kind[j] !== want) { ok = false; break; }
          }
          if (!ok) break;
          gz1++;
        }
        for (let a = gx; a <= gx1; a++) for (let b = gz; b <= gz1; b++) visited[idx(a, b)] = 1;
        rects.push({ gx0: gx, gz0: gz, gx1, gz1 });
      }
    }
    return rects;
  };

  const buildings = [];
  for (const r of mergeRects(LLOSA_KIND.BUILDING)) {
    const w = (r.gx1 - r.gx0 + 1) * CELL, d = (r.gz1 - r.gz0 + 1) * CELL;
    const h = rand01(LLOSA_SEED, r.gx0, r.gz0, SALT_HEIGHT);
    const pick = rand01(LLOSA_SEED, r.gx0, r.gz0, SALT_COLOR);
    const isBlock = w * d >= 150;
    buildings.push({
      x: r1(r.gx0 * CELL + w / 2), z: r1(r.gz0 * CELL + d / 2), w: r1(w), d: r1(d),
      h: r1(5 + Math.floor(h * 10)), ry: 0,
      kind: isBlock ? 'block' : 'house',
      color: isBlock ? BLOCK_COLOR : HOUSE_COLORS[Math.floor(pick * HOUSE_COLORS.length)],
      roof: isBlock ? BLOCK_ROOF : ROOF_COLORS[Math.floor(pick * ROOF_COLORS.length)],
    });
  }
  for (const r of mergeRects(LLOSA_KIND.POOL)) {
    const w = (r.gx1 - r.gx0 + 1) * CELL, d = (r.gz1 - r.gz0 + 1) * CELL;
    buildings.push({
      x: r1(r.gx0 * CELL + w / 2), z: r1(r.gz0 * CELL + d / 2), w: r1(w), d: r1(d),
      h: 1, ry: 0, kind: 'pool', color: POOL_COLOR, roof: POOL_COLOR,
    });
  }

  const trees = [];
  for (let gz = -HALF; gz < HALF; gz++) {
    for (let gx = -HALF; gx < HALF; gx++) {
      if (kind[idx(gx, gz)] !== LLOSA_KIND.TREE) continue;
      trees.push({
        x: r1(centre(gx)), z: r1(centre(gz)),
        s: Math.round((0.8 + rand01(LLOSA_SEED, gx, gz, SALT_TSIZE) * 0.6) * 100) / 100,
      });
    }
  }

  // ---- roads, plazas for the info (clipped to the square)
  const outRoads = [];
  for (const r of roads) {
    let cur = null;
    for (let k = 0; k < r.p.length - 1; k++) {
      const c = clipSeg(r.p[k][0], r.p[k][1], r.p[k + 1][0], r.p[k + 1][1]);
      if (!c) { cur = null; continue; }
      if (!cur) { cur = { n: r.n, c: r.c, width: r.width, p: [[r1(c[0]), r1(c[1])]] }; outRoads.push(cur); }
      cur.p.push([r1(c[2]), r1(c[3])]);
      if (c[2] !== r.p[k + 1][0] || c[3] !== r.p[k + 1][1]) cur = null;
    }
  }
  const plazas = [];
  for (const poi of data.pois) {
    if (poi.c === 'place' && poi.poly) plazas.push({ n: poi.n, poly: poi.poly.map(([x, z]) => [r1(x), r1(z)]) });
  }
  for (const r of data.roads) {
    if (r.closed) plazas.push({ n: r.n, poly: r.p.map(([x, z]) => [r1(x), r1(z)]) });
  }

  const info = {
    size: SQUARE,
    spawn: { x: r1(spawnX), z: r1(spawnZ), yaw: 0 },
    lever: { x: r1(leverX), z: r1(leverZ), ry: 0 },
    townHall: { x: TH.x, z: TH.z, w: TH.w, d: TH.d, h: TH.h, doorX, doorZ, ry: 0 },
    certificate: { x: CERT.x, z: CERT.z },
    roads: outRoads,
    plazas,
    buildings,
    trees,
    signs,
    route: pathPts.filter((_, k) => k % 2 === 0 || k === pathPts.length - 1).map(([x, z]) => [r1(x), r1(z)]),
  };
  if (pathPts.length > 1) {
    const [ax, az] = pathPts[0], [bx, bz] = pathPts[1];
    const l = Math.hypot(bx - ax, bz - az) || 1;
    info.spawn.yaw = Math.round(yawOf((bx - ax) / l, (bz - az) / l) * 1000) / 1000;
  }

  return { N, HALF, total, solid, kind, idx, inGrid, centre, cellOfPoint, spawnIdx, info, reachable4 };
}

// ---- world -------------------------------------------------------------

export function createLlosaWorld(cfg = CFG) {
  const CELL = cfg.CELL;
  const CH = cfg.CHUNK_CELLS;
  const WALL_H = cfg.WALL_H;
  const LOS_Y = 1.2;
  const RAY_MAX_STEPS = 100000;
  const L = buildLayout(CELL);
  const { N, HALF, solid, kind, idx, inGrid, spawnIdx, reachable4 } = L;

  const cellCenter = (g) => (g + 0.5) * CELL;
  const cellOf = (x) => Math.floor(x / CELL);
  const chunkOf = (x) => Math.floor(x / (CELL * CH));

  function isSolidCell(gx, gz) {
    if (!inGrid(gx, gz)) return true;
    return solid[idx(gx, gz)] === 1;
  }

  const isSolidAt = (x, z) => isSolidCell(cellOf(x), cellOf(z));

  function kindAt(x, z) {
    const gx = cellOf(x), gz = cellOf(z);
    if (!inGrid(gx, gz)) return LLOSA_KIND.BOUNDARY;
    return kind[idx(gx, gz)];
  }

  // ---- chunk data (no lights, cables or other chunk entities here) --------
  const getChunkData = () => ({ solids: [], lights: [], cables: [] });
  const getCableById = () => null;
  const getCablesNear = () => [];

  // ---- collision ----------------------------------------------------------

  function collideCircle(x, z, r) {
    for (let it = 0; it < 2; it++) {
      const gx0 = cellOf(x);
      const gz0 = cellOf(z);
      for (let dgx = -1; dgx <= 1; dgx++) {
        for (let dgz = -1; dgz <= 1; dgz++) {
          const gx = gx0 + dgx;
          const gz = gz0 + dgz;
          if (!isSolidCell(gx, gz)) continue;
          const minX = gx * CELL, maxX = minX + CELL;
          const minZ = gz * CELL, maxZ = minZ + CELL;
          const nearX = clamp(x, minX, maxX);
          const nearZ = clamp(z, minZ, maxZ);
          const ddx = x - nearX;
          const ddz = z - nearZ;
          const d2 = ddx * ddx + ddz * ddz;
          if (d2 >= r * r) continue;
          if (d2 > 1e-12) {
            const d = Math.sqrt(d2);
            const k = (r - d) / d;
            x += ddx * k;
            z += ddz * k;
          } else {
            const left = x - minX, right = maxX - x;
            const down = z - minZ, up = maxZ - z;
            const m = Math.min(left, right, down, up);
            if (m === left) x = minX - r;
            else if (m === right) x = maxX + r;
            else if (m === down) z = minZ - r;
            else z = maxZ + r;
          }
        }
      }
    }
    return { x, z };
  }

  function moveCircle(x, z, dx, dz, r) {
    const len = Math.hypot(dx, dz);
    const n = r > 0 && len > r ? Math.ceil(len / r) : 1;
    const sx = dx / n;
    const sz = dz / n;
    let cx = x;
    let cz = z;
    for (let i = 0; i < n; i++) {
      cx += sx;
      ({ x: cx, z: cz } = collideCircle(cx, cz, r));
      cz += sz;
      ({ x: cx, z: cz } = collideCircle(cx, cz, r));
    }
    return { x: cx, z: cz };
  }

  // ---- raycast / LOS ------------------------------------------------------

  function raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    const miss = { hit: false, dist: Infinity, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, kind: null };
    const len = Math.hypot(dx, dy, dz);
    if (!(len > 0)) return miss;
    dx /= len;
    dy /= len;
    dz /= len;

    if (isSolidAt(ox, oz)) {
      let nx = 0, ny = 0, nz = 0;
      if (Math.abs(dx) >= Math.abs(dz) && dx !== 0) nx = -Math.sign(dx);
      else if (dz !== 0) nz = -Math.sign(dz);
      else ny = -Math.sign(dy);
      return { hit: true, dist: 0, x: ox, y: oy, z: oz, nx, ny, nz, kind: 'wall' };
    }

    let tPlane = Infinity;
    let planeKind = null;
    let planeNy = 0;
    if (dy < 0) {
      const t = (0 - oy) / dy;
      if (t >= 0) { tPlane = t; planeKind = 'floor'; planeNy = 1; }
    } else if (dy > 0) {
      const t = (WALL_H - oy) / dy;
      if (t >= 0) { tPlane = t; planeKind = 'ceiling'; planeNy = -1; }
    }

    const limit = Math.min(maxDist, tPlane);

    let gx = cellOf(ox);
    let gz = cellOf(oz);
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    const tDeltaX = stepX ? CELL / Math.abs(dx) : Infinity;
    const tDeltaZ = stepZ ? CELL / Math.abs(dz) : Infinity;
    let tMaxX = stepX > 0 ? ((gx + 1) * CELL - ox) / dx
      : stepX < 0 ? (gx * CELL - ox) / dx : Infinity;
    let tMaxZ = stepZ > 0 ? ((gz + 1) * CELL - oz) / dz
      : stepZ < 0 ? (gz * CELL - oz) / dz : Infinity;

    let wallT = null;
    let wallNx = 0, wallNz = 0;
    for (let iter = 0; iter < RAY_MAX_STEPS; iter++) {
      const axisX = tMaxX < tMaxZ;
      const tEnter = axisX ? tMaxX : tMaxZ;
      if (tEnter === Infinity || tEnter > limit) break;
      if (axisX) { gx += stepX; tMaxX += tDeltaX; }
      else { gz += stepZ; tMaxZ += tDeltaZ; }
      if (isSolidCell(gx, gz)) {
        wallT = tEnter;
        if (axisX) wallNx = -stepX;
        else wallNz = -stepZ;
        break;
      }
    }

    if (wallT !== null) {
      const t = wallT;
      return {
        hit: true, dist: t,
        x: ox + dx * t, y: oy + dy * t, z: oz + dz * t,
        nx: wallNx, ny: 0, nz: wallNz, kind: 'wall',
      };
    }
    if (planeKind !== null && tPlane <= maxDist) {
      const t = tPlane;
      return {
        hit: true, dist: t,
        x: ox + dx * t, y: oy + dy * t, z: oz + dz * t,
        nx: 0, ny: planeNy, nz: 0, kind: planeKind,
      };
    }
    return miss;
  }

  function lineOfSight(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (!(len > 0)) return true;
    const h = raycast(ax, ay, az, dx, dy, dz, len);
    return !h.hit || h.dist >= len - 0.05;
  }

  // ---- spawning -----------------------------------------------------------

  function findSpawnPoint(rng, cx, cz, minD, maxD, opts = {}) {
    const tries = opts.tries ?? 40;
    const avoid = opts.avoid ?? [];
    const req = opts.requireLOSFrom ?? null;
    const behind = opts.behindDir ?? null;
    const dist2 = (ax, az, bx, bz) => Math.hypot(bx - ax, bz - az);

    const attempt = (useExtra) => {
      for (let i = 0; i < tries; i++) {
        const ang = rng() * Math.PI * 2;
        const d = minD + rng() * (maxD - minD);
        const gx = cellOf(cx + Math.cos(ang) * d);
        const gz = cellOf(cz + Math.sin(ang) * d);
        const px = cellCenter(gx);
        const pz = cellCenter(gz);
        const dist = dist2(cx, cz, px, pz);
        if (dist < minD || dist > maxD) continue;
        if (
          isSolidCell(gx, gz) || isSolidCell(gx + 1, gz) || isSolidCell(gx - 1, gz) ||
          isSolidCell(gx, gz + 1) || isSolidCell(gx, gz - 1)
        ) continue;
        if (avoid.some((a) => dist2(px, pz, a.x, a.z) <= (a.r ?? 0))) continue;
        if (useExtra && behind) {
          const dot = (px - cx) * behind.x + (pz - cz) * behind.z;
          if (dot >= 0) continue;
        }
        if (useExtra && req && !lineOfSight(req.x, LOS_Y, req.z, px, LOS_Y, pz)) continue;
        return { x: px, z: pz };
      }
      return null;
    };

    const first = attempt(true);
    if (first) return first;
    if (behind || req) return attempt(false);
    return null;
  }

  // n distinct open cells, nearest to the spawn first (BFS order).
  function spawnPointsAroundOrigin(n) {
    const want = Math.max(0, Math.floor(n));
    if (want === 0) return [];
    const { order } = reachable4(spawnIdx);
    const out = [];
    for (const i of order) {
      if (out.length >= want) break;
      const gx = Math.floor(i / N) - HALF, gz = (i % N) - HALF;
      out.push({ x: cellCenter(gx), z: cellCenter(gz) });
    }
    return out;
  }

  // BFS over open cells between two points (4-connected).
  function isOpenBFS(ax, az, bx, bz) {
    const ga = cellOf(ax), gza = cellOf(az), gb = cellOf(bx), gzb = cellOf(bz);
    if (!inGrid(ga, gza) || !inGrid(gb, gzb)) return false;
    const a = idx(ga, gza), b = idx(gb, gzb);
    if (solid[a] || solid[b]) return false;
    return reachable4(a).seen[b] === 1;
  }

  const info = L.info;

  return {
    seed: LLOSA_SEED,
    dim: 'llosa',
    info,
    findWallSpot: () => null,
    isSolidCell,
    isSolidAt,
    kindAt,
    cellOf,
    cellCenter,
    collideCircle,
    moveCircle,
    raycast,
    lineOfSight,
    findSpawnPoint,
    chunkOf,
    getChunkData,
    getCableById,
    getCablesNear,
    spawnPointsAroundOrigin,
    isOpenBFS,
  };
}
