import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/world/mapgen.js';
import { mulberry32 } from '../../src/util/rng.js';
import { CFG } from '../../src/config.js';

test('same seed gives identical solids; different seeds differ', () => {
  const a = createWorld(42);
  const b = createWorld(42);
  const c = createWorld(43);
  let differing = 0;
  for (let gx = -100; gx < 100; gx++) {
    for (let gz = -100; gz < 100; gz++) {
      assert.equal(a.isSolidCell(gx, gz), b.isSolidCell(gx, gz), `cell ${gx},${gz}`);
      if (a.isSolidCell(gx, gz) !== c.isSolidCell(gx, gz)) differing++;
    }
  }
  assert.ok(differing > 0, 'seed 43 should differ from seed 42');
});

test('the safe zone around spawn is open', () => {
  const w = createWorld(42);
  const R = CFG.SAFE_RADIUS_CELLS;
  for (let gx = -R; gx <= R; gx++) {
    for (let gz = -R; gz <= R; gz++) {
      assert.equal(w.isSolidCell(gx, gz), false, `cell ${gx},${gz}`);
    }
  }
});

test('raycast +x from (1,1.6,1) hits a wall with normal (-1,0,0) at the expected distance', () => {
  const w = createWorld(42);
  // Row gz=0 contains the origin (z=1). Search for the first solid cell along +x.
  let gxHit = null;
  for (let gx = 1; gx <= 200; gx++) {
    if (w.isSolidCell(gx, 0)) { gxHit = gx; break; }
  }
  assert.notEqual(gxHit, null, 'expected a wall along row gz=0 for seed 42');

  const r = w.raycast(1, 1.6, 1, 1, 0, 0, 500);
  assert.equal(r.hit, true);
  assert.equal(r.kind, 'wall');
  assert.ok(Math.abs(r.dist - (gxHit * CFG.CELL - 1)) < 1e-9, `dist ${r.dist}`);
  assert.deepEqual([r.nx, r.ny, r.nz], [-1, 0, 0]);
  assert.ok(Math.abs(r.x - gxHit * CFG.CELL) < 1e-9);

  // A maxDist shorter than the wall gives a miss.
  const miss = w.raycast(1, 1.6, 1, 1, 0, 0, r.dist - 0.5);
  assert.equal(miss.hit, false);
});

test('downward rays hit the floor at y=0', () => {
  const w = createWorld(42);
  const r = w.raycast(1, 1.6, 1, 0, -1, 0, 10);
  assert.equal(r.hit, true);
  assert.equal(r.kind, 'floor');
  assert.ok(Math.abs(r.dist - 1.6) < 1e-9);
  assert.ok(Math.abs(r.y) < 1e-9);
  assert.deepEqual([r.nx, r.ny, r.nz], [0, 1, 0]);
});

test('10k random-walk moveCircle steps never end inside a solid cell', () => {
  const w = createWorld(42);
  const rng = mulberry32(7);
  const R = CFG.PLAYER_RADIUS;
  let x = 1;
  let z = 1;
  for (let i = 0; i < 10000; i++) {
    const ang = rng() * Math.PI * 2;
    const len = rng() * 1.0; // up to 1 m per step, larger than R to exercise sub-steps
    const p = w.moveCircle(x, z, Math.cos(ang) * len, Math.sin(ang) * len, R);
    x = p.x;
    z = p.z;
    assert.equal(w.isSolidAt(x, z), false, `step ${i} ended at ${x},${z}`);
  }
});

test('findSpawnPoint returns open cells within [min,max]', () => {
  const w = createWorld(42);
  const rng = mulberry32(99);
  let found = 0;
  for (let i = 0; i < 200; i++) {
    const cx = 300 + i * 2;
    const cz = -150;
    const p = w.findSpawnPoint(rng, cx, cz, 18, 40);
    if (!p) continue;
    found++;
    const d = Math.hypot(p.x - cx, p.z - cz);
    assert.ok(d >= 18 && d <= 40, `distance ${d}`);
    const gx = w.cellOf(p.x);
    const gz = w.cellOf(p.z);
    assert.equal(p.x, w.cellCenter(gx));
    assert.equal(p.z, w.cellCenter(gz));
    assert.equal(w.isSolidCell(gx, gz), false);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      assert.equal(w.isSolidCell(gx + dx, gz + dz), false, 'neighbour must be open');
    }
  }
  assert.ok(found > 150, `only ${found} spawns found`);
});

test('getCableById round-trips the ids produced by getChunkData', () => {
  const w = createWorld(42);
  let total = 0;
  for (let cx = -4; cx <= 4; cx++) {
    for (let cz = -4; cz <= 4; cz++) {
      for (const c of w.getChunkData(cx, cz).cables) {
        total++;
        assert.deepEqual(w.getCableById(c.id), c);
        assert.equal(w.chunkOf(c.x), cx);
        assert.equal(w.chunkOf(c.z), cz);
      }
    }
  }
  assert.ok(total > 0, 'expected some cables in the sampled chunks');
  assert.equal(w.getCableById('cb_99999_99999'), null);
  assert.equal(w.getCableById('not-a-cable'), null);
});

test('getCablesNear returns only cables inside the radius', () => {
  const w = createWorld(42);
  const near = w.getCablesNear(0, 0, 80);
  for (const c of near) {
    assert.ok(Math.hypot(c.x, c.z) <= 80);
    assert.deepEqual(w.getCableById(c.id), c);
  }
});

test('getChunkData for 25 chunks takes < 50 ms in Node', () => {
  const w = createWorld(12345);
  const t0 = performance.now();
  for (let cx = 0; cx < 5; cx++) {
    for (let cz = 0; cz < 5; cz++) w.getChunkData(cx, cz);
  }
  const ms = performance.now() - t0;
  assert.ok(ms < 50, `took ${ms.toFixed(1)} ms`);
});

test('findWallSpot: results sit on a wall face with a corridor in front and the right distance', () => {
  let found = 0;
  for (const seed of [42, 7, 1001]) {
    const w = createWorld(seed);
    const rng = mulberry32(seed + 3);
    for (let i = 0; i < 120; i++) {
      const cx = 200 + i * 5;
      const cz = -120 + i * 3;
      const minD = 8;
      const maxD = 30;
      const s = w.findWallSpot(rng, cx, cz, minD, maxD);
      if (!s) continue;
      found++;
      const { gx, gz, nx, nz } = s;
      assert.equal(w.isSolidCell(gx, gz), false, 'spot cell must be open');
      assert.equal(w.isSolidCell(gx - nx, gz - nz), true, 'cell behind must be solid');
      assert.equal(w.isSolidCell(gx + nx, gz + nz), false, 'cell in front must be open');
      const tx = nz, tz = nx;
      assert.equal(w.isSolidCell(gx - nx + tx, gz - nz + tz), true, 'tangent wall cell +t solid');
      assert.equal(w.isSolidCell(gx - nx - tx, gz - nz - tz), true, 'tangent wall cell -t solid');
      assert.ok(Math.abs(nx) + Math.abs(nz) === 1, 'normal is axis-aligned');
      const d = Math.hypot(w.cellCenter(gx) - cx, w.cellCenter(gz) - cz);
      assert.ok(d >= minD - 1e-9 && d <= maxD + 1e-9, `distance ${d}`);
      assert.equal(s.x, w.cellCenter(gx) - nx * CFG.CELL / 2 + nx * 0.03);
      assert.equal(s.z, w.cellCenter(gz) - nz * CFG.CELL / 2 + nz * 0.03);
    }
  }
  assert.ok(found > 100, `only ${found} wall spots found`);
});

test('findWallSpot is deterministic for a fixed rng state', () => {
  const w = createWorld(42);
  const a = [];
  const b = [];
  for (const out of [a, b]) {
    const rng = mulberry32(5);
    for (let i = 0; i < 40; i++) out.push(w.findWallSpot(rng, 300, -150, 8, 30));
  }
  assert.deepEqual(a, b);
  assert.ok(a.some((s) => s !== null), 'expected at least one spot');
});

test('findWallSpot never returns a spot inside an avoid radius', () => {
  const w = createWorld(42);
  const rng = mulberry32(11);
  const avoid = [{ x: 300, z: -150, r: 40 }];
  for (let i = 0; i < 60; i++) {
    const s = w.findWallSpot(rng, 300, -150, 8, 30, { avoid });
    if (!s) continue;
    assert.ok(Math.hypot(s.x - 300, s.z - (-150)) > 40, 'spot inside avoid radius');
  }
});
