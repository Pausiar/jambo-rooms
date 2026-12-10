import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as vending from '../../src/sim/entities/vending.js';
import * as bread from '../../src/sim/entities/bread.js';
import { CFG } from '../../src/config.js';

const DT = 0.1; // seconds per step
const STEP_MS = DT * 1000;

// Fake SimContext: records emits, applyBuff and heal calls, keeps players in a Map, manual clock in ms.
function makeCtx(cfg = CFG) {
  const ctx = {
    cfg,
    t: 0,
    players: new Map(),
    events: [],
    buffs: [],
    heals: [],
    now() {
      return ctx.t;
    },
    alivePlayers() {
      return [...ctx.players.values()].filter((p) => p.alive);
    },
    emit(ev, toPid = null) {
      ctx.events.push({ ev, toPid, at: ctx.t });
    },
    applyBuff(pid, kind, ms, mult) {
      ctx.buffs.push({ pid, kind, ms, mult });
    },
    heal(pid, amount, cause) {
      ctx.heals.push({ pid, amount, cause });
    },
  };
  return ctx;
}

function addPlayer(ctx, id, x, z, { hp = CFG.MAX_HP, alive = true } = {}) {
  const p = { id, x, z, yaw: 0, pitch: 0, alive, hp, cause: null, points: 100 };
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

const sfxEvents = (ctx, name) => ctx.events.filter((e) => e.ev.e === 'sfx' && e.ev.name === name);

// ---------- vending ----------

test('vending: create from nx=1,nz=0 gives ry = pi/2', () => {
  const ctx = makeCtx();
  const v = vending.create('v1', { x: 3, z: 4, nx: 1, nz: 0 }, ctx);
  assert.ok(Math.abs(v.ry - Math.PI / 2) < 1e-12);
  assert.equal(v.kind, 'vending');
  assert.equal(v.s, 'ready');
  assert.equal(v.coolT, 0);
  assert.equal(v.x, 3);
  assert.equal(v.z, 4);
  assert.equal(v.y, 0);
});

test('vending: interact gives cooldown, one applyBuff(fanta, 10000, 1.5), sfx fanta, and returns true', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0);
  const v = vending.create('v1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);

  assert.equal(vending.onInteract(v, 'p1', ctx), true);
  assert.equal(v.s, 'cooldown');
  assert.equal(v.coolT, CFG.VENDING.COOLDOWN_MS);
  assert.deepEqual(ctx.buffs, [{ pid: 'p1', kind: 'fanta', ms: 10000, mult: 1.5 }]);

  const sfx = sfxEvents(ctx, 'fanta');
  assert.equal(sfx.length, 1);
  assert.equal(sfx[0].toPid, null);
  assert.deepEqual(sfx[0].ev, { e: 'sfx', name: 'fanta', x: 2, y: 1, z: 0 });
});

test('vending: a second interact during cooldown returns false with no extra buff', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0);
  addPlayer(ctx, 'p2', 0, 0);
  const v = vending.create('v1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);

  assert.equal(vending.onInteract(v, 'p1', ctx), true);
  assert.equal(vending.onInteract(v, 'p2', ctx), false);
  assert.equal(ctx.buffs.length, 1);
  assert.equal(sfxEvents(ctx, 'fanta').length, 1);
});

test('vending: after 10 s of updates it is ready with c===0, and c counts down 10 to 1', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0);
  const v = vending.create('v1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);
  vending.onInteract(v, 'p1', ctx);

  assert.equal(vending.toSnap(v).c, 10);

  const seen = [];
  for (let i = 0; i < 100; i++) {
    ctx.t += STEP_MS;
    assert.equal(vending.update(v, DT, ctx), true);
    const c = vending.toSnap(v).c;
    if (seen[seen.length - 1] !== c) seen.push(c);
  }
  // Countdown passes through each whole second from 10 down to 1, then 0 when ready.
  assert.deepEqual(seen, [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  assert.equal(v.s, 'ready');
  assert.equal(v.coolT, 0);
  assert.equal(vending.toSnap(v).c, 0);
});

test('vending: a dead player is a no-op (no state change, no buff, no sfx)', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0, { alive: false, hp: 0 });
  const v = vending.create('v1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);

  assert.equal(vending.onInteract(v, 'p1', ctx), false);
  assert.equal(v.s, 'ready');
  assert.equal(v.coolT, 0);
  assert.equal(ctx.buffs.length, 0);
  assert.equal(ctx.events.length, 0);
});

test('vending: a missing player is a no-op', () => {
  const ctx = makeCtx();
  const v = vending.create('v1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);
  assert.equal(vending.onInteract(v, 'ghost', ctx), false);
  assert.equal(v.s, 'ready');
});

test('vending: despawns when every player is more than 100 m away', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 101, 0);
  const v = vending.create('v1', { x: 0, z: 0, nx: 0, nz: 1 }, ctx);

  assert.equal(vending.update(v, DT, ctx), false);
});

test('vending: stays while one player is within DESPAWN_DIST, even when another is far', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'far', 500, 500);
  addPlayer(ctx, 'near', 10, 0);
  const v = vending.create('v1', { x: 0, z: 0, nx: 0, nz: 1 }, ctx);

  assert.equal(vending.update(v, DT, ctx), true);
});

test('vending: a cooldown machine still despawns when far away', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0);
  const v = vending.create('v1', { x: 2, z: 0, nx: -1, nz: 0 }, ctx);
  vending.onInteract(v, 'p1', ctx);
  ctx.players.get('p1').x = 300;

  assert.equal(vending.update(v, DT, ctx), false);
});

// ---------- bread ----------

test('bread: interact at hp 50 heals 20 with cause bocata, becomes eaten, emits sfx bocata, next update returns false', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0, { hp: 50 });
  const b = bread.create('b1', { x: 2, z: 0, ry: 0.3 }, ctx);

  assert.equal(bread.onInteract(b, 'p1', ctx), true);
  assert.deepEqual(ctx.heals, [{ pid: 'p1', amount: 20, cause: 'bocata' }]);
  assert.equal(b.s, 'eaten');

  const sfx = sfxEvents(ctx, 'bocata');
  assert.equal(sfx.length, 1);
  assert.deepEqual(sfx[0].ev, { e: 'sfx', name: 'bocata', x: 2, y: 0.5, z: 0 });

  ctx.t += STEP_MS;
  assert.equal(bread.update(b, DT, ctx), false);
});

test('bread: at full hp it returns false, stays idle, and emits nothing', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0, { hp: CFG.MAX_HP });
  const b = bread.create('b1', { x: 2, z: 0 }, ctx);

  assert.equal(bread.onInteract(b, 'p1', ctx), false);
  assert.equal(b.s, 'idle');
  assert.equal(ctx.heals.length, 0);
  assert.equal(ctx.events.length, 0);
});

test('bread: a second interact on an eaten bread is false', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0, { hp: 50 });
  addPlayer(ctx, 'p2', 0, 0, { hp: 50 });
  const b = bread.create('b1', { x: 2, z: 0 }, ctx);

  assert.equal(bread.onInteract(b, 'p1', ctx), true);
  assert.equal(bread.onInteract(b, 'p2', ctx), false);
  assert.equal(ctx.heals.length, 1);
  assert.equal(sfxEvents(ctx, 'bocata').length, 1);
});

test('bread: a dead or missing player is a no-op', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'dead', 0, 0, { hp: 0, alive: false });
  const b = bread.create('b1', { x: 2, z: 0 }, ctx);

  assert.equal(bread.onInteract(b, 'dead', ctx), false);
  assert.equal(bread.onInteract(b, 'ghost', ctx), false);
  assert.equal(b.s, 'idle');
  assert.equal(ctx.heals.length, 0);
});

test('bread: despawns when every player is more than DESPAWN_DIST (90 m) away', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 91, 0);
  const b = bread.create('b1', { x: 0, z: 0 }, ctx);

  assert.equal(bread.update(b, DT, ctx), false);
});

test('bread: despawns after LIFETIME_MS while players stay near', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 1, 0);
  const b = bread.create('b1', { x: 0, z: 0 }, ctx);

  // Still present just before the lifetime ends.
  assert.equal(tick(ctx, b, bread, CFG.BREAD.LIFETIME_MS - 1000), true);
  // Removed once the lifetime is exceeded.
  const removed = tick(ctx, b, bread, 2000);
  assert.equal(removed, false);
  assert.ok(b.age > CFG.BREAD.LIFETIME_MS);
});
