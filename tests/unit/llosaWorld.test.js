import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLlosaWorld, LLOSA_KIND } from '../../src/world/llosaWorld.js';
import { mulberry32 } from '../../src/util/rng.js';
import { CFG } from '../../src/config.js';

const world = createLlosaWorld();
const info = world.info;

test('interface is the same as mapgen createWorld, plus llosa extras', () => {
  for (const fn of [
    'findWallSpot', 'isSolidCell', 'isSolidAt', 'cellOf', 'cellCenter', 'collideCircle', 'moveCircle',
    'raycast', 'lineOfSight', 'findSpawnPoint', 'chunkOf', 'getChunkData', 'getCableById',
    'getCablesNear', 'spawnPointsAroundOrigin', 'isOpenBFS', 'kindAt',
  ]) {
    assert.equal(typeof world[fn], 'function', fn);
  }
  assert.equal(world.dim, 'llosa');
  assert.equal(world.info.size, 300);
  assert.equal(world.findWallSpot(() => 0.5, 0, 0, 1, 10), null);
  assert.deepEqual(world.getChunkData(0, 0), { solids: [], lights: [], cables: [] });
  assert.equal(world.getCableById('cb_0_0'), null);
  assert.deepEqual(world.getCablesNear(0, 0, 50), []);
});

test('everything outside the playable square is solid', () => {
  assert.equal(world.isSolidAt(301, 0), true);
  assert.equal(world.isSolidAt(-301, 0), true);
  assert.equal(world.isSolidAt(0, 301), true);
  assert.equal(world.isSolidAt(0, -301), true);
  assert.equal(world.isSolidCell(-151, 0), true);
  assert.equal(world.isSolidCell(150, 0), true);
  assert.equal(world.kindAt(1000, 1000), LLOSA_KIND.BOUNDARY);
});

test('spawn, lever, certificate and town hall door are open', () => {
  const th = info.townHall;
  assert.equal(world.isSolidAt(info.spawn.x, info.spawn.z), false, 'spawn');
  assert.equal(world.isSolidAt(info.lever.x, info.lever.z), false, 'lever');
  assert.equal(world.isSolidAt(info.certificate.x, info.certificate.z), false, 'certificate');
  assert.equal(world.isSolidAt(th.doorX, th.doorZ), false, 'townHall.door');
});

test('spawn is on a road, lever is about 3 m from spawn', () => {
  assert.equal(world.kindAt(info.spawn.x, info.spawn.z), LLOSA_KIND.ROAD);
  const d = Math.hypot(info.lever.x - info.spawn.x, info.lever.z - info.spawn.z);
  assert.ok(d >= 2 && d <= 4, 'lever distance ' + d);
  assert.ok(Math.hypot(info.spawn.x, info.spawn.z) >= 100);
});

test('spawn -> lever -> door -> certificate is walkable (BFS)', () => {
  const s = info.spawn, l = info.lever, th = info.townHall, c = info.certificate;
  assert.equal(world.isOpenBFS(s.x, s.z, l.x, l.z), true, 'spawn->lever');
  assert.equal(world.isOpenBFS(l.x, l.z, th.doorX, th.doorZ), true, 'lever->door');
  assert.equal(world.isOpenBFS(th.doorX, th.doorZ, c.x, c.z), true, 'door->certificate');
  assert.equal(world.isOpenBFS(s.x, s.z, c.x, c.z), true, 'spawn->certificate');
});

test('certificate lies inside the town hall footprint', () => {
  const th = info.townHall;
  assert.ok(Math.abs(info.certificate.x - th.x) < th.w / 2);
  assert.ok(Math.abs(info.certificate.z - th.z) < th.d / 2);
});

test('moveCircle cannot cross a building cell', () => {
  const CELL = CFG.CELL;
  let checked = 0;
  for (let gx = -140; gx < 140 && checked < 25; gx++) {
    for (let gz = -140; gz < 140 && checked < 25; gz++) {
      const x = (gx + 0.5) * CELL, z = (gz + 0.5) * CELL;
      if (world.kindAt(x, z) !== LLOSA_KIND.BUILDING) continue;
      const wx = x - CELL, wz = z;
      if (world.isSolidAt(wx, wz)) continue;
      const res = world.moveCircle(wx, wz, CELL * 3, 0, CFG.PLAYER_RADIUS);
      assert.notEqual(world.kindAt(res.x, res.z), LLOSA_KIND.BUILDING, `entered building at ${res.x},${res.z}`);
      assert.equal(world.isSolidAt(res.x, res.z), false);
      assert.ok(res.x <= x - CELL / 2 + 1e-6, 'stopped before the building face');
      checked++;
    }
  }
  assert.ok(checked >= 10, 'found buildings to test against: ' + checked);
});

test('world is deterministic: two calls give identical info', () => {
  const a = JSON.stringify(createLlosaWorld().info);
  const b = JSON.stringify(createLlosaWorld().info);
  assert.equal(a, b);
});

test('info is plain JSON data with buildings, trees, roads and ayto signs', () => {
  assert.ok(info.buildings.length > 0);
  assert.ok(info.trees.length > 0);
  assert.ok(info.roads.length > 0);
  assert.ok(info.plazas.length > 0);
  assert.ok(info.buildings.every((b) => b.h >= 1 && b.w > 0 && b.d > 0));
  const ayto = info.signs.filter((s) => s.kind === 'ayto');
  assert.ok(ayto.length >= 2, 'ayto signs along the route');
  assert.ok(ayto.every((s) => s.text === 'AJUNTAMENT'));
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(info)));
});

test('findSpawnPoint returns open cells', () => {
  const rng = mulberry32(7);
  for (let i = 0; i < 20; i++) {
    const p = world.findSpawnPoint(rng, info.spawn.x, info.spawn.z, 5, 60);
    assert.ok(p, 'found a point');
    assert.equal(world.isSolidAt(p.x, p.z), false);
  }
});

test('spawnPointsAroundOrigin returns n distinct open points near the spawn', () => {
  const pts = world.spawnPointsAroundOrigin(8);
  assert.equal(pts.length, 8);
  const keys = new Set(pts.map((p) => p.x + ',' + p.z));
  assert.equal(keys.size, 8);
  for (const p of pts) {
    assert.equal(world.isSolidAt(p.x, p.z), false);
    assert.ok(Math.hypot(p.x - info.spawn.x, p.z - info.spawn.z) < 20);
  }
});
