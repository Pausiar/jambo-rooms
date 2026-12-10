import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as jaume from '../../src/sim/entities/jaume.js';
import * as gerard from '../../src/sim/entities/gerard.js';
import * as moto from '../../src/sim/entities/moto.js';
import * as fuet from '../../src/sim/entities/fuet.js';
import * as pepinillos from '../../src/sim/entities/pepinillos.js';
import { createMobView } from '../../src/render/mobViews.js';

const DT = 0.1; // seconds per step
const STEP_MS = DT * 1000;

// Fake SimContext on an open plane (no walls). Records emits, damage, heals, buffs and hooks.
function makeCtx({ cfg = {}, rng = () => 0.5 } = {}) {
  const ctx = {
    cfg,
    rng,
    t: 0,
    players: new Map(),
    events: [],
    damages: [],
    heals: [],
    buffs: [],
    sentToLlosa: [],
    pickles: [],
    world: {
      isSolidCell: () => false,
      lineOfSight: () => true,
      moveCircle: (x, z, dx, dz) => ({ x: x + dx, z: z + dz }),
    },
    now() {
      return ctx.t;
    },
    alivePlayers() {
      return [...ctx.players.values()].filter((p) => p.alive && !p.hidden);
    },
    nearestAlive(x, z) {
      let best = null;
      for (const p of ctx.alivePlayers()) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (!best || d < best.dist) best = { p, dist: d };
      }
      return best;
    },
    emit(ev) {
      ctx.events.push(ev);
    },
    damage(pid, amount, cause) {
      ctx.damages.push({ pid, amount, cause });
    },
    heal(pid, amount, cause) {
      ctx.heals.push({ pid, amount, cause });
    },
    applyBuff(pid, kind, ms, mult) {
      ctx.buffs.push({ pid, kind, ms, mult });
    },
    sendToLlosa(pid) {
      ctx.sentToLlosa.push(pid);
    },
    startPickle(pid) {
      ctx.pickles.push(pid);
    },
  };
  return ctx;
}

function addPlayer(ctx, id, x, z, { alive = true } = {}) {
  const p = { id, x, z, yaw: 0, pitch: 0, alive, hidden: false, hp: 100 };
  ctx.players.set(id, p);
  return p;
}

// Advances the clock and runs update for ms milliseconds, stopping early when update returns false.
function run(ctx, ent, mod, ms) {
  const steps = Math.round(ms / STEP_MS);
  let last = true;
  for (let i = 0; i < steps; i++) {
    ctx.t += STEP_MS;
    last = mod.update(ent, DT, ctx);
    if (!last) break;
  }
  return last;
}

const sfx = (ctx, name) => ctx.events.filter((e) => e.e === 'sfx' && e.name === name);

// Counts `name` sfx emitted while running `fn`.
function countDuring(ctx, name, fn) {
  const before = sfx(ctx, name).length;
  fn();
  return sfx(ctx, name).length - before;
}

// ---------- jaume ----------

test('jaume: create emits one jaume sfx and waits 4 s before moving', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 10, 0);
  const j = jaume.create('j1', { x: 0, z: 0, ry: 0, targetPid: 'p1' }, ctx);
  assert.equal(sfx(ctx, 'jaume').length, 1);
  assert.equal(j.kind, 'jaume');
  assert.equal(j.s, 'wait');

  run(ctx, j, jaume, 3900);
  assert.equal(j.s, 'wait');
  assert.equal(j.x, 0);
  assert.equal(j.z, 0);

  run(ctx, j, jaume, 300);
  assert.equal(j.s, 'chase');
  assert.ok(j.x > 0, 'moved toward the target after the wait');
});

test('jaume: toSnap reports the seconds left of the wait (ceil) and the state', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 10, 0);
  const j = jaume.create('j1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  assert.equal(jaume.toSnap(j).w, 4);
  run(ctx, j, jaume, 1000);
  assert.equal(jaume.toSnap(j).w, 3);
  run(ctx, j, jaume, 3000);
  const snap = jaume.toSnap(j);
  assert.equal(snap.k, 'jaume');
  assert.equal(snap.s, 'chase');
  assert.equal(snap.w, 0);
  assert.equal(snap.y, 0);
});

test('jaume: cfg.JAUME overrides the wait time', () => {
  const ctx = makeCtx({ cfg: { JAUME: { WAIT_MS: 1000 } } });
  addPlayer(ctx, 'p1', 10, 0);
  const j = jaume.create('j1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  run(ctx, j, jaume, 1100);
  assert.equal(j.s, 'chase');
});

test('jaume: touching the target calls sendToLlosa once, leaves, then despawns after 1 s', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 3, 0);
  const j = jaume.create('j1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  run(ctx, j, jaume, 4000);
  assert.equal(j.s, 'chase');

  // Chase until the touch happens.
  let alive = true;
  for (let i = 0; i < 200 && j.s === 'chase'; i++) {
    ctx.t += STEP_MS;
    alive = jaume.update(j, DT, ctx);
  }
  assert.equal(j.s, 'leave');
  assert.equal(alive, true);
  assert.deepEqual(ctx.sentToLlosa, ['p1']);

  // Further updates never call sendToLlosa again, and it despawns after ~1 s.
  assert.equal(run(ctx, j, jaume, 500), true);
  assert.equal(run(ctx, j, jaume, 700), false);
  assert.deepEqual(ctx.sentToLlosa, ['p1']);
  assert.equal(jaume.toSnap(j).s, 'leave');
});

test('jaume: a dead target is replaced by the nearest alive player', () => {
  const ctx = makeCtx();
  const p1 = addPlayer(ctx, 'p1', 6, 0);
  addPlayer(ctx, 'p2', -30, 0);
  const j = jaume.create('j1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  run(ctx, j, jaume, 4000);
  p1.alive = false;
  run(ctx, j, jaume, 100);
  assert.equal(j.targetPid, 'p2');
  assert.equal(j.s, 'chase');
});

test('jaume: gives up after 60 s of chasing with nobody to chase', () => {
  const ctx = makeCtx();
  const j = jaume.create('j1', { x: 0, z: 0, targetPid: null }, ctx);
  run(ctx, j, jaume, 4000); // wait
  assert.equal(run(ctx, j, jaume, 59000), true);
  assert.equal(j.s, 'chase');
  // Crosses the 60 s give-up mark within the next couple of seconds.
  for (let i = 0; i < 30 && j.s === 'chase'; i++) {
    ctx.t += STEP_MS;
    jaume.update(j, DT, ctx);
  }
  assert.equal(j.s, 'leave');
  assert.equal(run(ctx, j, jaume, 1100), false);
  assert.equal(ctx.sentToLlosa.length, 0);
});

test('jaume: is not interactive and never damages', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 2, 0);
  const j = jaume.create('j1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  assert.equal(jaume.onInteract(j, 'p1', ctx), false);
  run(ctx, j, jaume, 9000);
  assert.equal(ctx.damages.length, 0);
});

// ---------- gerard ----------

test('gerard: emits trompeta at once and then every 3.5 s, never damages', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0);
  const g = gerard.create('g1', { x: 9, z: 0, targetPid: 'p1' }, ctx);
  assert.equal(sfx(ctx, 'trompeta').length, 1);
  assert.equal(sfx(ctx, 'trompeta')[0].x, 9);

  const extra = countDuring(ctx, 'trompeta', () => run(ctx, g, gerard, 14900));
  assert.equal(extra, 4); // at 3.5, 7, 10.5 and 14 s
  assert.equal(ctx.damages.length, 0);
});

test('gerard: keeps 4-7 m from its target and faces it', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0);
  const g = gerard.create('g1', { x: 9, z: 0, targetPid: 'p1' }, ctx);
  run(ctx, g, gerard, 10000);
  const d = Math.hypot(g.x, g.z);
  assert.ok(d >= 3.5 && d <= 7.5, `distance ${d.toFixed(2)} should be 4-7 m`);
  // Forward vector for yaw ry is (-sin ry, -cos ry); it should point at the target (origin).
  const fx = -Math.sin(g.ry);
  const fz = -Math.cos(g.ry);
  const dot = (fx * -g.x + fz * -g.z) / d;
  assert.ok(dot > 0.95, `facing dot ${dot.toFixed(3)}`);
});

test('gerard: leaves after 15 s and despawns 600 ms later', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0);
  const g = gerard.create('g1', { x: 9, z: 0, targetPid: 'p1' }, ctx);
  assert.equal(g.s, 'play');
  run(ctx, g, gerard, 14900);
  assert.equal(g.s, 'play');
  run(ctx, g, gerard, 200);
  assert.equal(g.s, 'leave');
  assert.equal(gerard.toSnap(g).s, 'leave');
  assert.equal(run(ctx, g, gerard, 400), true);
  assert.equal(run(ctx, g, gerard, 300), false);
  assert.equal(ctx.damages.length, 0);
});

test('gerard: no alive player means it leaves at once', () => {
  const ctx = makeCtx();
  const g = gerard.create('g1', { x: 9, z: 0, targetPid: null }, ctx);
  run(ctx, g, gerard, 100);
  assert.equal(g.s, 'leave');
});

// ---------- moto ----------

test('moto: revs at spawn (sfx moto_rev), then charges', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 100, 0);
  const m = moto.create('m1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  assert.equal(sfx(ctx, 'moto_rev').length, 1);
  assert.equal(m.s, 'rev');
  run(ctx, m, moto, 1000);
  assert.equal(m.s, 'rev');
  run(ctx, m, moto, 300);
  assert.equal(m.s, 'charge');
});

test('moto: stalls after 4-7 s of charging, then revs and charges again', () => {
  const ctx = makeCtx({ rng: () => 0 }); // charge limit = CHARGE_MIN_MS = 4 s
  addPlayer(ctx, 'p1', 200, 0);
  const m = moto.create('m1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  run(ctx, m, moto, 1200);
  assert.equal(m.s, 'charge');
  run(ctx, m, moto, 4000);
  assert.equal(m.s, 'stall');
  assert.equal(sfx(ctx, 'moto_stall').length, 1);

  const stillX = m.x;
  run(ctx, m, moto, 2400);
  assert.equal(m.s, 'stall');
  assert.equal(m.x, stillX, 'stalled moto does not move');

  run(ctx, m, moto, 200);
  assert.equal(m.s, 'rev');
  run(ctx, m, moto, 1300);
  assert.equal(m.s, 'charge');
  assert.equal(ctx.damages.length, 0);
});

test('moto: a hit does exactly 50 damage then retargets to another player', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0.8, 0);
  addPlayer(ctx, 'p2', 40, 0);
  const m = moto.create('m1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  run(ctx, m, moto, 1200); // rev, then charge
  assert.equal(m.s, 'charge');
  run(ctx, m, moto, 100); // first charge step reaches the target

  assert.deepEqual(ctx.damages, [{ pid: 'p1', amount: 50, cause: 'moto' }]);
  assert.equal(sfx(ctx, 'moto_hit').length, 1);
  assert.equal(m.lastHitPid, 'p1');
  assert.equal(m.targetPid, 'p2');
  assert.equal(m.s, 'rev');
});

test('moto: with nobody else left it orbits the last hit player for 20 s, without more hits', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0.8, 0);
  const m = moto.create('m1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  run(ctx, m, moto, 1300);
  run(ctx, m, moto, 100);
  assert.equal(m.s, 'orbit');
  assert.equal(ctx.damages.length, 1);

  run(ctx, m, moto, 10000);
  assert.equal(m.s, 'orbit');
  // Orbit radius is 25-30 m around the victim, and the moto is not on top of them.
  const d = Math.hypot(m.x - 0.8, m.z);
  assert.ok(d > 20 && d < 35, `orbit distance ${d.toFixed(1)}`);

  run(ctx, m, moto, 10100);
  assert.notEqual(m.s, 'orbit');
  assert.equal(ctx.damages.length >= 1, true);
});

test('moto: despawns after 10 s with no alive player within 150 m', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 500, 0);
  const m = moto.create('m1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  assert.equal(run(ctx, m, moto, 9000), true);
  assert.equal(run(ctx, m, moto, 1500), false);
});

test('moto: despawns after 120 s of age', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 10, 0);
  const m = moto.create('m1', { x: 0, z: 0, targetPid: 'p1' }, ctx);
  m.age = 119950;
  assert.equal(run(ctx, m, moto, 200), false);
});

test('moto: is not interactive', () => {
  const ctx = makeCtx();
  const m = moto.create('m1', { x: 0, z: 0, targetPid: null }, ctx);
  assert.equal(moto.onInteract(m, 'p1', ctx), false);
});

// ---------- fuet ----------

test('fuet: eating heals to full, applies the 2 s slow, and is removed', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0.5, 0);
  const f = fuet.create('f1', { x: 0, z: 0, ry: 0 });
  assert.equal(fuet.onInteract(f, 'p1', ctx), true);
  assert.equal(f.s, 'eaten');
  assert.equal(ctx.heals.length, 1);
  assert.equal(ctx.heals[0].pid, 'p1');
  assert.equal(ctx.heals[0].amount, 999);
  assert.equal(ctx.heals[0].cause, 'fuet');
  assert.deepEqual(ctx.buffs, [{ pid: 'p1', kind: 'fuet', ms: 2000, mult: 0.5 }]);
  assert.equal(sfx(ctx, 'bocata').length, 1);

  assert.equal(fuet.onInteract(f, 'p1', ctx), false);
  assert.equal(fuet.update(f, DT, ctx), false);
});

test('fuet: a dead player cannot eat it, and it despawns when everyone is 90 m away', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0, 0, { alive: false });
  const f = fuet.create('f1', { x: 0, z: 0, ry: 0 });
  assert.equal(fuet.onInteract(f, 'p1', ctx), false);
  assert.equal(f.s, 'idle');

  ctx.players.get('p1').alive = true;
  ctx.players.get('p1').x = 95;
  assert.equal(fuet.update(f, DT, ctx), false);
});

// ---------- pepinillos ----------

test('pepinillos: interacting calls startPickle, marks the jar taken and removes it', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 0.5, 0);
  const jar = pepinillos.create('pj1', { x: 0, z: 0, ry: 0 });
  assert.equal(pepinillos.onInteract(jar, 'p1', ctx), true);
  assert.deepEqual(ctx.pickles, ['p1']);
  assert.equal(jar.s, 'taken');
  assert.equal(sfx(ctx, 'hum').length, 1);
  assert.equal(pepinillos.update(jar, DT, ctx), false);
});

test('pepinillos: without startPickle the jar stays on the floor', () => {
  const ctx = makeCtx();
  delete ctx.startPickle;
  addPlayer(ctx, 'p1', 0.5, 0);
  const jar = pepinillos.create('pj1', { x: 0, z: 0, ry: 0 });
  assert.equal(pepinillos.onInteract(jar, 'p1', ctx), false);
  assert.equal(jar.s, 'idle');
});

test('pepinillos: lifetime 240 s and 100 m despawn distance', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 1, 0);
  const jar = pepinillos.create('pj1', { x: 0, z: 0, ry: 0 });
  assert.equal(run(ctx, jar, pepinillos, 239000), true);
  assert.equal(run(ctx, jar, pepinillos, 2000), false);

  const far = makeCtx();
  addPlayer(far, 'p1', 150, 0);
  const jar2 = pepinillos.create('pj2', { x: 0, z: 0, ry: 0 });
  assert.equal(pepinillos.update(jar2, DT, far), false);
});

// ---------- snapshots ----------

test('snapshots carry id, kind, position and state for every new mob', () => {
  const ctx = makeCtx();
  addPlayer(ctx, 'p1', 10, 0);
  const cases = [
    [jaume, jaume.create('a', { x: 1, z: 2, ry: 0.5, targetPid: 'p1' }, ctx), 'jaume'],
    [gerard, gerard.create('b', { x: 1, z: 2, targetPid: 'p1' }, ctx), 'gerard'],
    [moto, moto.create('c', { x: 1, z: 2, targetPid: 'p1' }, ctx), 'moto'],
    [fuet, fuet.create('d', { x: 1, z: 2, ry: 0.5 }), 'fuet'],
    [pepinillos, pepinillos.create('e', { x: 1, z: 2, ry: 0.5 }), 'pepinillos'],
  ];
  for (const [mod, ent, k] of cases) {
    const s = mod.toSnap(ent);
    assert.equal(s.id, ent.id);
    assert.equal(s.k, k);
    assert.equal(s.x, 1);
    assert.equal(s.z, 2);
    assert.equal(s.y, 0);
    assert.equal(typeof s.s, 'string');
    assert.equal(mod.KIND, k);
  }
});

// ---------- render views (node-safe paths: no document, so no textures or canvases) ----------

test('mobViews: every kind builds a view and updates through all states without throwing', () => {
  const kinds = ['jaume', 'gerard', 'moto', 'fuet', 'pepinillos'];
  const states = {
    jaume: ['wait', 'chase', 'leave'],
    gerard: ['play', 'leave'],
    moto: ['rev', 'charge', 'stall', 'orbit'],
    fuet: ['idle', 'eaten'],
    pepinillos: ['idle', 'taken'],
  };
  for (const kind of kinds) {
    const view = createMobView(kind);
    assert.ok(view.root instanceof THREE.Object3D, `${kind} root`);
    assert.equal(typeof view.update, 'function');
    for (const s of states[kind]) {
      for (let i = 0; i < 30; i++) {
        view.update({ id: kind + '1', k: kind, x: 0, y: 0, z: 0, ry: 0, s, w: 2 }, 0.05, i * 0.05);
      }
    }
    assert.doesNotThrow(() => view.dispose());
  }
});

test('mobViews: unknown kind throws', () => {
  assert.throws(() => createMobView('nope'), /unknown kind/);
});

test('mobViews: fuet shrinks to nothing after being eaten', () => {
  const view = createMobView('fuet');
  const e = { id: 'f', k: 'fuet', x: 0, y: 0, z: 0, ry: 0, s: 'eaten' };
  for (let i = 0; i < 20; i++) view.update(e, 0.05, i * 0.05); // 1 s, past the 350 ms shrink
  const spinner = view.root.children[0];
  assert.ok(spinner.scale.x < 0.01, `scale ${spinner.scale.x}`);
});
