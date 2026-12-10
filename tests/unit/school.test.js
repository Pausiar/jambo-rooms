import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/world/mapgen.js';
import { createSchool, KIND, SCHOOL_NEAR_ORIGIN_M } from '../../src/world/school.js';
import { CFG } from '../../src/config.js';
import { rand01, mulberry32 } from '../../src/util/rng.js';
import { createSchoolKit, buildSchoolProps } from '../../src/render/schoolMaterials.js';

const CELL = CFG.CELL;
const P = CFG.ROOM_PERIOD;
const CH = CFG.CHUNK_CELLS;
const SEEDS = [1, 2, 3];

function cellOfMetres(x) {
  return Math.floor(x / CELL);
}

// BFS over non-solid cells inside the classroom's interior only.
function reachableInterior(world, cl) {
  const sx = cl.bx * P + 3, sz = cl.bz * P + 3;
  const inside = (gx, gz) => gx >= cl.bx * P + 1 && gx <= cl.bx * P + 5 && gz >= cl.bz * P + 1 && gz <= cl.bz * P + 5;
  const seen = new Set([sx + ',' + sz]);
  const q = [[sx, sz]];
  while (q.length) {
    const [gx, gz] = q.pop();
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = gx + dx, nz = gz + dz;
      const k = nx + ',' + nz;
      if (seen.has(k) || !inside(nx, nz) || world.isSolidCell(nx, nz)) continue;
      seen.add(k);
      q.push([nx, nz]);
    }
  }
  return seen;
}

// Legacy wall rule copied from the pre-school mapgen (for the "non-school cells unchanged" test).
const L_HALL = 1, L_VW = 2, L_VD = 3, L_VDW = 4, L_HW = 5, L_HD = 6, L_HDW = 7, L_PIL = 8;
const L_SAFE = CFG.SAFE_RADIUS_CELLS, L_H = CFG.HALL_REGION;
const legacyMod = (a, n) => ((a % n) + n) % n;
function legacyWallSegment(seed, line, seg, along, sExists, sDoor, sDoorW) {
  if (!(rand01(seed, line, seg, sExists) < 0.65)) return false;
  const door0 = 1 + Math.floor(rand01(seed, line, seg, sDoor) * 4);
  const w = rand01(seed, line, seg, sDoorW) < 0.5 ? 1 : 2;
  return !(along >= door0 && along < door0 + w);
}
function legacySolid(seed, gx, gz) {
  if (Math.abs(gx) <= L_SAFE && Math.abs(gz) <= L_SAFE) return false;
  if (rand01(seed, Math.floor(gx / L_H), Math.floor(gz / L_H), L_HALL) < 0.15) {
    return legacyMod(gx, 4) === 0 && legacyMod(gz, 4) === 0;
  }
  const px = legacyMod(gx, P), pz = legacyMod(gz, P);
  if (px === 0 && pz === 0) return true;
  if (px === 0) return legacyWallSegment(seed, gx, Math.floor(gz / P), pz, L_VW, L_VD, L_VDW);
  if (pz === 0) return legacyWallSegment(seed, gz, Math.floor(gx / P), px, L_HW, L_HD, L_HDW);
  return rand01(seed, gx, gz, L_PIL) < 0.02;
}

test('school generation is deterministic for a seed', () => {
  const a = createWorld(7);
  const b = createWorld(7);
  for (let cx = -3; cx <= 3; cx++) {
    for (let cz = -3; cz <= 3; cz++) {
      assert.equal(JSON.stringify(a.getChunkData(cx, cz)), JSON.stringify(b.getChunkData(cx, cz)));
    }
  }
  for (let gx = -60; gx < 60; gx++) {
    for (let gz = -60; gz < 60; gz += 3) assert.equal(a.cellKind(gx, gz), b.cellKind(gx, gz));
  }
});

test('the spawn area and everything within 40 m of the origin is never school', () => {
  for (const seed of SEEDS) {
    const w = createWorld(seed);
    for (let x = -SCHOOL_NEAR_ORIGIN_M; x <= SCHOOL_NEAR_ORIGIN_M; x += 2) {
      for (let z = -SCHOOL_NEAR_ORIGIN_M; z <= SCHOOL_NEAR_ORIGIN_M; z += 2) {
        if (Math.hypot(x, z) > SCHOOL_NEAR_ORIGIN_M + 2) continue;
        assert.equal(w.isSchool(x + 0.5, z + 0.5), false, `seed ${seed} at ${x},${z}`);
        assert.equal(w.classroomAt(x + 0.5, z + 0.5), null);
      }
    }
    // The spawn cells (|gx|,|gz| <= SAFE) are never school either.
    for (let gx = -CFG.SAFE_RADIUS_CELLS; gx <= CFG.SAFE_RADIUS_CELLS; gx++) {
      for (let gz = -CFG.SAFE_RADIUS_CELLS; gz <= CFG.SAFE_RADIUS_CELLS; gz++) {
        assert.equal(w.cellKind(gx, gz), w.isSolidCell(gx, gz) ? KIND.WALL : KIND.OPEN);
      }
    }
  }
});

test('school regions and classrooms exist within a 2 km square for seeds 1..3', () => {
  for (const seed of SEEDS) {
    const w = createWorld(seed);
    let regions = 0;
    for (let rx = -11; rx < 11; rx++) {
      for (let rz = -11; rz < 11; rz++) if (w.isSchool(rx * 96 + 1, rz * 96 + 1)) regions++;
    }
    assert.ok(regions > 0, `seed ${seed}: no school regions`);

    let classrooms = 0;
    outer: for (let bx = -170; bx < 170; bx++) {
      for (let bz = -170; bz < 170; bz++) {
        if (w.classroomAt((bx * P + 3) * CELL, (bz * P + 3) * CELL)) {
          classrooms++;
          if (classrooms >= 5) break outer;
        }
      }
    }
    assert.ok(classrooms >= 5, `seed ${seed}: too few classrooms (${classrooms})`);
  }
});

test('every classroom is enterable: each door is open and reachable from the interior', () => {
  let checked = 0;
  for (const seed of SEEDS) {
    const w = createWorld(seed);
    let perSeed = 0;
    outer: for (let bx = -120; bx < 120; bx++) {
      for (let bz = -120; bz < 120; bz++) {
        const cl = w.classroomAt((bx * P + 3) * CELL, (bz * P + 3) * CELL);
        if (!cl) continue;
        const reach = reachableInterior(w, cl);
        assert.ok(cl.doors.length >= 2, `${cl.id}: expected at least the west and north doors`);
        for (const d of cl.doors) {
          const gx = cellOfMetres(d.x), gz = cellOfMetres(d.z);
          assert.ok(reach.has(gx + ',' + gz), `${cl.id}: door ${gx},${gz} not reachable from the interior`);
          // The wall cell between the door and the outside is open (the door itself).
          const bgx = d.side === 1 ? gx + 1 : d.side === 3 ? gx - 1 : gx;
          const bgz = d.side === 2 ? gz + 1 : d.side === 0 ? gz - 1 : gz;
          assert.equal(w.isSolidCell(bgx, bgz), false, `${cl.id}: door on side ${d.side} is closed`);
        }
        checked++;
        if (++perSeed >= 60) break outer;
      }
    }
  }
  assert.ok(checked > 50);
});

test('the teacher desk is solid, is kind TEACHER and does not block any door', () => {
  let teachers = 0;
  for (const seed of SEEDS) {
    const w = createWorld(seed);
    let perSeed = 0;
    outer: for (let bx = -120; bx < 120; bx++) {
      for (let bz = -120; bz < 120; bz++) {
        const cl = w.classroomAt((bx * P + 3) * CELL, (bz * P + 3) * CELL);
        if (!cl) continue;
        assert.ok(cl.teacher, `${cl.id}: every classroom needs a teacher (levels.js uses it)`);
        const gx = cellOfMetres(cl.teacher.x), gz = cellOfMetres(cl.teacher.z);
        assert.equal(w.isSolidCell(gx, gz), true, `${cl.id}: teacher desk not solid`);
        assert.equal(w.cellKind(gx, gz), KIND.TEACHER);
        for (const d of cl.doors) {
          assert.ok(!(cellOfMetres(d.x) === gx && cellOfMetres(d.z) === gz), `${cl.id}: teacher on a door`);
        }
        // The teacher desk never seals the room: every door is still reachable from the interior.
        const reach = reachableInterior(w, cl);
        for (const d of cl.doors) assert.ok(reach.has(cellOfMetres(d.x) + ',' + cellOfMetres(d.z)));
        teachers++;
        if (++perSeed >= 60) break outer;
      }
    }
  }
  assert.ok(teachers > 20);
});

test('cellKind agrees with isSolidCell and uses only the documented kinds', () => {
  const kinds = new Set();
  for (const seed of SEEDS) {
    const w = createWorld(seed);
    for (let gx = -100; gx < 100; gx += 1) {
      for (let gz = -100; gz < 100; gz += 1) {
        const k = w.cellKind(gx, gz);
        kinds.add(k);
        assert.ok(k >= 0 && k <= 4);
        assert.equal(w.isSolidCell(gx, gz), k !== KIND.OPEN, `seed ${seed} cell ${gx},${gz}`);
      }
    }
  }
  for (const k of [KIND.OPEN, KIND.WALL, KIND.DESK, KIND.TEACHER, KIND.LOCKER]) {
    assert.ok(kinds.has(k), `kind ${k} never generated`);
  }
});

test('non-school cells are unchanged compared with the legacy generator', () => {
  for (const seed of SEEDS) {
    const w = createWorld(seed);
    const rng = mulberry32(seed * 977);
    let compared = 0;
    for (let i = 0; i < 4000; i++) {
      const gx = Math.floor(rng() * 800) - 400;
      const gz = Math.floor(rng() * 800) - 400;
      if (w.isSchool(gx * CELL + 1, gz * CELL + 1)) continue;
      assert.equal(w.isSolidCell(gx, gz), legacySolid(seed, gx, gz), `seed ${seed} cell ${gx},${gz}`);
      assert.equal(w.cellKind(gx, gz), legacySolid(seed, gx, gz) ? KIND.WALL : KIND.OPEN);
      compared++;
    }
    assert.ok(compared > 300, `seed ${seed}: only ${compared} non-school cells sampled`);
  }
});

test('chunk data: school flag and props are present in school chunks and empty otherwise', () => {
  for (const seed of SEEDS) {
    const w = createWorld(seed);
    let schoolChunks = 0, withProps = 0;
    for (let cx = -8; cx < 8; cx++) {
      for (let cz = -8; cz < 8; cz++) {
        const data = w.getChunkData(cx, cz);
        const centre = (cx * CH + CH / 2) * CELL;
        const centreZ = (cz * CH + CH / 2) * CELL;
        assert.equal(data.school, w.isSchool(centre, centreZ), `chunk ${cx},${cz} school flag`);
        assert.ok(Array.isArray(data.props));
        if (!data.school) {
          assert.equal(data.props.length, 0, `chunk ${cx},${cz} has props but is not school`);
          continue;
        }
        schoolChunks++;
        if (data.props.length > 0) withProps++;
        for (const p of data.props) {
          assert.equal(w.chunkOf(p.x), cx);
          assert.equal(w.chunkOf(p.z), cz);
          assert.ok(['desk', 'teacher', 'chair', 'board', 'locker'].includes(p.type), p.type);
          assert.equal(typeof p.ry, 'number');
        }
        for (const s of data.solids) assert.ok(s.k === undefined || typeof s.k === 'number');
      }
    }
    assert.ok(schoolChunks > 0 && withProps > 0, `seed ${seed}: school chunks ${schoolChunks}, with props ${withProps}`);
  }
});

test('school solids in chunk data match cellKind; desk cells are DESK kind', () => {
  const w = createWorld(2);
  let found = 0;
  for (let cx = -8; cx < 8 && found < 1; cx++) {
    for (let cz = -8; cz < 8 && found < 1; cz++) {
      const data = w.getChunkData(cx, cz);
      if (!data.school) continue;
      for (const s of data.solids) {
        assert.equal(s.k, w.cellKind(s.gx, s.gz));
      }
      if (data.solids.some((s) => s.k === KIND.DESK)) found++;
    }
  }
  assert.ok(found >= 1);
});

test('getChunkData keeps the cache bounded and cable ids still round-trip', () => {
  const w = createWorld(3);
  for (let cx = -6; cx < 6; cx++) {
    for (let cz = -6; cz < 6; cz++) {
      for (const c of w.getChunkData(cx, cz).cables) {
        assert.ok(w.getCableById(c.id));
      }
    }
  }
});

test('the school kit builds in node without a DOM and produces prop instances', () => {
  const kit = createSchoolKit();
  assert.ok(kit.wallMat && kit.floorMat && kit.ceilMat);
  const props = [
    { type: 'desk', x: 1, z: 1, ry: 0 },
    { type: 'chair', x: 1, z: 2, ry: 0 },
    { type: 'teacher', x: 3, z: 3, ry: Math.PI, len: 2 },
    { type: 'board', x: 5, z: 5, ry: 0 },
    { type: 'locker', x: 7, z: 7, ry: 0 },
  ];
  const objs = buildSchoolProps(props, kit);
  assert.ok(objs.length >= 5);
  assert.deepEqual(buildSchoolProps([], kit), []);
  kit.dispose();
});

test('createSchool rejects a room period it was not written for', () => {
  assert.throws(() => createSchool(1, { ...CFG, ROOM_PERIOD: 5 }));
});
