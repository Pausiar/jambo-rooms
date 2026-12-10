import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as foot from '../../src/sim/entities/nutellaFoot.js';
import * as vale from '../../src/sim/entities/vale.js';
import * as preacher from '../../src/sim/entities/preacher.js';
import * as wallchar from '../../src/sim/entities/wallChar.js';
import * as bond from '../../src/sim/entities/bond.js';
import * as rabbit from '../../src/sim/entities/rabbit.js';
import * as chaser from '../../src/sim/entities/chaser.js';
import { createWorld } from '../../src/world/mapgen.js';
import { CFG } from '../../src/config.js';
import { mulberry32 } from '../../src/util/rng.js';
import { r2 } from '../../src/net/protocol.js';

const CELL = CFG.CELL;
const DT = 0.1; // seconds per step
const STEP_MS = DT * 1000;

const MODULES = { bond, chaser, foot, wallchar, rabbit, vale };

// Fake SimContext: records emits and kills, keeps ents in a Map, manual clock in ms.
function makeCtx(world, cfg = CFG, seed = 1234) {
  let idSeq = 0;
  const ctx = {
    cfg,
    world,
    rng: mulberry32(seed),
    t: 0,
    players: new Map(),
    ents: new Map(),
    events: [],
    kills: [],
    damages: [],
    killed: [],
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
    damage(pid, amount, cause) {
      const p = ctx.players.get(pid);
      if (!p || !p.alive) return;
      p.hp -= amount;
      ctx.damages.push({ pid, amount, cause, at: ctx.t });
    },
    kill(pid, cause) {
      const p = ctx.players.get(pid);
      if (!p || !p.alive) return;
      p.alive = false;
      p.hp = 0;
      p.cause = cause;
      ctx.kills.push({ pid, cause, at: ctx.t });
    },
    entsOfKind(kind) {
      return [...ctx.ents.values()].filter((e) => e.kind === kind);
    },
    newId(prefix) {
      idSeq += 1;
      return `${prefix}${idSeq}`;
    },
    spawnEntity(kind, params) {
      const id = ctx.newId(kind[0]);
      const ent = MODULES[kind].create(id, params, ctx);
      ctx.ents.set(id, ent);
      return ent;
    },
    killEntity(id, info) {
      const ent = ctx.ents.get(id);
      if (!ent) return false;
      ctx.ents.delete(id);
      ctx.killed.push({ id, ...info, at: ctx.t });
      return true;
    },
  };
  return ctx;
}

function addPlayer(ctx, id, x, z, yaw = 0, pitch = 0) {
  const p = { id, x, z, yaw, pitch, alive: true, hp: CFG.MAX_HP, cause: null };
  ctx.players.set(id, p);
  return p;
}

// Advances the clock and runs the module's update for ms milliseconds.
// Stops early when update returns false; returns the last update result.
function tick(ctx, ent, mod, ms) {
  const steps = Math.round(ms / STEP_MS);
  let last = true;
  for (let i = 0; i < steps; i++) {
    ctx.t += STEP_MS;
    last = mod.update(ent, DT, ctx);
    if (!last) break;
  }
  return last;
}

// Ticks until update returns false. Returns the ms at removal, or null if maxMs passes first.
function runUntilRemoved(ctx, ent, mod, maxMs) {
  const start = ctx.t;
  while (ctx.t - start < maxMs) {
    ctx.t += STEP_MS;
    if (!mod.update(ent, DT, ctx)) return ctx.t;
  }
  return null;
}

const world = createWorld(42);

// Shared geometry inside the always-open spawn zone (cells |gx|,|gz| <= 3, x and z in [-6, 8)).
const PLAYER_X = -5;
const NEAR_X = 6;

// Finds a solid cell with open cells on both sides along X (2 cells each).
function findWallBetween(w) {
  for (let gz = -30; gz <= 30; gz++) {
    for (let gx = 10; gx <= 80; gx++) {
      if (!w.isSolidCell(gx, gz)) continue;
      const open = [gx - 2, gx - 1, gx + 1, gx + 2].every((g) => !w.isSolidCell(g, gz));
      if (open) return { gx, gz };
    }
  }
  return null;
}

// Finds an open point A and an open point B `len` metres away, with a clear line of sight at height y.
function findOpenPair(w, len, y) {
  for (let gz = -4; gz <= 4; gz++) {
    for (let gx = -4; gx <= 4; gx++) {
      const ax = (gx + 0.5) * CELL;
      const az = (gz + 0.5) * CELL;
      if (w.isSolidAt(ax, az)) continue;
      for (let k = 0; k < 72; k++) {
        const a = (k * Math.PI) / 36;
        const bx = ax + Math.cos(a) * len;
        const bz = az + Math.sin(a) * len;
        if (w.isSolidAt(bx, bz)) continue;
        if (w.lineOfSight(ax, y, az, bx, y, bz)) return { ax, az, bx, bz };
      }
    }
  }
  return null;
}

// ---- nutella foot ----------------------------------------------------------

test('foot walks to a stationary target, splats on it and is then removed', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const ent = foot.create('f1', { x: NEAR_X, z: 0, targetPid: 'p1' }, ctx);

  const removedAt = runUntilRemoved(ctx, ent, foot, CFG.FOOT.LIFETIME_MS);
  assert.notEqual(removedAt, null, 'foot is removed');

  const hits = ctx.events.filter((e) => e.ev.e === 'nutellaHit');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].toPid, 'p1');
  assert.deepEqual(hits[0].ev, { e: 'nutellaHit', pid: 'p1' });

  const sfx = ctx.events.filter((e) => e.ev.e === 'sfx' && e.ev.name === 'nutella');
  assert.equal(sfx.length, 1);
  assert.equal(ent.hit, true);
  assert.equal(ent.s, 'leave');
  assert.ok(removedAt - hits[0].at >= CFG.FOOT.LEAVE_MS, 'removed only after LEAVE_MS');
  assert.equal(ctx.kills.length, 0, 'the foot is never lethal');
  assert.equal(p.alive, true);
});

test('foot gives up without a hit after LIFETIME_MS when the target flees faster', () => {
  const cfg = { ...CFG, FOOT: { ...CFG.FOOT, LIFETIME_MS: 1000, LEAVE_MS: 600 } };
  const ctx = makeCtx(world, cfg);
  const p = addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const ent = foot.create('f1', { x: NEAR_X, z: 0, targetPid: 'p1' }, ctx);

  // The target runs west at 10 m/s, faster than the foot's 6 m/s.
  let removedAt = null;
  for (let i = 0; i < 100; i++) {
    ctx.t += STEP_MS;
    p.x -= 1;
    if (!foot.update(ent, DT, ctx)) {
      removedAt = ctx.t;
      break;
    }
  }

  assert.equal(ctx.events.filter((e) => e.ev.e === 'nutellaHit').length, 0, 'no hit');
  assert.equal(ent.hit, false);
  assert.notEqual(removedAt, null);
  assert.ok(removedAt >= cfg.FOOT.LIFETIME_MS && removedAt <= cfg.FOOT.LIFETIME_MS + cfg.FOOT.LEAVE_MS + 200,
    `removed around LIFETIME_MS + LEAVE_MS, got ${removedAt}`);
});

test('foot leaves when its target dies', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const ent = foot.create('f1', { x: NEAR_X, z: 0, targetPid: 'p1' }, ctx);

  p.alive = false;
  assert.equal(foot.update(ent, DT, ctx), true);
  assert.equal(ent.s, 'leave');

  const removedAt = runUntilRemoved(ctx, ent, foot, 2000);
  assert.notEqual(removedAt, null);
  assert.equal(ctx.events.filter((e) => e.ev.e === 'nutellaHit').length, 0);
});

// ---- wall character ----------------------------------------------------------

test('interacting with a wallchar spawns a bond for that player', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const wc = wallchar.create('w1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);

  assert.equal(wallchar.onInteract(wc, 'p1', ctx), true);
  assert.equal(wc.s, 'used');

  const sfx = ctx.events.filter((e) => e.ev.e === 'sfx' && e.ev.name === 'whatsapp');
  assert.equal(sfx.length, 1);
  assert.equal(sfx[0].toPid, null);
  assert.equal(sfx[0].ev.y, 1.5);

  const bonds = ctx.entsOfKind('bond');
  assert.equal(bonds.length, 1);
  assert.equal(bonds[0].owner, 'p1');
  assert.equal(bonds[0].s, 'follow');
  assert.ok(Math.hypot(bonds[0].x - p.x, bonds[0].z - p.z) <= 6, 'bond spawns near the player');

  const spawned = ctx.events.filter((e) => e.ev.e === 'bondSpawned');
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].ev, { e: 'bondSpawned', id: bonds[0].id, pid: 'p1' });
});

test('a second interaction with a used wallchar is a no-op', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const wc = wallchar.create('w1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);

  assert.equal(wallchar.onInteract(wc, 'p1', ctx), true);
  assert.equal(wallchar.onInteract(wc, 'p1', ctx), false);
  assert.equal(ctx.entsOfKind('bond').length, 1, 'still one bond');
  assert.equal(ctx.events.filter((e) => e.ev.e === 'sfx' && e.ev.name === 'whatsapp').length, 1);
});

test('a player who already has a bond gets a no-op and the wallchar stays idle', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  ctx.spawnEntity('bond', { x: PLAYER_X, z: 1, ownerPid: 'p1' });
  const wc = wallchar.create('w1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);

  assert.equal(wallchar.onInteract(wc, 'p1', ctx), false);
  assert.equal(wc.s, 'idle');
  assert.equal(ctx.entsOfKind('bond').length, 1, 'no second bond');
  assert.equal(ctx.events.length, 0, 'nothing emitted');
});

test('a bond that is leaving does not block a new one', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const old = ctx.spawnEntity('bond', { x: PLAYER_X, z: 1, ownerPid: 'p1' });
  bond.dismiss(old);
  const wc = wallchar.create('w1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);

  assert.equal(wallchar.onInteract(wc, 'p1', ctx), true);
  assert.equal(ctx.entsOfKind('bond').length, 2);
});

test('a dead player cannot use a wallchar', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', PLAYER_X, 0, 0).alive = false;
  const wc = wallchar.create('w1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);

  assert.equal(wallchar.onInteract(wc, 'p1', ctx), false);
  assert.equal(wc.s, 'idle');
});

test('a used wallchar is removed after USED_MS', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const wc = wallchar.create('w1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);
  wallchar.onInteract(wc, 'p1', ctx);

  const removedAt = runUntilRemoved(ctx, wc, wallchar, CFG.WALLCHAR.USED_MS + 1000);
  assert.notEqual(removedAt, null);
  const usedAt = ctx.events.find((e) => e.ev.e === 'sfx').at;
  const elapsed = removedAt - usedAt;
  assert.ok(elapsed >= CFG.WALLCHAR.USED_MS && elapsed <= CFG.WALLCHAR.USED_MS + STEP_MS,
    `removed after USED_MS, got ${elapsed}`);
});

test('an idle wallchar is removed when every alive player is far away', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', 300, 300, 0);
  const wc = wallchar.create('w1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);

  assert.equal(wallchar.update(wc, DT, ctx), false);
});

test('a wallchar faces its wall normal', () => {
  const wc = wallchar.create('w1', { x: 0, z: 0, nx: 1, nz: 0 });
  assert.ok(Math.abs(wc.ry - Math.PI / 2) < 1e-9);
});

// ---- bond (007) --------------------------------------------------------------

test('a bond follows its owner and ends within 4 m after 5 s', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', -2, 0, 0);
  const ent = bond.create('b1', { x: -4, z: 2, ownerPid: 'p1' }, ctx);
  ctx.ents.set('b1', ent);

  assert.equal(tick(ctx, ent, bond, 5000), true);
  assert.equal(ent.s, 'follow');
  assert.ok(Math.hypot(ent.x - p.x, ent.z - p.z) <= 4, `ends within 4 m, got ${Math.hypot(ent.x - p.x, ent.z - p.z)}`);
});

test('a bond teleports back when more than 25 m from its owner', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', -2, 0, 0);
  const ent = bond.create('b1', { x: -4, z: 2, ownerPid: 'p1' }, ctx);
  ctx.ents.set('b1', ent);

  p.x = 300;
  p.z = 300;
  assert.equal(bond.update(ent, DT, ctx), true);
  const d = Math.hypot(ent.x - p.x, ent.z - p.z);
  assert.ok(d <= 6, `teleported next to the owner, distance ${d}`);
});

test('a bond shoots a chaser in line of sight at 15 m, then kills it at about KILL_MS', () => {
  const pair = findOpenPair(world, 15, CFG.BOND.LOS_Y);
  assert.ok(pair, 'the seed should have an open pair 15 m apart');
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', pair.ax, pair.az, 0);
  const b = bond.create('b1', { x: pair.ax, z: pair.az, ownerPid: 'p1' }, ctx);
  ctx.ents.set('b1', b);
  const c = chaser.create('g1', { x: pair.bx, z: pair.bz }, ctx);
  ctx.ents.set('g1', c);

  // Run only until the kill, so the bond's position reflects its time as a shooter.
  for (let i = 0; i < 15 && ctx.killed.length === 0; i++) {
    ctx.t += STEP_MS;
    bond.update(b, DT, ctx);
  }

  const shots = ctx.events.filter((e) => e.ev.e === 'shot');
  assert.ok(shots.length >= 2, `several shots before the kill, got ${shots.length}`);
  assert.deepEqual(
    { id: shots[0].ev.id, tx: shots[0].ev.tx, tz: shots[0].ev.tz, y: shots[0].ev.y },
    { id: 'b1', tx: r2(pair.bx), tz: r2(pair.bz), y: 1.4 },
  );
  assert.equal(ctx.killed.length, 1);
  assert.deepEqual(
    { id: ctx.killed[0].id, cause: ctx.killed[0].cause, by: ctx.killed[0].by },
    { id: 'g1', cause: 'bond', by: 'p1' },
  );
  const killGap = ctx.killed[0].at - shots[0].at;
  assert.ok(killGap >= CFG.BOND.KILL_MS - STEP_MS && killGap <= CFG.BOND.KILL_MS + STEP_MS,
    `kill about KILL_MS after the first shot, got ${killGap}`);
  assert.equal(ctx.ents.has('g1'), false, 'the chaser is gone');
  assert.equal(b.x, pair.ax, 'the bond stands still while it shoots');
  assert.equal(b.z, pair.az);
});

test('a bond does not shoot through a wall', () => {
  const wall = findWallBetween(world);
  assert.ok(wall, 'seed 42 should have a wall with open cells on both sides');
  const { gx, gz } = wall;
  const z = (gz + 0.5) * CELL;
  const bx = (gx - 2 + 0.5) * CELL;
  const cx = (gx + 2 + 0.5) * CELL;

  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', bx, z, 0);
  const b = bond.create('b1', { x: bx, z, ownerPid: 'p1' }, ctx);
  ctx.ents.set('b1', b);
  ctx.ents.set('g1', chaser.create('g1', { x: cx, z }, ctx));

  assert.equal(world.lineOfSight(bx, CFG.BOND.LOS_Y, z, cx, CFG.BOND.LOS_Y, z), false);
  tick(ctx, b, bond, 2000);

  assert.equal(ctx.events.filter((e) => e.ev.e === 'shot').length, 0, 'no shots through the wall');
  assert.equal(ctx.killed.length, 0);
  assert.notEqual(b.s, 'shoot');
});

test('a bond leaves when its owner dies and is removed after LEAVE_MS', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', -2, 0, 0);
  const ent = bond.create('b1', { x: -4, z: 2, ownerPid: 'p1' }, ctx);

  // Owner dies at ctx.t = 0; the bond starts leaving on that same update.
  p.alive = false;
  assert.equal(bond.update(ent, DT, ctx), true);
  assert.equal(ent.s, 'leave');

  const removedAt = runUntilRemoved(ctx, ent, bond, 2000);
  assert.equal(removedAt, CFG.BOND.LEAVE_MS, 'removed exactly after LEAVE_MS');
});

test('a bond leaves when its lifetime is over', () => {
  const cfg = { ...CFG, BOND: { ...CFG.BOND, LIFETIME_MS: 1000, LEAVE_MS: 500 } };
  const ctx = makeCtx(world, cfg);
  addPlayer(ctx, 'p1', -2, 0, 0);
  const ent = bond.create('b1', { x: -4, z: 2, ownerPid: 'p1' }, ctx);

  tick(ctx, ent, bond, 1000);
  assert.equal(ent.s, 'follow');
  tick(ctx, ent, bond, 200);
  assert.equal(ent.s, 'leave');

  const removedAt = runUntilRemoved(ctx, ent, bond, 2000);
  assert.notEqual(removedAt, null);
  assert.ok(removedAt >= 1400 && removedAt <= 1700, `removed about LIFETIME_MS + LEAVE_MS, got ${removedAt}`);
});

test('dismiss sends a bond to leave, and it is removed after LEAVE_MS', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', -2, 0, 0);
  const ent = bond.create('b1', { x: -4, z: 2, ownerPid: 'p1' }, ctx);

  bond.dismiss(ent);
  assert.equal(ent.s, 'leave');
  assert.equal(bond.update(ent, DT, ctx), true);

  const removedAt = runUntilRemoved(ctx, ent, bond, 2000);
  assert.notEqual(removedAt, null);
});

test('dismiss is a no-op on a bond that is already leaving', () => {
  const ent = bond.create('b1', { x: 0, z: 0, ownerPid: 'p1' });
  bond.dismiss(ent);
  ent.leaveT = 300;
  bond.dismiss(ent);
  assert.equal(ent.leaveT, 300, 'leaveT is not reset');
});

test('a bond snapshot carries its owner', () => {
  const ent = bond.create('b1', { x: 1, z: 2, ownerPid: 'p9' });
  const snap = bond.toSnap(ent);
  assert.equal(snap.k, 'bond');
  assert.equal(snap.o, 'p9');
  assert.equal(snap.s, 'follow');
});

// ---- rabbit ------------------------------------------------------------------

const NOISE_NAME = /^noises\/noise(0[1-9]|1[01])$/;

test('rabbit is inactive until a player presses E', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', 2, 0, 0);
  const ent = rabbit.create('r1', { x: PLAYER_X, z: 0 }, ctx);

  assert.equal(tick(ctx, ent, rabbit, 10000), true);
  assert.equal(ent.s, 'idle');
  assert.equal(ctx.events.filter((e) => e.ev.e === 'sfx').length, 0, 'no noises before E');
});

test('rabbit emits noises during its 20 s with valid names and positions', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', 2, 0, 0);
  const ent = rabbit.create('r1', { x: PLAYER_X, z: 0 }, ctx);

  assert.equal(rabbit.onInteract(ent, 'p1', ctx), true);
  assert.equal(ent.s, 'active');

  tick(ctx, ent, rabbit, CFG.RABBIT.ACTIVE_MS - STEP_MS);
  const noises = ctx.events.filter((e) => e.ev.e === 'sfx' && e.ev.name.startsWith('noises/'));
  assert.ok(noises.length >= 5, `noises during 20 s, got ${noises.length}`);
  for (const n of noises) {
    assert.match(n.ev.name, NOISE_NAME);
    assert.equal(n.toPid, null);
    assert.equal(n.ev.y, 0.8);
    assert.equal(n.ev.x, r2(ent.x));
    assert.equal(n.ev.z, r2(ent.z));
  }
  for (let i = 1; i < noises.length; i++) {
    const gap = noises[i].at - noises[i - 1].at;
    assert.ok(gap >= CFG.RABBIT.NOISE_MIN_MS - STEP_MS && gap <= CFG.RABBIT.NOISE_MAX_MS + STEP_MS,
      `gap between noises within 1..3 s, got ${gap}`);
  }
});

test('rabbit stops making noise after ACTIVE_MS, goes masked and is removed after LINGER_MS', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', 2, 0, 0);
  const ent = rabbit.create('r1', { x: PLAYER_X, z: 0 }, ctx);
  rabbit.onInteract(ent, 'p1', ctx);

  let steps = 0;
  while (ent.s === 'active' && steps < 400) {
    ctx.t += STEP_MS;
    rabbit.update(ent, DT, ctx);
    steps++;
  }
  assert.equal(ent.s, 'done');
  const noisesAtDone = ctx.events.filter((e) => e.ev.e === 'sfx').length;

  assert.equal(tick(ctx, ent, rabbit, CFG.RABBIT.LINGER_MS - 2 * STEP_MS), true, 'still lingering');
  assert.equal(ctx.events.filter((e) => e.ev.e === 'sfx').length, noisesAtDone, 'silent after ACTIVE_MS');

  const removedAt = runUntilRemoved(ctx, ent, rabbit, 2 * CFG.RABBIT.LINGER_MS);
  assert.notEqual(removedAt, null, 'removed after LINGER_MS');
});

test('a second E press on the rabbit is a no-op', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', 2, 0, 0);
  addPlayer(ctx, 'p2', 3, 0, 0);
  const ent = rabbit.create('r1', { x: PLAYER_X, z: 0 }, ctx);

  assert.equal(rabbit.onInteract(ent, 'p1', ctx), true);
  tick(ctx, ent, rabbit, 5000);
  const activeT = ent.activeT;

  assert.equal(rabbit.onInteract(ent, 'p2', ctx), false, 'second player: no-op');
  assert.equal(rabbit.onInteract(ent, 'p1', ctx), false, 'same player: no-op');
  assert.equal(ent.s, 'active');
  assert.equal(ent.activeT, activeT, 'the timer is not reset');
});

test('E after the rabbit is done is a no-op', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', 2, 0, 0);
  const ent = rabbit.create('r1', { x: PLAYER_X, z: 0 }, ctx);
  rabbit.onInteract(ent, 'p1', ctx);
  tick(ctx, ent, rabbit, CFG.RABBIT.ACTIVE_MS + STEP_MS);
  assert.equal(ent.s, 'done');

  assert.equal(rabbit.onInteract(ent, 'p1', ctx), false);
  assert.equal(ent.s, 'done');
});

test('a dead player cannot activate the rabbit', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', 2, 0, 0).alive = false;
  const ent = rabbit.create('r1', { x: PLAYER_X, z: 0 }, ctx);

  assert.equal(rabbit.onInteract(ent, 'p1', ctx), false);
  assert.equal(ent.s, 'idle');
});

test('an idle rabbit is removed after LIFETIME_MS', () => {
  const cfg = { ...CFG, RABBIT: { ...CFG.RABBIT, LIFETIME_MS: 3000 } };
  const ctx = makeCtx(world, cfg);
  addPlayer(ctx, 'p1', 2, 0, 0);
  const ent = rabbit.create('r1', { x: PLAYER_X, z: 0 }, ctx);

  const removedAt = runUntilRemoved(ctx, ent, rabbit, 10000);
  assert.ok(removedAt >= 3000 && removedAt <= 3000 + STEP_MS, `removed at LIFETIME_MS, got ${removedAt}`);
});

test('a rabbit is removed when every alive player is farther than DESPAWN_DIST', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', 2, 0, 0);
  const ent = rabbit.create('r1', { x: PLAYER_X, z: 0 }, ctx);

  assert.equal(rabbit.update(ent, DT, ctx), true);
  p.x = 300;
  p.z = 300;
  assert.equal(rabbit.update(ent, DT, ctx), false);
});

test('rabbit snapshot has kind rabbit and the current state', () => {
  const ctx = makeCtx(world);
  addPlayer(ctx, 'p1', 2, 0, 0);
  const ent = rabbit.create('r1', { x: 1, z: 2 }, ctx);
  assert.deepEqual(
    { k: rabbit.toSnap(ent).k, s: rabbit.toSnap(ent).s },
    { k: 'rabbit', s: 'idle' },
  );
  rabbit.onInteract(ent, 'p1', ctx);
  assert.equal(rabbit.toSnap(ent).s, 'active');
});

// ---- preacher --------------------------------------------------------------

test('preacher recites on spawn, veils its target on touch and is then removed', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const ent = preacher.create('x1', { x: NEAR_X, z: 0, targetPid: 'p1' }, ctx);

  const removedAt = runUntilRemoved(ctx, ent, preacher, CFG.PREACHER.LIFETIME_MS);
  assert.notEqual(removedAt, null, 'preacher is removed');

  const hits = ctx.events.filter((e) => e.ev.e === 'veilHit');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].toPid, 'p1');
  assert.deepEqual(hits[0].ev, { e: 'veilHit', pid: 'p1' });

  const voice = ctx.events.filter((e) => e.ev.e === 'sfx' && e.ev.name === 'profeta');
  assert.ok(voice.length >= 1, 'recites at least once');
  assert.equal(ctx.kills.length, 0, 'the preacher is never lethal');
  assert.equal(p.alive, true);
  assert.equal(ent.s, 'leave');
});

test('preacher leaves when its target dies', () => {
  const ctx = makeCtx(world);
  const p = addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  const ent = preacher.create('x1', { x: NEAR_X, z: 0, targetPid: 'p1' }, ctx);
  assert.equal(preacher.update(ent, DT, ctx), true);
  p.alive = false;
  preacher.update(ent, DT, ctx);
  assert.equal(ent.s, 'leave');
  assert.equal(ctx.events.filter((e) => e.ev.e === 'veilHit').length, 0);
});

// ---- vale ------------------------------------------------------------------

test('vale says vale / vale_vale while chasing, hurts its target once on touch and leaves', () => {
  const ctx = makeCtx(world);
  const pl = addPlayer(ctx, 'p1', PLAYER_X, 0, 0);
  pl.hp = 100;
  const ent = vale.create('v1', { x: NEAR_X, z: 0, targetPid: 'p1' }, ctx);
  const removedAt = runUntilRemoved(ctx, ent, vale, CFG.VALE.LIFETIME_MS);
  assert.notEqual(removedAt, null, 'vale is removed');
  assert.equal(ctx.damages.length, 1);
  assert.equal(ctx.damages[0].amount, CFG.VALE.DAMAGE);
  assert.equal(ctx.damages[0].cause, 'vale');
  const says = ctx.events.filter((e) => e.ev.e === 'sfx' && (e.ev.name === 'vale' || e.ev.name === 'vale_vale'));
  assert.ok(says.length >= 1, 'says something');
  assert.equal(pl.alive, true);
});
