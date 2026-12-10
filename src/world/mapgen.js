// Pure procedural world: solid cells, lights, cables, collision, raycast and
// spawn helpers. Everything is derived from integer hashes of (seed, cell),
// so every peer generates the same world. No three/DOM dependencies.
import { CFG } from '../config.js';
import { hash32, rand01 } from '../util/rng.js';
import { clamp, mod, dist2D } from '../util/math.js';
import { createSchool, KIND } from './school.js';

// Hash salts. Each purpose gets its own constant so draws never correlate.
const S_HALL = 1;
const S_VW = 2, S_VD = 3, S_VDW = 4;     // vertical wall lines (constant gx)
const S_HW = 5, S_HD = 6, S_HDW = 7;     // horizontal wall lines (constant gz)
const S_PIL = 8;
const S_FLK = 9, S_BRK = 10;
const S_CAB = 11, S_CAB2 = 12, S_CABX = 13, S_CABZ = 14;
const S_SPAWN = 15;

const SOLID_CACHE_MAX = 50000;
const CHUNK_CACHE_MAX = 1024;
const RAY_MAX_STEPS = 100000;
const LOS_Y = 1.2;

export function createWorld(seed, cfg = CFG) {
  seed = seed >>> 0;
  const CELL = cfg.CELL;
  const CH = cfg.CHUNK_CELLS;
  const WALL_H = cfg.WALL_H;
  const P = cfg.ROOM_PERIOD;
  const H = cfg.HALL_REGION;
  const SAFE = cfg.SAFE_RADIUS_CELLS;
  const CABLE_CHANCE = cfg.CABLE.CHANCE_PER_CHUNK;
  const CABLE_CHANCE2 = cfg.CABLE.CHANCE_SECOND;
  const school = createSchool(seed, cfg);

  const solidCache = new Map();
  const chunkCache = new Map();

  const cellCenter = (g) => (g + 0.5) * CELL;
  const cellOf = (x) => Math.floor(x / CELL);
  const chunkOf = (x) => Math.floor(x / (CELL * CH));

  // ---- cell generation -------------------------------------------------

  // Shared rule for a wall line: `line` is the constant coordinate,
  // `seg` the segment index along the line, `along` the position inside the segment.
  function wallSegment(line, seg, along, sExists, sDoor, sDoorW) {
    if (!(rand01(seed, line, seg, sExists) < 0.65)) return false;
    const door0 = 1 + Math.floor(rand01(seed, line, seg, sDoor) * 4);
    const w = rand01(seed, line, seg, sDoorW) < 0.5 ? 1 : 2;
    return !(along >= door0 && along < door0 + w);
  }

  function computeSolid(gx, gz) {
    if (Math.abs(gx) <= SAFE && Math.abs(gz) <= SAFE) return false;
    const sk = school.cellKind(gx, gz);
    if (sk >= 0) return sk !== KIND.OPEN;
    if (rand01(seed, Math.floor(gx / H), Math.floor(gz / H), S_HALL) < 0.15) {
      return mod(gx, 4) === 0 && mod(gz, 4) === 0;
    }
    const px = mod(gx, P);
    const pz = mod(gz, P);
    if (px === 0 && pz === 0) return true;
    if (px === 0) return wallSegment(gx, Math.floor(gz / P), pz, S_VW, S_VD, S_VDW);
    if (pz === 0) return wallSegment(gz, Math.floor(gx / P), px, S_HW, S_HD, S_HDW);
    return rand01(seed, gx, gz, S_PIL) < 0.02;
  }

  function isSolidCell(gx, gz) {
    const key = gx + ',' + gz;
    let v = solidCache.get(key);
    if (v !== undefined) {
      // LRU refresh.
      solidCache.delete(key);
      solidCache.set(key, v);
      return v;
    }
    v = computeSolid(gx, gz);
    if (solidCache.size >= SOLID_CACHE_MAX) solidCache.delete(solidCache.keys().next().value);
    solidCache.set(key, v);
    return v;
  }

  const isSolidAt = (x, z) => isSolidCell(cellOf(x), cellOf(z));

  // ---- chunk data ------------------------------------------------------

  function getChunkData(cx, cz) {
    const key = cx + ',' + cz;
    const hit = chunkCache.get(key);
    if (hit) return hit;

    const g0x = cx * CH;
    const g0z = cz * CH;
    const solids = [];
    const lights = [];
    const cables = [];
    const inSchool = school.isSchoolChunk(cx, cz, CH);

    for (let i = 0; i < CH; i++) {
      for (let j = 0; j < CH; j++) {
        const gx = g0x + i;
        const gz = g0z + j;
        if (isSolidCell(gx, gz)) {
          solids.push(inSchool ? { gx, gz, k: cellKind(gx, gz) } : { gx, gz, k: KIND.WALL });
          continue;
        }
        if (mod(gx, 3) === 1 && mod(gz, 3) === 1) {
          lights.push({
            x: cellCenter(gx),
            z: cellCenter(gz),
            flicker: rand01(seed, gx, gz, S_FLK) < 0.1,
            broken: rand01(seed, gx, gz, S_BRK) < 0.03,
          });
        }
      }
    }

    const addCable = (k) => {
      for (let t = 0; t < 10; t++) {
        const lx = Math.floor(rand01(seed, cx * 4 + k, cz * 16 + t, S_CABX) * CH);
        const lz = Math.floor(rand01(seed, cx * 4 + k, cz * 16 + t, S_CABZ) * CH);
        const gx = g0x + lx;
        const gz = g0z + lz;
        if (isSolidCell(gx, gz)) continue;
        const id = 'cb_' + gx + '_' + gz;
        if (cables.some((c) => c.id === id)) continue;
        cables.push({ id, x: cellCenter(gx), z: cellCenter(gz) });
        return;
      }
    };
    if (rand01(seed, cx, cz, S_CAB) < CABLE_CHANCE) addCable(0);
    if (rand01(seed, cx, cz, S_CAB2) < CABLE_CHANCE2) addCable(1);

    const props = inSchool ? school.chunkProps(cx, cz, CH) : [];
    const data = { solids, lights, cables, props, school: inSchool };
    if (chunkCache.size >= CHUNK_CACHE_MAX) chunkCache.delete(chunkCache.keys().next().value);
    chunkCache.set(key, data);
    return data;
  }

  function getCableById(id) {
    if (typeof id !== 'string') return null;
    const m = /^cb_(-?\d+)_(-?\d+)$/.exec(id);
    if (!m) return null;
    const gx = Number(m[1]);
    const gz = Number(m[2]);
    const cx = Math.floor(gx / CH);
    const cz = Math.floor(gz / CH);
    const c = getChunkData(cx, cz).cables.find((cab) => cab.id === id);
    return c ? { id: c.id, x: c.x, z: c.z } : null;
  }

  function getCablesNear(x, z, r) {
    const out = [];
    const cx0 = chunkOf(x - r), cx1 = chunkOf(x + r);
    const cz0 = chunkOf(z - r), cz1 = chunkOf(z + r);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        for (const c of getChunkData(cx, cz).cables) {
          if (dist2D(x, z, c.x, c.z) <= r) out.push({ id: c.id, x: c.x, z: c.z });
        }
      }
    }
    return out;
  }

  // Cell kind for the renderer and the collision rules: KIND.OPEN/WALL/DESK/TEACHER/LOCKER.
  function cellKind(gx, gz) {
    const sk = school.cellKind(gx, gz);
    if (sk >= 0) return sk;
    return isSolidCell(gx, gz) ? KIND.WALL : KIND.OPEN;
  }

  // ---- collision -------------------------------------------------------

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
            // Centre is inside the box: leave through the nearest face.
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

  // ---- raycast / LOS ---------------------------------------------------

  function raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    const miss = { hit: false, dist: Infinity, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, kind: null };
    const len = Math.hypot(dx, dy, dz);
    if (!(len > 0)) return miss;
    dx /= len;
    dy /= len;
    dz /= len;

    if (isSolidAt(ox, oz)) {
      // Origin inside a solid cell: immediate hit at distance 0.
      let nx = 0, ny = 0, nz = 0;
      if (Math.abs(dx) >= Math.abs(dz) && dx !== 0) nx = -Math.sign(dx);
      else if (dz !== 0) nz = -Math.sign(dz);
      else ny = -Math.sign(dy);
      return { hit: true, dist: 0, x: ox, y: oy, z: oz, nx, ny, nz, kind: 'wall' };
    }

    // Horizontal planes.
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

    // 2D Amanatides-Woo DDA over cells.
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

  // ---- spawning --------------------------------------------------------

  function findSpawnPoint(rng, cx, cz, minD, maxD, opts = {}) {
    const tries = opts.tries ?? 40;
    const avoid = opts.avoid ?? [];
    const req = opts.requireLOSFrom ?? null;
    const behind = opts.behindDir ?? null;

    const attempt = (useExtra) => {
      for (let i = 0; i < tries; i++) {
        const ang = rng() * Math.PI * 2;
        const d = minD + rng() * (maxD - minD);
        const gx = cellOf(cx + Math.cos(ang) * d);
        const gz = cellOf(cz + Math.sin(ang) * d);
        const px = cellCenter(gx);
        const pz = cellCenter(gz);
        const dist = dist2D(cx, cz, px, pz);
        if (dist < minD || dist > maxD) continue;
        if (
          isSolidCell(gx, gz) || isSolidCell(gx + 1, gz) || isSolidCell(gx - 1, gz) ||
          isSolidCell(gx, gz + 1) || isSolidCell(gx, gz - 1)
        ) continue;
        if (avoid.some((a) => dist2D(px, pz, a.x, a.z) <= (a.r ?? 0))) continue;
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

  function spawnPointsAroundOrigin(n) {
    const cells = [];
    for (let gx = -SAFE; gx <= SAFE; gx++) {
      for (let gz = -SAFE; gz <= SAFE; gz++) {
        cells.push({ gx, gz, h: hash32(seed, gx, gz, S_SPAWN) });
      }
    }
    cells.sort((a, b) => a.h - b.h || a.gx - b.gx || a.gz - b.gz);
    const count = Math.max(0, Math.min(n, cells.length));
    return cells.slice(0, count).map((c) => ({ x: cellCenter(c.gx), z: cellCenter(c.gz) }));
  }

  // Wall-spot search (PLAN2 B.1). Finds a cell next to a wall face that has an
  // open corridor in front of it, and returns a point on that face.
  // `n` points from the wall into the open cell.
  function findWallSpot(rng, cx, cz, minD, maxD, opts = {}) {
    const tries = opts.tries ?? 60;
    const avoid = opts.avoid ?? [];
    const half = CELL / 2;
    const NORMALS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    for (let i = 0; i < tries; i++) {
      const ang = rng() * Math.PI * 2;
      const d = minD + rng() * (maxD - minD);
      const gx = cellOf(cx + Math.cos(ang) * d);
      const gz = cellOf(cz + Math.sin(ang) * d);
      const dist = dist2D(cx, cz, cellCenter(gx), cellCenter(gz));
      if (dist < minD || dist > maxD) continue;
      if (isSolidCell(gx, gz)) continue;

      const start = Math.floor(rng() * 4);
      for (let k = 0; k < 4; k++) {
        const [nx, nz] = NORMALS[(start + k) % 4];
        const sgx = gx - nx;
        const sgz = gz - nz;
        if (!isSolidCell(sgx, sgz)) continue;
        if (isSolidCell(gx + nx, gz + nz)) continue;
        // Tangent t = (nz, nx): both neighbours of the wall cell along it must be solid.
        const tx = nz;
        const tz = nx;
        if (!isSolidCell(sgx + tx, sgz + tz) || !isSolidCell(sgx - tx, sgz - tz)) continue;

        const x = cellCenter(gx) - nx * half + nx * 0.03;
        const z = cellCenter(gz) - nz * half + nz * 0.03;
        if (avoid.some((a) => dist2D(x, z, a.x, a.z) <= (a.r ?? 0))) continue;
        return { x, z, nx, nz, gx, gz };
      }
    }
    return null;
  }

  return {
    seed,
    KIND,
    findWallSpot,
    isSolidCell,
    isSolidAt,
    cellKind,
    isSchool: (x, z) => school.schoolZone(x, z),
    classroomAt: (x, z) => school.classroomAt(x, z),
    blockKindAt: (x, z) => school.blockKindAt(x, z),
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
  };
}
