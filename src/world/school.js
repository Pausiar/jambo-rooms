// Instituto zones inside the infinite backrooms (PLAN4 A4). Pure: no three, no DOM.
//
// The map is cut into SCHOOL_REGION_M-metre squares (48x48 cells, a multiple of the 6-cell
// room block and of the 16-cell chunk). Some regions are school regions. Inside them the
// walls are school walls (every wall segment has exactly one door opening) and every 6x6-cell
// block is a CLASSROOM, a LOCKER ROOM or plain. Everything is derived from integer hashes of
// (seed, cell or block), so every peer builds the same school.
import { CFG } from '../config.js';
import { rand01 } from '../util/rng.js';
import { mod } from '../util/math.js';

export const SCHOOL_REGION_M = 96;
export const SCHOOL_PROB = 0.35;
export const SCHOOL_NEAR_ORIGIN_M = 40;   // regions whose square is this close to (0,0) are never school
export const CLASSROOM_PROB = 0.4;
export const LOCKER_PROB = 0.25;          // cumulative band after CLASSROOM_PROB
export const KIND = Object.freeze({ OPEN: 0, WALL: 1, DESK: 2, TEACHER: 3, LOCKER: 4 });

// Salts (distinct from mapgen's 1..15).
const S_REGION = 101, S_BLOCK = 102, S_VDOOR = 103, S_VDOORW = 104;
const S_HDOOR = 105, S_HDOORW = 106, S_FRONT = 107, S_TEACH = 108, S_BOARD = 109;
const S_VEXIST = 110, S_HEXIST = 111;

const P_EXPECTED = 6;
const LAYOUT_CACHE_MAX = 4096;
const CARDINAL = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // N, E, S, W (+z is south, -z north)
const NEIGH = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];

// Game yaw whose forward (-sin yaw, -cos yaw) is the direction (dx, dz).
export function yawOf(dx, dz) {
  return Math.atan2(-dx, -dz);
}

// Interior frame: `a` runs along the wall of side `f`, `b` is the depth from that wall (1 = next to it).
function frameToUV(f, a, b) {
  switch (f) {
    case 0: return [a, b];
    case 2: return [a, 6 - b];
    case 3: return [b, a];
    default: return [6 - b, a]; // 1 = E
  }
}

// Interior cell (u,v) next to the border of side s at along index a (1..5).
function entranceUV(s, a) {
  if (s === 0) return [a, 1];
  if (s === 2) return [a, 5];
  if (s === 3) return [1, a];
  return [5, a];
}

export function createSchool(seed, cfg = CFG) {
  seed = seed >>> 0;
  const CELL = cfg.CELL;
  const P = cfg.ROOM_PERIOD;
  if (P !== P_EXPECTED) throw new Error('school: ROOM_PERIOD must be 6');
  const REGION_CELLS = Math.round(SCHOOL_REGION_M / CELL);
  if (REGION_CELLS % P !== 0) throw new Error('school: region must be a multiple of the room block');

  const layoutCache = new Map();
  const key2 = (a, b) => (a + 0x8000) * 0x10000 + (b + 0x8000); // numeric key, |a|,|b| < 32768

  // ---- regions ---------------------------------------------------------

  function isSchoolRegion(rx, rz) {
    const x0 = rx * SCHOOL_REGION_M, x1 = x0 + SCHOOL_REGION_M;
    const z0 = rz * SCHOOL_REGION_M, z1 = z0 + SCHOOL_REGION_M;
    const dx = x0 > 0 ? x0 : x1 < 0 ? -x1 : 0;
    const dz = z0 > 0 ? z0 : z1 < 0 ? -z1 : 0;
    if (Math.hypot(dx, dz) <= SCHOOL_NEAR_ORIGIN_M) return false;
    return rand01(seed, rx, rz, S_REGION) < SCHOOL_PROB;
  }

  const regionOfCell = (g) => Math.floor(g / REGION_CELLS);
  const isSchoolCell = (gx, gz) => isSchoolRegion(regionOfCell(gx), regionOfCell(gz));
  const cellOf = (x) => Math.floor(x / CELL);
  const schoolZone = (x, z) => isSchoolCell(cellOf(x), cellOf(z));
  const isSchoolChunk = (cx, cz, CH) => isSchoolCell(cx * CH, cz * CH);

  // ---- walls -----------------------------------------------------------

  // Opening of one school wall segment, as an inclusive along-range [a0, a1] of interior cells.
  // Like the legacy wall grid, a segment is open all along 35% of the time, otherwise it is a wall
  // with a 1- or 2-cell door.
  function doorRange(vertical, line, seg) {
    const sE = vertical ? S_VEXIST : S_HEXIST;
    if (!(rand01(seed, line, seg, sE) < 0.65)) return [1, 5];
    const sA = vertical ? S_VDOOR : S_HDOOR;
    const sB = vertical ? S_VDOORW : S_HDOORW;
    const a0 = 1 + Math.floor(rand01(seed, line, seg, sA) * 4);
    const w = rand01(seed, line, seg, sB) < 0.5 ? 1 : 2;
    return [a0, a0 + w - 1];
  }

  // Cell kind for a wall-grid cell (px==0 or pz==0) of a school region.
  function wallCellKind(gx, gz, px, pz) {
    if (px === 0 && pz === 0) return KIND.WALL;
    if (px === 0) {
      const [a0, a1] = doorRange(true, gx, Math.floor(gz / P));
      return pz >= a0 && pz <= a1 ? KIND.OPEN : KIND.WALL;
    }
    const [a0, a1] = doorRange(false, gz, Math.floor(gx / P));
    return px >= a0 && px <= a1 ? KIND.OPEN : KIND.WALL;
  }

  // ---- block layouts ---------------------------------------------------

  function buildLayout(bx, bz) {
    const h = rand01(seed, bx, bz, S_BLOCK);
    const type = h < CLASSROOM_PROB ? 'classroom' : h < CLASSROOM_PROB + LOCKER_PROB ? 'locker' : 'plain';
    const kinds = new Uint8Array(P * P); // index v*P+u, interior cells only
    const layout = { type, bx, bz, kinds, props: [], classroom: null, doors: [] };
    if (type === 'plain') return layout;

    const cellX = (u) => (bx * P + u + 0.5) * CELL;
    const cellZ = (v) => (bz * P + v + 0.5) * CELL;
    const cellCentre = (u, v) => [cellX(u), cellZ(v)];

    // The four borders, with the same door rule the wall grid uses.
    const sides = [
      { s: 0, vertical: false, line: bz * P, seg: bx },
      { s: 1, vertical: true, line: (bx + 1) * P, seg: bz },
      { s: 2, vertical: false, line: (bz + 1) * P, seg: bx },
      { s: 3, vertical: true, line: bx * P, seg: bz },
    ];
    // Only borders owned by this school region get school doors. A border on a region edge
    // belongs to the neighbouring cells' region and keeps the legacy wall rule; west and north
    // borders always belong to this block, so every classroom has at least two doors.
    const borderCell = [[bx * P + 1, bz * P], [(bx + 1) * P, bz * P + 1], [bx * P + 1, (bz + 1) * P], [bx * P, bz * P + 1]];
    const E = new Set();
    for (const sd of sides) {
      if (!isSchoolCell(...borderCell[sd.s])) continue;
      const [a0, a1] = doorRange(sd.vertical, sd.line, sd.seg);
      layout.doors.push({ side: sd.s, a0, a1 });
      for (let a = a0; a <= a1; a++) {
        const [u, v] = entranceUV(sd.s, a);
        E.add(u * P + v);
      }
    }
    // Clear zone: entrances and their interior neighbours stay free of furniture.
    const Z = new Set();
    for (const k of E) {
      const u = Math.floor(k / P), v = k % P;
      for (const [du, dv] of NEIGH) {
        const nu = u + du, nv = v + dv;
        if (nu >= 1 && nu <= 5 && nv >= 1 && nv <= 5) Z.add(nu * P + nv);
      }
    }
    const free = (u, v) => !Z.has(u * P + v);

    if (type === 'locker') {
      // Lockers along the north and south walls (rows 1 and 5), except in the clear zone.
      for (let u = 1; u <= 5; u++) {
        for (const v of [1, 5]) {
          if (!free(u, v)) continue;
          kinds[v * P + u] = KIND.LOCKER;
          const [x, z] = cellCentre(u, v);
          layout.props.push({ type: 'locker', x, z, ry: yawOf(0, v === 1 ? 1 : -1) });
        }
      }
      return layout;
    }

    // Classroom. Front wall f holds the door the teacher sits by; the board is on the back wall.
    const f = Math.floor(rand01(seed, bx, bz, S_FRONT) * 4);
    const back = (f + 2) % 4;
    const [dx, dz] = CARDINAL[back];           // students face this way (the board)
    const ry = yawOf(dx, dz);
    const frameCell = (a, b) => frameToUV(f, a, b);

    // Student desks: depth rows 2 and 4, along columns 1, 3, 5. Chairs on the front side.
    const deskCells = [];
    for (const b of [2, 4]) {
      for (const a of [1, 3, 5]) {
        const [u, v] = frameCell(a, b);
        if (!free(u, v)) continue;
        kinds[v * P + u] = KIND.DESK;
        const [x, z] = cellCentre(u, v);
        layout.props.push({ type: 'desk', x, z, ry });
        deskCells.push([a, b]);
      }
    }

    // Teacher desk: two cells in the front row (depth 1), not touching any entrance.
    let teacher = null;
    const tStart = Math.floor(rand01(seed, bx, bz, S_TEACH) * 4);
    for (let i = 0; i < 4 && !teacher; i++) {
      const a = 1 + ((tStart + i) % 4);
      const c1 = frameCell(a, 1), c2 = frameCell(a + 1, 1);
      if (!free(...c1) || !free(...c2)) continue;
      kinds[c1[1] * P + c1[0]] = KIND.TEACHER;
      kinds[c2[1] * P + c2[0]] = KIND.TEACHER;
      const [x1, z1] = cellCentre(...c1);
      const [x2, z2] = cellCentre(...c2);
      teacher = { x: (x1 + x2) / 2, z: (z1 + z2) / 2, ry, len: 2 };
    }
    // Fallbacks keep the entrances open: a single cell next to the front row, then any interior
    // cell that is not an entrance. Every classroom has a teacher (levels.js relies on it).
    const notEntrance = (u, v) => !E.has(u * P + v) && kinds[v * P + u] === KIND.OPEN;
    for (let b = 1; b <= 5 && !teacher; b++) {
      for (let a = 1; a <= 5 && !teacher; a++) {
        const c = frameCell(a, b);
        if (!(b === 1 ? free(...c) : notEntrance(...c))) continue;
        kinds[c[1] * P + c[0]] = KIND.TEACHER;
        const [x, z] = cellCentre(...c);
        teacher = { x, z, ry, len: 1 };
      }
    }
    if (teacher) layout.props.push({ type: 'teacher', x: teacher.x, z: teacher.z, ry, len: teacher.len });

    // Chairs: one per desk, on the front side, unless the cell is taken or in the clear zone.
    const chairs = [];
    for (const [a, b] of deskCells) {
      const [u, v] = frameCell(a, b - 1);
      if (!free(u, v) || kinds[v * P + u] !== KIND.OPEN) continue;
      const [x, z] = cellCentre(u, v);
      chairs.push({ x, z, ry });
      layout.props.push({ type: 'chair', x, z, ry });
    }

    // Board: centred on the back wall, in a cell of that wall that is not a door.
    const backRange = layout.doors.find((d) => d.side === back);
    const boardOrder = [3, 2, 4, 1, 5];
    const bStart = Math.floor(rand01(seed, bx, bz, S_BOARD) * boardOrder.length);
    let boardA = boardOrder[bStart];
    for (let i = 0; i < boardOrder.length; i++) {
      const a = boardOrder[(bStart + i) % boardOrder.length];
      if (!backRange || !(a >= backRange.a0 && a <= backRange.a1)) { boardA = a; break; }
    }
    const [bu, bv] = frameCell(boardA, 5);
    const [bcx, bcz] = cellCentre(bu, bv);
    const board = {
      x: bcx + dx * (CELL / 2 - 0.05),
      z: bcz + dz * (CELL / 2 - 0.05),
      ry: yawOf(-dx, -dz), // the board faces the room
    };
    layout.props.push({ type: 'board', x: board.x, z: board.z, ry: board.ry });

    const doorCells = layout.doors.map((d) => {
      const out = [];
      for (let a = d.a0; a <= d.a1; a++) {
        const [u, v] = entranceUV(d.side, a);
        const [x, z] = cellCentre(u, v);
        out.push({ x, z, side: d.side });
      }
      return out;
    }).flat();

    layout.classroom = {
      id: 'cl_' + bx + '_' + bz,
      bx, bz,
      x0: (bx * P + 1) * CELL, z0: (bz * P + 1) * CELL,
      x1: (bx * P + P) * CELL, z1: (bz * P + P) * CELL,
      teacher: teacher ? { x: teacher.x, z: teacher.z, ry: teacher.ry, len: teacher.len } : null,
      desks: layout.props.filter((p) => p.type === 'desk').map((p) => ({ x: p.x, z: p.z, ry: p.ry })),
      chairs,
      board,
      doors: doorCells,
    };
    return layout;
  }

  function layoutAt(bx, bz) {
    const key = key2(bx, bz);
    const hit = layoutCache.get(key);
    if (hit) return hit;
    const layout = buildLayout(bx, bz);
    if (layoutCache.size >= LAYOUT_CACHE_MAX) layoutCache.delete(layoutCache.keys().next().value);
    layoutCache.set(key, layout);
    return layout;
  }

  // ---- queries ---------------------------------------------------------

  // Cell kind inside a school region: KIND.OPEN/WALL/DESK/TEACHER/LOCKER. -1 outside school regions.
  function cellKind(gx, gz) {
    if (!isSchoolCell(gx, gz)) return -1;
    const px = mod(gx, P);
    const pz = mod(gz, P);
    if (px === 0 || pz === 0) return wallCellKind(gx, gz, px, pz);
    return layoutAt(Math.floor(gx / P), Math.floor(gz / P)).kinds[pz * P + px];
  }

  function classroomAt(x, z) {
    const bx = Math.floor(x / (CELL * P));
    const bz = Math.floor(z / (CELL * P));
    if (!isSchoolCell(bx * P, bz * P)) return null;
    const L = layoutAt(bx, bz);
    return L.classroom;
  }

  function blockKindAt(x, z) {
    const bx = Math.floor(x / (CELL * P));
    const bz = Math.floor(z / (CELL * P));
    if (!isSchoolCell(bx * P, bz * P)) return null;
    return layoutAt(bx, bz).type;
  }

  // Props whose position lies inside chunk (cx, cz) of CH cells per side.
  function chunkProps(cx, cz, CH) {
    if (!isSchoolChunk(cx, cz, CH)) return [];
    const out = [];
    const g0 = cx * CH;
    const bx0 = Math.floor(g0 / P), bx1 = Math.floor((g0 + CH - 1) / P);
    const bz0 = Math.floor((cz * CH) / P), bz1 = Math.floor((cz * CH + CH - 1) / P);
    for (let bx = bx0; bx <= bx1; bx++) {
      for (let bz = bz0; bz <= bz1; bz++) {
        const L = layoutAt(bx, bz);
        for (const p of L.props) {
          if (Math.floor(p.x / (CELL * CH)) === cx && Math.floor(p.z / (CELL * CH)) === cz) out.push(p);
        }
      }
    }
    return out;
  }

  return {
    seed,
    isSchoolRegion,
    isSchoolCell,
    schoolZone,
    isSchoolChunk,
    cellKind,
    layoutAt,
    classroomAt,
    blockKindAt,
    chunkProps,
  };
}

// Module-level convenience wrappers (pure, cached per seed/cfg).
const instances = [];
export function schoolFor(seed, cfg = CFG) {
  seed = seed >>> 0;
  for (const it of instances) if (it.seed === seed && it.cfg === cfg) return it.school;
  const school = createSchool(seed, cfg);
  instances.push({ seed, cfg, school });
  if (instances.length > 4) instances.shift();
  return school;
}

export function schoolZone(seed, x, z, cfg = CFG) {
  return schoolFor(seed, cfg).schoolZone(x, z);
}

export function classroomAt(seed, cfg, x, z) {
  return schoolFor(seed, cfg).classroomAt(x, z);
}
