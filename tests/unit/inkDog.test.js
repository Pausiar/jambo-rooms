import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/world/mapgen.js';
import { mulberry32 } from '../../src/util/rng.js';
import { forwardFromYawPitch, dist2D } from '../../src/util/math.js';
import { CFG } from '../../src/config.js';
import * as ink from '../../src/sim/entities/inkThrower.js';
import * as dogMod from '../../src/sim/entities/dog.js';

const DT = 1 / 30;

// Minimal fake SimContext. The world is the real createWorld.
function makeCtx({ seed = 42, players = [], rngSeed = 7 } = {}) {
  const world = createWorld(seed);
  const rng = mulberry32(rngSeed);
  const events = [];
  const pens = [];
  const poops = [];
  let nowMs = 0;
  const ctx = {
    cfg: CFG,
    world,
    rng,
    now: () => nowMs,
    players,
    alivePlayers: () => players.filter((p) => p.alive),
    nearestAlive(x, z) {
      let best = null;
      for (const p of players) {
        if (!p.alive) continue;
        const d = dist2D(x, z, p.x, p.z);
        if (!best || d < best.dist) best = { p, dist: d };
      }
      return best;
    },
    emit: (ev, toPid = null) => events.push({ ev, toPid }),
    spawnProjectile: (p) => pens.push(p),
    addPoop: (x, z) => poops.push({ x, z }),
    damage() {},
    kill() {},
    spawnEntity() {},
    newId: (prefix) => prefix + '_' + Math.random().toString(36).slice(2),
    addDecal() {},
    entsOfKind: () => [],
    advance(sec) { nowMs += sec * 1000; },
  };
  return { ctx, world, events, pens, poops };
}

function player(id, x, z, alive = true) {
  return { id, x, z, yaw: 0, pitch: 0, alive, hp: 100 };
}

// Steps an entity until update returns false or maxSec elapses.
function runEntity(mod, ent, ctx, maxSec, onStep = () => {}) {
  let t = 0;
  while (t < maxSec) {
    const keep = mod.update(ent, DT, ctx);
    t += DT;
    ctx.advance(DT);
    onStep(ent);
    if (!keep) return { removed: true, t };
  }
  return { removed: false, t };
}

test('ink thrower throws at most MAX_THROWS pens and is then removed', () => {
  const p = player('p1', 8, 0);
  const { ctx, pens } = makeCtx({ players: [p] });
  const thrower = ink.create('ink1', { x: 0, z: 0, cableId: 'cb_0_0', targetPid: 'p1' }, ctx);

  const res = runEntity(ink, thrower, ctx, 30);

  assert.ok(pens.length <= CFG.INK.MAX_THROWS, `threw ${pens.length} pens`);
  assert.equal(pens.length, CFG.INK.MAX_THROWS, 'an in-range target gets every throw');
  assert.equal(thrower.throws, CFG.INK.MAX_THROWS);
  assert.equal(res.removed, true, 'thrower is removed');
  assert.ok(res.t * 1000 < CFG.INK.LIFETIME_MS, 'removed before its lifetime ends');
  assert.ok(pens.every((pen) => pen.kind === 'pen' && pen.ownerId === 'ink1'));
});

test('ink thrower leaves without throwing when no player is in range', () => {
  const p = player('p1', 60, 0);
  const { ctx, pens } = makeCtx({ players: [p] });
  const thrower = ink.create('ink2', { x: 0, z: 0, targetPid: 'p1' }, ctx);

  const res = runEntity(ink, thrower, ctx, 10);

  assert.equal(pens.length, 0);
  assert.equal(res.removed, true);
});

test('pen launch lands within 0.5m of the target, ignoring walls', () => {
  const g = CFG.GRAVITY;
  const p = player('p1', 10, 3);
  const { ctx, pens } = makeCtx({ players: [p], rngSeed: 123 });
  const thrower = ink.create('ink3', { x: 0, z: 0, targetPid: 'p1' }, ctx);

  // Run until all three pens have been launched.
  runEntity(ink, thrower, ctx, 30);
  assert.equal(pens.length, CFG.INK.MAX_THROWS);

  for (const pen of pens) {
    // Horizontal speed matches the configured pen speed.
    const hs = Math.hypot(pen.vx, pen.vz);
    assert.ok(Math.abs(hs - CFG.INK.PEN_SPEED) < 1e-6, `horizontal speed ${hs}`);

    // Integrate the ballistic path in free space. The pen lands when it first
    // falls to chest height (TARGET_Y = 1.2).
    const sdt = 1e-4;
    let x = pen.x, y = pen.y, z = pen.z;
    let vy = pen.vy;
    let landed = null;
    for (let i = 0; i < 100000 && !landed; i++) {
      vy -= g * sdt;
      x += pen.vx * sdt;
      y += vy * sdt;
      z += pen.vz * sdt;
      if (y <= 1.2) landed = { x, y, z };
    }
    assert.ok(landed, 'pen lands');
    const dh = dist2D(landed.x, landed.z, p.x, p.z);
    assert.ok(dh <= 0.5, `pen landed ${dh.toFixed(3)}m from target`);
  }
});

test('dog interact emits sfx bark_fart and drops a poop behind the dog', () => {
  const p = player('p1', 0, 0);
  const { ctx, events, poops } = makeCtx({ players: [p] });
  const dog = dogMod.create('dog1', { x: 10, z: 10, ry: 0.7 }, ctx);

  dogMod.onInteract(dog, 'p1', ctx);

  const sfx = events.find((e) => e.ev.e === 'sfx');
  assert.ok(sfx, 'an sfx event was emitted');
  assert.equal(sfx.toPid, null, 'sfx is broadcast');
  assert.equal(sfx.ev.name, 'bark_fart');
  assert.equal(sfx.ev.x, 10);
  assert.equal(sfx.ev.y, 0.5);
  assert.equal(sfx.ev.z, 10);

  assert.equal(poops.length, 1, 'one poop was added');
  const poop = poops[0];
  assert.ok(Math.abs(dist2D(poop.x, poop.z, 10, 10) - 0.5) < 1e-9, 'poop is 0.5m from the dog');
  // Behind the dog: the offset points opposite to its facing direction.
  const fwd = forwardFromYawPitch(dog.ry, 0);
  const dot = (poop.x - 10) * fwd.x + (poop.z - 10) * fwd.z;
  assert.ok(dot < -0.49, `poop is behind the dog (dot ${dot})`);

  assert.equal(dog.s, 'react');
});

test('dog never enters solid cells while wandering', () => {
  for (const seed of [42, 7]) {
    const { ctx, world } = makeCtx({ seed, players: [player('p1', 0, 0)], rngSeed: seed + 1 });
    const start = world.findSpawnPoint(ctx.rng, 0, 0, 8, 25);
    assert.ok(start, 'a start point exists');
    const dog = dogMod.create('dog2', { x: start.x, z: start.z, ry: 0 }, ctx);

    const seen = new Set();
    let moved = 0;
    let px = dog.x, pz = dog.z;
    for (let i = 0; i < 300 * 30; i++) {
      const keep = dogMod.update(dog, DT, ctx);
      assert.ok(keep, `dog stayed in the world (seed ${seed}, step ${i})`);
      ctx.advance(DT);
      seen.add(dog.s);
      assert.equal(world.isSolidAt(dog.x, dog.z), false, `solid cell at step ${i} (seed ${seed})`);
      moved += dist2D(px, pz, dog.x, dog.z);
      px = dog.x;
      pz = dog.z;
    }
    assert.ok(seen.has('walk'), 'the dog actually walked');
    assert.ok(moved > 1, `the dog moved (${moved.toFixed(2)}m)`);
  }
});

test('dog despawns when every alive player is farther than DESPAWN_DIST', () => {
  const p = player('p1', 0, 0);
  const { ctx } = makeCtx({ players: [p] });
  const dog = dogMod.create('dog3', { x: 0, z: 0 }, ctx);
  assert.equal(dogMod.update(dog, DT, ctx), true);

  p.x = CFG.DOG.DESPAWN_DIST + 5;
  assert.equal(dogMod.update(dog, DT, ctx), false);
});
