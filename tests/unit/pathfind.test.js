import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPath } from '../../src/world/pathfind.js';
import { createWorld } from '../../src/world/mapgen.js';
import { CFG } from '../../src/config.js';

const CELL = CFG.CELL;
const cellOf = (v) => Math.floor(v / CELL);

// Checks that a path is a connected 8-neighbour walk over open cells, that
// it starts next to the start cell and never squeezes diagonally past a solid corner.
function assertValidPath(world, path, sx, sz) {
  let px = cellOf(sx);
  let pz = cellOf(sz);
  for (const p of path) {
    const gx = cellOf(p.x);
    const gz = cellOf(p.z);
    assert.equal(p.x, (gx + 0.5) * CELL, 'point must be a cell centre');
    assert.equal(p.z, (gz + 0.5) * CELL, 'point must be a cell centre');
    const ddx = gx - px;
    const ddz = gz - pz;
    assert.ok(Math.max(Math.abs(ddx), Math.abs(ddz)) === 1, `step ${px},${pz} -> ${gx},${gz} is not adjacent`);
    assert.equal(world.isSolidCell(gx, gz), false, `path enters solid cell ${gx},${gz}`);
    if (ddx !== 0 && ddz !== 0) {
      assert.equal(world.isSolidCell(px + ddx, pz), false, 'diagonal past solid corner');
      assert.equal(world.isSolidCell(px, pz + ddz), false, 'diagonal past solid corner');
    }
    px = gx;
    pz = gz;
  }
}

const openWorld = { isSolidCell: () => false };

test('finds a path in the open area of the real world', () => {
  const w = createWorld(42);
  const sx = -5, sz = -5, tx = 5, tz = 5;
  const path = findPath(w, sx, sz, tx, tz, 3000);
  assert.ok(Array.isArray(path), 'expected a path');
  assert.ok(path.length > 0);
  assert.deepEqual(path[path.length - 1], { x: (cellOf(tx) + 0.5) * CELL, z: (cellOf(tz) + 0.5) * CELL });
  assertValidPath(w, path, sx, sz);
});

test('open ground: straight and diagonal paths are optimal', () => {
  const straight = findPath(openWorld, 0, 0, 10, 0, 3000);
  assert.equal(straight.length, 5);
  const diagonal = findPath(openWorld, 0, 0, 6, 6, 3000);
  assert.equal(diagonal.length, 3);
  assertValidPath(openWorld, diagonal, 0, 0);
});

test('returns null within maxNodes when the target is enclosed (mock world)', () => {
  // Target cell (10,0) is surrounded by solid cells on all 8 sides.
  const enclosed = {
    isSolidCell: (gx, gz) => {
      const dx = Math.abs(gx - 10);
      const dz = Math.abs(gz);
      return dx <= 1 && dz <= 1 && !(dx === 0 && dz === 0);
    },
  };
  assert.equal(findPath(enclosed, 0, 0, 21, 1, 3000), null);
});

test('routes around a wall (mock world)', () => {
  // Vertical wall at gx=5 for gz in [-3,3]; the path must go around it.
  const wall = {
    isSolidCell: (gx, gz) => gx === 5 && gz >= -3 && gz <= 3,
  };
  // Start cell (0,0) at x=0, target cell (10,0) at x=21.
  const path = findPath(wall, 0, 0, 21, 1, 3000);
  assert.ok(Array.isArray(path));
  assertValidPath(wall, path, 0, 0);
  // The path must cross the wall column gx=5 outside the wall span (|gz|<=3).
  const crossing = path.find((p) => cellOf(p.x) === 5);
  assert.ok(crossing, 'path must pass the wall column');
  assert.ok(Math.abs(cellOf(crossing.z)) >= 4, 'crossing must be around the wall');
  assert.deepEqual(path[path.length - 1], { x: 21, z: 1 });
});

test('diagonal moves are not allowed through solid corners (mock world)', () => {
  // Cells (1,0) and (0,1) are solid, so (0,0) -> (1,1) cannot cut the corner.
  const corner = {
    isSolidCell: (gx, gz) => (gx === 1 && gz === 0) || (gx === 0 && gz === 1),
  };
  const path = findPath(corner, 0, 0, 3, 3, 3000);
  assert.ok(Array.isArray(path));
  assertValidPath(corner, path, 0, 0);
  assert.ok(path.length > 3, 'the direct diagonal route is blocked');
});
