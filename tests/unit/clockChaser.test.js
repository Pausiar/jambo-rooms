import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as clock from '../../src/sim/entities/clock.js';
import * as chaser from '../../src/sim/entities/chaser.js';
import { createWorld } from '../../src/world/mapgen.js';
import { CFG } from '../../src/config.js';

const CELL = CFG.CELL;
const DT = 0.1; // seconds per step

// Minimal fake SimContext: records emits and kills, with a manual clock in ms.
function makeCtx(world, cfg = CFG) {
  const ctx = {
    cfg,
    world,
    t: 0,
    players: new Map(),
    events: [],
    kills: [],
    now() {
      return ctx.t;
    },
    alivePlayers() {
      return [...ctx.players.values()].filter((p) => p.alive);
    },
    nearestAlive(x, z) {
      let best = null;
      for (const p of ctx.alivePlayers()) {
        const dist = Math.hypot(p.x - x, p.z - z);
        if (!best || dist < best.dist) best = { p, dist };
      }
      return best;
    },
    emit(ev, toPid = null) {
      ctx.events.push({ ev, toPid, at: ctx.t });
    },
    kill(pid, cause) {
      const p = ctx.players.get(pid);
      if (!p || !p.alive) return;
      p.alive = false;
      p.hp = 0;
      p.cause = cause;
      ctx.kills.push({ pid, cause, at: ctx.t });
    },
  };
  return ctx;
}

function addPlayer(ctx, id, x, z, yaw = 0, pitch = 0) {
  const p = { id, x, z, yaw, pitch, alive: true, hp: CFG.MAX_HP, cause: null };
  ctx.players.set(id, p);
  return p;
}

// Advances the ctx clock and runs the module's update per step for ms milliseconds.
// Stops early if update returns false; returns the last update result.
function tick(ctx, ent, mod, ms) {
  const steps = Math.round(ms / (DT * 1000));
  let last = true;
  for (let i = 0; i < steps; i++) {
    ctx.t += DT * 1000;
    last = mod.update(ent, DT, ctx);
    if (!last) break;
  }
  return last;
}

// Shared geometry inside the always-open spawn zone (cells |gx|,|gz| <= 3, x and z in [-6, 8)).
// Player at x=-5 looking toward +X (yaw -pi/2) sees a clock at x=6 at distance 11 m.
const PLAYER_X = -5;
const CLOCK_X = 6;
const LOOK_EAST = -Math.PI / 2;
const LOOK_WEST = Math.PI / 2;

// Finds a solid cell with open cells on both sides along X (2 cells each), so a
// player and a clock placed on opposite sides of it have a wall between them.
function findWallBetween(world) {
  for (let gz = -30; gz <= 30; gz++) {
    for (let gx = 10; gx <= 80; gx++) {
      if (!world.isSolidCell(gx, gz)) continue;
      const open = [gx - 2, gx - 1, gx + 1, gx + 2].every((g) => !world.isSolidCell(g, gz));
      if (open) return { gx, gz };
    }
  }
  return null;
}

const world = createWorld(42);

function clockCtx(world, { rng = () => 0.1, collect = () => 3 } = {}) {
  const ctx = makeCtx(world);
  ctx.rng = rng;
  ctx.collected = [];
  ctx.collectPiece = (pid) => {
    const idx = collect(pid);
    if (idx !== null) ctx.collected.push({ pid, idx });
    return idx;
  };
  return ctx;
}

test('E on an idle clock starts the spin and the chime; a second E does nothing', () => {
  const ctx = clockCtx(world);
  addPlayer(ctx, 'p1', PLAYER_X, 0);
  const ent = clock.create('c1', { x: CLOCK_X, z: 0 }, ctx);
  assert.equal(clock.onInteract(ent, 'p1', ctx), true);
  assert.equal(ent.s, 'spin');
  const sfx = ctx.events.filter((e) => e.ev.e === 'sfx' && e.ev.name === 'clock');
  assert.equal(sfx.length, 1);
  assert.equal(clock.onInteract(ent, 'p1', ctx), false);
  assert.equal(ctx.events.filter((e) => e.ev.name === 'clock').length, 1);
});

test('looking at the clock no longer does anything', () => {
  const ctx = clockCtx(world);
  addPlayer(ctx, 'p1', PLAYER_X, 0, LOOK_EAST);
  const ent = clock.create('c1', { x: CLOCK_X, z: 0 }, ctx);
  tick(ctx, ent, clock, 20000);
  assert.equal(ctx.kills.length, 0);
  assert.equal(ctx.events.length, 0);
  assert.equal(ent.s, 'idle');
});

test('piece outcome (roll < 50%): at the end of the spin the team gets a piece, no run', () => {
  const ctx = clockCtx(world, { rng: () => 0.2 });
  addPlayer(ctx, 'p1', PLAYER_X, 0);
  const ent = clock.create('c1', { x: CLOCK_X, z: 0 }, ctx);
  clock.onInteract(ent, 'p1', ctx);
  tick(ctx, ent, clock, CFG.CLOCK.SPIN_MS - 500);
  assert.equal(ctx.collected.length, 0, 'nothing before the chime ends');
  tick(ctx, ent, clock, 700);
  assert.equal(ctx.collected.length, 1);
  assert.deepEqual(ctx.events.find((e) => e.ev.e === 'clockResult').ev, { e: 'clockResult', clockId: 'c1', pid: 'p1', res: 'piece' });
  assert.equal(ctx.events.filter((e) => e.ev.e === 'clockStart').length, 0);
  tick(ctx, ent, clock, 20000);
  assert.equal(ctx.kills.length, 0);
});

test('run outcome (roll >= 50%): clockStart for the toucher; staying within 25 m for 15 s kills', () => {
  const ctx = clockCtx(world, { rng: () => 0.9 });
  addPlayer(ctx, 'p1', PLAYER_X, 0);
  const ent = clock.create('c1', { x: CLOCK_X, z: 0 }, ctx);
  clock.onInteract(ent, 'p1', ctx);
  tick(ctx, ent, clock, CFG.CLOCK.SPIN_MS + 200);
  const starts = ctx.events.filter((e) => e.ev.e === 'clockStart');
  assert.equal(starts.length, 1);
  assert.equal(starts[0].toPid, 'p1');
  assert.equal(starts[0].ev.ms, CFG.CLOCK.RUN_MS);
  assert.equal(CFG.CLOCK.RUN_MS, 15000);
  assert.equal(CFG.CLOCK.KILL_RADIUS, 25);
  assert.equal(ctx.collected.length, 0);
  assert.equal(ctx.kills.length, 0);
  tick(ctx, ent, clock, CFG.CLOCK.RUN_MS - 1000);
  assert.equal(ctx.kills.length, 0, 'still alive before the 15 s end');
  tick(ctx, ent, clock, 2000);
  assert.equal(ctx.kills.length, 1);
  assert.equal(ctx.kills[0].cause, 'clock');
});

test('run outcome: getting 25 m away in time cancels the death', () => {
  const ctx = clockCtx(world, { rng: () => 0.9 });
  const p = addPlayer(ctx, 'p1', PLAYER_X, 0);
  const ent = clock.create('c1', { x: CLOCK_X, z: 0 }, ctx);
  clock.onInteract(ent, 'p1', ctx);
  tick(ctx, ent, clock, CFG.CLOCK.SPIN_MS + 200);
  tick(ctx, ent, clock, 5000);
  p.x = CLOCK_X + CFG.CLOCK.KILL_RADIUS + 1;
  tick(ctx, ent, clock, 200);
  assert.equal(ctx.events.filter((e) => e.ev.e === 'clockCancel').length, 1);
  tick(ctx, ent, clock, 30000);
  assert.equal(ctx.kills.length, 0);
});

test('a missing piece is required for the piece outcome: with none left it becomes a run', () => {
  const ctx = clockCtx(world, { rng: () => 0.2, collect: () => null });
  addPlayer(ctx, 'p1', PLAYER_X, 0);
  const ent = clock.create('c1', { x: CLOCK_X, z: 0 }, ctx);
  clock.onInteract(ent, 'p1', ctx);
  tick(ctx, ent, clock, CFG.CLOCK.SPIN_MS + 200);
  assert.equal(ctx.events.filter((e) => e.ev.e === 'clockStart').length, 1);
});

test('the clock is removed a few seconds after it finishes when nobody is running', () => {
  const ctx = clockCtx(world, { rng: () => 0.2 });
  addPlayer(ctx, 'p1', PLAYER_X, 0);
  const ent = clock.create('c1', { x: CLOCK_X, z: 0 }, ctx);
  clock.onInteract(ent, 'p1', ctx);
  const alive = tick(ctx, ent, clock, CFG.CLOCK.SPIN_MS + CFG.CLOCK.DONE_LINGER_MS + 1000);
  assert.equal(alive, false);
});

test('the toucher dying mid-spin stops the clock without outcome', () => {
  const ctx = clockCtx(world, { rng: () => 0.9 });
  const p = addPlayer(ctx, 'p1', PLAYER_X, 0);
  const ent = clock.create('c1', { x: CLOCK_X, z: 0 }, ctx);
  clock.onInteract(ent, 'p1', ctx);
  tick(ctx, ent, clock, 2000);
  p.alive = false;
  tick(ctx, ent, clock, 2000);
  assert.equal(ent.s, 'done');
  assert.equal(ctx.events.filter((e) => e.ev.e === 'clockStart' || e.ev.e === 'clockResult').length, 0);
});

test('the clock despawns when no countdown runs and every player is far away', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', 300, 300, 0);
  const ent = clock.create('c1', { x: CLOCK_X, z: 0 }, ctx);

  assert.equal(clock.update(ent, DT, ctx), false);
});

test('the chaser closes distance on a stationary target and kills it', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const ent = chaser.create('g1', { x: CLOCK_X, z: 0 }, ctx);

  const start = Math.hypot(p.x - ent.x, p.z - ent.z);
  let minDist = Infinity;
  let killDist = null;
  for (let i = 0; i < 200 && ctx.kills.length === 0; i++) {
    tick(ctx, ent, chaser, DT * 1000);
    minDist = Math.min(minDist, Math.hypot(p.x - ent.x, p.z - ent.z));
    if (ctx.kills.length) killDist = Math.hypot(p.x - ent.x, p.z - ent.z);
  }

  assert.equal(ctx.kills.length, 1, 'stationary target is killed');
  assert.deepEqual({ pid: ctx.kills[0].pid, cause: ctx.kills[0].cause }, { pid: 'p1', cause: 'chaser' });
  assert.ok(killDist < CFG.CHASER.KILL_DIST, 'kill happens within KILL_DIST');
  assert.ok(minDist < start, 'chaser closed the distance');
  assert.ok(ctx.kills[0].at > 0);
});

test('the chaser leaves after its lifetime and is removed after LEAVE_MS', () => {
  const cfg = { ...CFG, CHASER: { ...CFG.CHASER, LIFETIME_MS: 1000, LEAVE_MS: 500 } };
  const ctx = makeCtx(world, cfg);
  addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const ent = chaser.create('g1', { x: CLOCK_X, z: 0 }, ctx);

  // Reaches the lifetime before it reaches the player (about 1.6 s away at 6.3 m/s).
  tick(ctx, ent, chaser, 1000);
  assert.equal(ent.s, 'chase');
  tick(ctx, ent, chaser, 200);
  assert.equal(ent.s, 'leave');
  assert.equal(ctx.kills.length, 0, 'a leaving chaser does not attack');

  const removed = tick(ctx, ent, chaser, 1000);
  assert.equal(removed, false, 'update returns false once LEAVE_MS has passed');
});

test('the chaser leaves when nobody is alive', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', PLAYER_X, 0, 0).alive = false;
  const ent = chaser.create('g1', { x: CLOCK_X, z: 0 }, ctx);

  assert.equal(chaser.update(ent, DT, ctx), true);
  assert.equal(ent.s, 'leave');
});
