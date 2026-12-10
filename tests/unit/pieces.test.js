import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/world/mapgen.js';
import { computePieces, regionPieces, piecesNear } from '../../src/world/pieces.js';
import { findPath } from '../../src/world/pathfind.js';
import { CFG } from '../../src/config.js';

const P = CFG.PIECES;
const N = P.LIST.length;
const SEEDS = [1, 2, 3, 4, 5];

test('computePieces returns one entry per piece kind, with the list fields', () => {
  const w = createWorld(1);
  const pieces = computePieces(w);
  assert.equal(pieces.length, N);
  assert.equal(N, 10);
  pieces.forEach((p, i) => {
    assert.equal(p.idx, i);
    assert.equal(p.id, 'pc_' + i);
    assert.equal(p.key, P.LIST[i].key);
    assert.equal(p.name, P.LIST[i].name);
    assert.equal(p.img, P.LIST[i].img);
    assert.equal(typeof p.x, 'number');
    assert.equal(typeof p.z, 'number');
  });
});

test('computePieces is deterministic: same seed gives identical output, different seeds differ', () => {
  const outs = SEEDS.map((s) => computePieces(createWorld(s)));
  for (let k = 0; k < SEEDS.length; k++) {
    assert.deepEqual(computePieces(createWorld(SEEDS[k])), outs[k], `seed ${SEEDS[k]} repeat`);
  }
  const positionsOf = (arr) => arr.map((p) => p.x + ',' + p.z).join(';');
  for (let a = 0; a < SEEDS.length; a++) {
    for (let b = a + 1; b < SEEDS.length; b++) {
      assert.notEqual(positionsOf(outs[a]), positionsOf(outs[b]), `seeds ${SEEDS[a]} and ${SEEDS[b]} match`);
    }
  }
});

test('every piece cell and its 4 neighbours are open', () => {
  for (const s of SEEDS) {
    const w = createWorld(s);
    for (const p of computePieces(w)) {
      const gx = w.cellOf(p.x);
      const gz = w.cellOf(p.z);
      assert.equal(p.x, w.cellCenter(gx));
      assert.equal(p.z, w.cellCenter(gz));
      assert.equal(w.isSolidCell(gx, gz), false, `seed ${s} piece ${p.idx} cell solid`);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        assert.equal(w.isSolidCell(gx + dx, gz + dz), false, `seed ${s} piece ${p.idx} neighbour solid`);
      }
    }
  }
});

test('piece distances lie in [RING_MIN-2, RING_MAX+2] and mostly increase with idx', () => {
  for (const s of SEEDS) {
    const pieces = computePieces(createWorld(s));
    const d = pieces.map((p) => Math.hypot(p.x, p.z));
    for (const v of d) {
      assert.ok(v >= P.RING_MIN - 2 && v <= P.RING_MAX + 2, `seed ${s} distance ${v}`);
    }
    let up = 0;
    for (let i = 0; i + 1 < d.length; i++) if (d[i + 1] > d[i]) up++;
    assert.ok(up >= 6, `seed ${s}: only ${up} of ${d.length - 1} steps increase`);
    assert.ok(d[N - 1] > d[0], `seed ${s}: last piece not farther than first`);
  }
});

test('pieces are at least MIN_SEP apart', () => {
  for (const s of SEEDS) {
    const pieces = computePieces(createWorld(s));
    for (let a = 0; a < pieces.length; a++) {
      for (let b = a + 1; b < pieces.length; b++) {
        const d = Math.hypot(pieces[a].x - pieces[b].x, pieces[a].z - pieces[b].z);
        assert.ok(d >= P.MIN_SEP, `seed ${s}: pieces ${a},${b} are ${d.toFixed(2)} m apart`);
      }
    }
  }
});

test('each piece is reachable from the spawn area by findPath', () => {
  for (const s of SEEDS) {
    const w = createWorld(s);
    for (const p of computePieces(w)) {
      const path = findPath(w, 1, 1, p.x, p.z, 200000);
      assert.notEqual(path, null, `seed ${s} piece ${p.idx} unreachable`);
    }
  }
});

test('computePieces runs in < 150 ms per call', () => {
  for (const s of SEEDS) {
    const w = createWorld(s);
    const t0 = performance.now();
    computePieces(w);
    const ms = performance.now() - t0;
    assert.ok(ms < 150, `seed ${s} took ${ms.toFixed(1)} ms`);
  }
});

test('frontier pieces: none inside the first ring, deterministic, valid cells, ids carry the region', () => {
  const w = createWorld(7);
  const R = P.REGION;
  let total = 0;
  for (let rx = -8; rx <= 8; rx++) {
    for (let rz = -8; rz <= 8; rz++) {
      const a = regionPieces(w, rx, rz);
      const b = regionPieces(createWorld(7), rx, rz);
      assert.deepEqual(a, b, 'deterministic');
      const cx = (rx + 0.5) * R;
      const cz = (rz + 0.5) * R;
      if (Math.hypot(cx, cz) < (P.FRONTIER_MIN ?? P.RING_MAX)) assert.equal(a.length, 0, 'none inside the ring');
      for (const q of a) {
        total++;
        assert.ok(q.id.startsWith('pc_' + q.idx + '_'));
        assert.ok(q.idx >= 0 && q.idx < N);
        assert.equal(Math.floor(q.x / R), rx);
        assert.equal(Math.floor(q.z / R), rz);
        const gx = Math.floor(q.x / CFG.CELL);
        const gz = Math.floor(q.z / CFG.CELL);
        assert.equal(w.isSolidCell(gx, gz), false);
      }
    }
  }
  assert.ok(total > 10, 'a decent number of copies exist beyond the ring: ' + total);
  assert.ok(piecesNear(w, 600, 600).length > 0 || piecesNear(w, -600, 400).length > 0);
});

import { lightZone } from '../../src/world/zones.js';
test('light zones: spawn area is lit, far away has dark and flickering zones', () => {
  assert.equal(lightZone(7, 0, 0), 'normal');
  const kinds = new Set();
  for (let x = -2000; x < 2000; x += 48) for (let z = -2000; z < 2000; z += 48) kinds.add(lightZone(7, x, z));
  assert.ok(kinds.has('dark') && kinds.has('flicker') && kinds.has('normal'));
  assert.equal(lightZone(7, 500, 500), lightZone(7, 500, 500));
});
