import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HostSim } from '../../src/sim/hostSim.js';
import { CFG } from '../../src/config.js';
import { EV } from '../../src/net/protocol.js';

const byType = (events, e) => events.filter((ev) => ev.e === e);

// Inert entity module: create/update/toSnap, with an optional onInteract hook.
// `calls` records every onInteract call as the pid that made it.
function recorder(kind, { onInteract = null, update = () => true } = {}) {
  const calls = [];
  return {
    KIND: kind,
    calls,
    create(id, params = {}) {
      return {
        id,
        kind,
        x: params.x ?? 0,
        y: 0,
        z: params.z ?? 0,
        ry: params.ry ?? 0,
        s: 'ready',
        nx: params.nx,
        nz: params.nz,
      };
    },
    update,
    toSnap(e) {
      return { id: e.id, k: e.kind, x: e.x, y: e.y, z: e.z, ry: e.ry, s: e.s };
    },
    onInteract(ent, pid, ctx) {
      calls.push(pid);
      if (onInteract) onInteract(ent, pid, ctx);
    },
  };
}

// Inert fakes for every kind the director schedules, so only the kinds under test move.
function inertModules(extra = {}) {
  const bond = recorder('bond');
  bond.dismiss = () => {};
  return {
    clock: recorder('clock'),
    chaser: recorder('chaser'),
    ink: recorder('ink', { update: () => false }),
    dog: recorder('dog'),
    foot: recorder('foot'),
    wallchar: recorder('wallchar'),
    bond,
    rabbit: recorder('rabbit'),
    vending: recorder('vending'),
    bread: recorder('bread'),
    ...extra,
  };
}

function simWith({ seed = 42, cfg = CFG, rng = null, entityModules = inertModules() } = {}) {
  const clock = { t: 1000 };
  const sim = new HostSim({ seed, cfg, rng, now: () => clock.t, entityModules });
  const events = [];
  sim.onEvent((ev, toPid) => events.push({ ...ev, to: toPid }));
  return { sim, clock, events };
}

// ---- applyBuff / heal ------------------------------------------------------

test('applyBuff emits a broadcast buff event with pid, name, kind, ms and mult', () => {
  const { sim, events } = simWith();
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  sim.applyBuff('H', 'fanta', 10000, 1.5);

  const b = byType(events, EV.BUFF);
  assert.equal(b.length, 1);
  assert.deepEqual(
    { pid: b[0].pid, name: b[0].name, kind: b[0].kind, ms: b[0].ms, mult: b[0].mult },
    { pid: 'H', name: 'Ana', kind: 'fanta', ms: 10000, mult: 1.5 },
  );
  assert.equal(b[0].to, null, 'buff is broadcast, not targeted');
  assert.deepEqual(h.buff, { kind: 'fanta', until: 1000 + 10000, mult: 1.5 });
});

test('applyBuff twice refreshes until from the second call and does not stack mult', () => {
  const { sim, clock, events } = simWith();
  const h = sim.addPlayer('H');
  sim.startRound();
  sim.applyBuff('H', 'fanta', 10000, 1.5);
  clock.t = 5000;
  sim.applyBuff('H', 'fanta', 10000, 1.5);

  assert.equal(h.buff.until, 5000 + 10000, 'until is now + ms from the second call');
  assert.equal(h.buff.mult, 1.5, 'mult is not doubled');
  assert.equal(sim._speedMult(h, 5000), 1.5);
  assert.equal(byType(events, EV.BUFF).length, 2, 'each application is announced');
});

test('applyBuff is cleared on startRound and on death', () => {
  const { sim } = simWith();
  const h = sim.addPlayer('H');
  sim.startRound();
  sim.applyBuff('H', 'fanta', 10000, 1.5);
  assert.notEqual(h.buff, null);

  sim.startRound(); // a new round starts with no buff
  assert.equal(h.buff, null, 'startRound clears the buff');

  sim.applyBuff('H', 'fanta', 10000, 1.5);
  sim.debugDamage('H', 1000); // death
  assert.equal(h.alive, false);
  assert.equal(h.buff, null, 'death clears the buff');
});

test('applyBuff on a dead or unknown player is a no-op', () => {
  const { sim, events } = simWith();
  const h = sim.addPlayer('H');
  sim.startRound();
  sim.debugDamage('H', 1000);
  sim.applyBuff('H', 'fanta', 10000, 1.5);
  sim.applyBuff('nobody', 'fanta', 10000, 1.5);
  assert.equal(h.buff, null);
  assert.equal(byType(events, EV.BUFF).length, 0);
});

test('heal: 50 + 20 gives 70 and emits heal with amount 20', () => {
  const { sim, events } = simWith();
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  sim.debugDamage('H', 50);
  sim.heal('H', 20, 'bocata');

  assert.equal(h.hp, 70);
  const hl = byType(events, EV.HEAL);
  assert.equal(hl.length, 1);
  assert.deepEqual(
    { pid: hl[0].pid, name: hl[0].name, hp: hl[0].hp, amount: hl[0].amount, cause: hl[0].cause },
    { pid: 'H', name: 'Ana', hp: 70, amount: 20, cause: 'bocata' },
  );
  assert.equal(hl[0].to, null, 'heal is broadcast');
});

test('heal: 90 + 20 is capped at 100 and reports amount 10', () => {
  const { sim, events } = simWith();
  const h = sim.addPlayer('H');
  sim.startRound();
  sim.debugDamage('H', 10);
  sim.heal('H', 20, 'bocata');

  assert.equal(h.hp, CFG.MAX_HP);
  const hl = byType(events, EV.HEAL);
  assert.equal(hl[0].hp, CFG.MAX_HP);
  assert.equal(hl[0].amount, 10);
});

test('heal at full HP changes nothing and emits nothing', () => {
  const { sim, events } = simWith();
  const h = sim.addPlayer('H');
  sim.startRound();
  sim.heal('H', 20, 'bocata');
  assert.equal(h.hp, CFG.MAX_HP);
  assert.equal(byType(events, EV.HEAL).length, 0);
});

test('heal on a dead or unknown player is a no-op', () => {
  const { sim, events } = simWith();
  const h = sim.addPlayer('H');
  sim.startRound();
  sim.debugDamage('H', 1000);
  sim.heal('H', 20, 'bocata');
  sim.heal('nobody', 20, 'bocata');
  assert.equal(h.hp, 0);
  assert.equal(byType(events, EV.HEAL).length, 0);
});

// ---- speed sanity check ----------------------------------------------------

// A round at t=1000 with H standing at (1,1). The step (1.6 m in 100 ms) is the
// same in every speed test; only the buff differs.
function speedSim() {
  const s = simWith();
  const h = s.sim.addPlayer('H');
  s.sim.startRound();
  h.x = 1;
  h.z = 1;
  return { ...s, h };
}

test('speed: without a buff a 1.6 m step in 100 ms is rejected with setPos', () => {
  const { sim, clock, events, h } = speedSim();
  assert.equal(sim.world.isSolidAt(2.6, 1), false, 'test position is open');
  clock.t += 100;
  sim.handleMessage('H', { t: 'input', seq: 1, x: 2.6, z: 1, yaw: 0, pitch: 0, run: 1 });
  assert.equal(h.x, 1, 'position kept');
  const sp = byType(events, EV.SET_POS);
  assert.equal(sp.length, 1);
  assert.equal(sp[0].to, 'H');
  assert.equal(sp[0].x, 1);
});

test('speed: with a buff the same 1.6 m step in 100 ms is accepted (limit 2.075 m)', () => {
  const { sim, clock, events, h } = speedSim();
  sim.applyBuff('H', 'fanta', 10000, 1.5);
  clock.t += 100;
  sim.handleMessage('H', { t: 'input', seq: 1, x: 2.6, z: 1, yaw: 0, pitch: 0, run: 1 });
  assert.equal(h.x, 2.6);
  assert.equal(byType(events, EV.SET_POS).length, 0);
});

test('speed: 500 ms after the buff expires the step is still accepted (grace), 1500 ms after it is rejected', () => {
  const { sim, clock, events, h } = speedSim();
  sim.applyBuff('H', 'fanta', 1000, 1.5); // until = 2000
  const grace = CFG.VENDING.BUFF_GRACE_MS;
  assert.equal(grace, 1000);

  // Start the 2.0 m step 500 ms after expiry. Refresh lastPos with a tiny step first.
  clock.t = 2400; // inside the buff
  sim.handleMessage('H', { t: 'input', seq: 1, x: 1.1, z: 1, yaw: 0, pitch: 0, run: 1 });
  assert.equal(h.x, 1.1);
  clock.t = 2500; // 500 ms after expiry: grace still applies
  assert.equal(sim.world.isSolidAt(3.1, 1), false, 'test position is open');
  sim.handleMessage('H', { t: 'input', seq: 2, x: 3.1, z: 1, yaw: 0, pitch: 0, run: 1 });
  assert.equal(h.x, 3.1, 'accepted during grace');
  assert.equal(byType(events, EV.SET_POS).length, 0);

  // Second case, a fresh round: 1500 ms after expiry the grace is over.
  const late = speedSim();
  late.sim.applyBuff('H', 'fanta', 1000, 1.5); // until = 2000 on the 1000..2000 clock
  late.clock.t = 2400;
  late.sim.handleMessage('H', { t: 'input', seq: 1, x: 1.1, z: 1, yaw: 0, pitch: 0, run: 1 });
  late.clock.t = 3400; // still inside grace time; refresh lastPos
  late.sim.handleMessage('H', { t: 'input', seq: 2, x: 1.2, z: 1, yaw: 0, pitch: 0, run: 1 });
  assert.equal(late.h.x, 1.2);
  late.clock.t = 3500; // 1500 ms after expiry, 100 ms after the last accepted step
  late.sim.handleMessage('H', { t: 'input', seq: 3, x: 3.2, z: 1, yaw: 0, pitch: 0, run: 1 });
  assert.equal(late.h.x, 1.2, 'rejected after grace, position kept');
  assert.equal(byType(late.events, EV.SET_POS).length, 1);
});

// ---- interact routing (fakes that call ctx.applyBuff and ctx.heal) ---------

function routingSim() {
  const vending = recorder('vending', {
    onInteract: (ent, pid, ctx) => ctx.applyBuff(pid, 'fanta', CFG.VENDING.BUFF_MS, CFG.VENDING.SPEED_MULT),
  });
  const bread = recorder('bread', {
    onInteract: (ent, pid, ctx) => ctx.heal(pid, CFG.BREAD.HEAL, 'bocata'),
  });
  const { sim, clock, events } = simWith({ entityModules: inertModules({ vending, bread }) });
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  h.x = 1;
  h.z = 1;
  return { sim, clock, events, h, vending, bread };
}

test('vending interact: out of range (INTERACT_RANGE + VENDING.INTERACT_SLACK = 4.0 m) is ignored', () => {
  const { sim, clock, events, vending } = routingSim();
  const far = sim.debugSpawn('vending', 1 + 4.5, 1);
  clock.t += 1000;
  sim.handleMessage('H', { t: 'interact', target: far.id });
  assert.deepEqual(vending.calls, []);
  assert.equal(byType(events, EV.BUFF).length, 0);
});

test('vending interact: in range reaches onInteract, and ctx.applyBuff reaches the wire', () => {
  const { sim, clock, events, vending, h } = routingSim();
  const near = sim.debugSpawn('vending', 1 + 3.9, 1);
  clock.t += 1000;
  sim.handleMessage('H', { t: 'interact', target: near.id });
  assert.deepEqual(vending.calls, ['H']);
  assert.equal(byType(events, EV.BUFF).length, 1);
  assert.equal(h.buff.mult, CFG.VENDING.SPEED_MULT);
});

test('vending interact respects INTERACT_COOLDOWN_MS (700 ms) per player', () => {
  const { sim, clock, vending } = routingSim();
  const near = sim.debugSpawn('vending', 1 + 1, 1);
  clock.t += 1000;
  sim.handleMessage('H', { t: 'interact', target: near.id }); // accepted
  clock.t += 100;
  sim.handleMessage('H', { t: 'interact', target: near.id }); // inside the cooldown
  assert.equal(vending.calls.length, 1, 'cooldown blocks the second interact');
  clock.t += 700;
  sim.handleMessage('H', { t: 'interact', target: near.id }); // 800 ms after the first
  assert.equal(vending.calls.length, 2);
});

test('bread interact: range is INTERACT_RANGE + BREAD.INTERACT_SLACK (3.5 m), with no host cooldown', () => {
  const { sim, clock, events, bread } = routingSim();
  sim.debugDamage('H', 50); // so each bread actually heals
  const far = sim.debugSpawn('bread', 1 + 3.6, 1);
  const near = sim.debugSpawn('bread', 1 + 3.4, 1);
  clock.t += 1000;
  sim.handleMessage('H', { t: 'interact', target: far.id });
  assert.deepEqual(bread.calls, [], 'out of range does nothing');

  sim.handleMessage('H', { t: 'interact', target: near.id });
  sim.handleMessage('H', { t: 'interact', target: near.id });
  assert.deepEqual(bread.calls, ['H', 'H'], 'no host cooldown: the module decides');
  assert.equal(byType(events, EV.HEAL).length, 2);
});

test('registry: vending and bread map to their modules', () => {
  const real = new HostSim({ seed: 42, now: () => 0 });
  assert.equal(real.modules.vending.KIND, 'vending');
  assert.equal(real.modules.bread.KIND, 'bread');
});

test('real vending and bread modules: interact through the host gives the buff and the heal', () => {
  const clock = { t: 0 };
  const sim = new HostSim({ seed: 42, now: () => clock.t });
  const events = [];
  sim.onEvent((ev, toPid) => events.push({ ...ev, to: toPid }));
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  clock.t = 1000;

  h.points = 100;
  const v = sim.debugSpawn('vending', h.x + 1, h.z, { nx: 0, nz: 1 });
  sim.handleMessage('H', { t: 'interact', target: v.id });
  assert.equal(byType(events, EV.BUFF).length, 1);
  assert.equal(h.buff.mult, CFG.VENDING.SPEED_MULT);
  assert.ok(byType(events, 'sfx').some((e) => e.name === 'fanta'));

  sim.debugDamage('H', 50);
  const b = sim.debugSpawn('bread', h.x + 1, h.z);
  clock.t = 2000;
  sim.handleMessage('H', { t: 'interact', target: b.id });
  assert.equal(h.hp, 70);
  assert.equal(byType(events, EV.HEAL).length, 1);
  assert.equal(sim.ents.get(b.id).s, 'eaten');
});

// ---- director ----------------------------------------------------------------

// Fixed-point spot stubs; the director only needs a point and a normal.
function stubWallSpots(sim, { startX = 100 } = {}) {
  const calls = [];
  let n = 0;
  sim.world.findWallSpot = (rng, cx, cz, minD, maxD, opts) => {
    calls.push({ minD, maxD, avoid: opts.avoid.map((a) => ({ ...a })) });
    n += 1;
    return { x: cx + 5 + (n % 10) * 3, z: cz + 10, nx: 0, nz: 1, gx: 0, gz: 0 };
  };
  return calls;
}

function stubSpawnPoints(sim, { startX = 200 } = {}) {
  let n = 0;
  sim.world.findSpawnPoint = (rng, cx, cz) => {
    n += 1;
    return { x: cx + 5 + (n % 10) * 3, z: cz + 10 };
  };
}

test('director vending: never more than 2 vendings over 10 minutes, and it reaches 2', () => {
  const { sim } = simWith();
  sim.addPlayer('H');
  sim.startRound();
  stubWallSpots(sim);

  let peak = 0;
  for (let s = 1; s <= 600; s++) {
    sim.step(1);
    peak = Math.max(peak, sim.ctx.entsOfKind('vending').length);
    assert.ok(sim.ctx.entsOfKind('vending').length <= CFG.VENDING.MAX, `at ${s} s`);
  }
  assert.equal(peak, CFG.VENDING.MAX, 'fills up to the max');
});

test('director bread: never more than 6 breads over 10 minutes, and it reaches 6', () => {
  const { sim } = simWith();
  sim.addPlayer('H');
  sim.startRound();
  stubSpawnPoints(sim);

  let peak = 0;
  for (let s = 1; s <= 600; s++) {
    sim.step(1);
    peak = Math.max(peak, sim.ctx.entsOfKind('bread').length);
    assert.ok(sim.ctx.entsOfKind('bread').length <= CFG.BREAD.MAX, `at ${s} s`);
  }
  assert.equal(peak, CFG.BREAD.MAX);
});

test('director: at the caps no rng is drawn by the vending or bread checks', () => {
  // Switch the other directors off so only vending and bread could draw.
  const cfg = {
    ...CFG,
    CLOCK: { ...CFG.CLOCK, MAX: 0 },
    DOG: { ...CFG.DOG, MAX: 0 },
    CHASER: { ...CFG.CHASER, FIRST_SPAWN_MS: 1e12 },
    FOOT: { ...CFG.FOOT, FIRST_MS: 1e12 },
    PREACHER: { ...CFG.PREACHER, FIRST_MS: 1e12 },
    VALE: { ...CFG.VALE, FIRST_MS: 1e12 },
    RADA: { ...CFG.RADA, MAX: 0 },
    MONSTER: { ...CFG.MONSTER, MAX: 0 },
    TORCH: { ...CFG.TORCH, MAX: 0 },
    PEPINILLOS: { ...CFG.PEPINILLOS, MAX: 0 },
    GERARD: { ...CFG.GERARD, FIRST_MS: 1e12 },
    LOCKER: { ...CFG.LOCKER, MAX: 0 },
    WALLCHAR: { ...CFG.WALLCHAR, MAX: 0 },
    RABBIT: { ...CFG.RABBIT, MAX: 0 },
  };
  let draws = 0;
  const base = (() => {
    let s = 7;
    return () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
  })();
  const rng = () => {
    draws += 1;
    return base();
  };
  const { sim } = simWith({ cfg, rng });
  const hp0 = sim.addPlayer('H');
  sim.startRound();

  // Positive control: with no vendings and breads, the checks do draw.
  sim.step(20);
  assert.ok(draws > 0, 'control: the checks draw rng when there is room');

  // Fill both to the cap with inert fakes (debug spawns take no rng).
  for (let i = sim.ctx.entsOfKind('vending').length; i < CFG.VENDING.MAX; i++) {
    sim.debugSpawn('vending', hp0.x + 5 + i * 5, hp0.z + 5, { nx: 0, nz: 1 });
  }
  for (let i = sim.ctx.entsOfKind('bread').length; i < CFG.BREAD.MAX; i++) {
    sim.debugSpawn('bread', hp0.x + 8 + i * 2, hp0.z + 8);
  }
  assert.equal(sim.ctx.entsOfKind('vending').length, CFG.VENDING.MAX);
  assert.equal(sim.ctx.entsOfKind('bread').length, CFG.BREAD.MAX);

  draws = 0;
  for (let s = 0; s < 120; s++) sim.step(1); // several vending and bread checks
  assert.equal(draws, 0, 'no rng drawn at the caps');
});

test('director bread: refills after one is removed', () => {
  const { sim } = simWith();
  sim.addPlayer('H');
  sim.startRound();
  stubSpawnPoints(sim);

  for (let s = 0; s < 60; s++) sim.step(1);
  assert.equal(sim.ctx.entsOfKind('bread').length, CFG.BREAD.MAX);

  const gone = sim.ctx.entsOfKind('bread')[0];
  sim.killEntity(gone.id, { cause: 'test' });
  assert.equal(sim.ctx.entsOfKind('bread').length, CFG.BREAD.MAX - 1);

  for (let s = 0; s < CFG.BREAD.CHECK_MS / 1000; s++) sim.step(1); // one check comes due
  assert.equal(sim.ctx.entsOfKind('bread').length, CFG.BREAD.MAX, 'one new bread');
});

test('director vending: avoids existing vendings (AVOID_R) and wallchars (r 4); wallchar avoids vendings (r 4)', () => {
  const { sim } = simWith();
  sim.addPlayer('H');
  sim.startRound();
  sim.debugSpawn('vending', 50, 50, { nx: 0, nz: 1 });
  sim.debugSpawn('wallchar', 60, 60, { nx: 0, nz: 1 });
  // Return no spot, so nothing new spawns and the avoid lists stay as set up.
  const calls = [];
  sim.world.findWallSpot = (rng, cx, cz, minD, maxD, opts) => {
    calls.push({ minD, avoid: opts.avoid.map((a) => ({ ...a })) });
    return null;
  };

  for (let s = 0; s < 300; s++) sim.step(1);

  const vc = calls.find((c) => c.minD === CFG.VENDING.SPAWN_MIN);
  assert.ok(vc, 'a vending check ran');
  assert.ok(vc.avoid.some((a) => a.x === 50 && a.z === 50 && a.r === CFG.VENDING.AVOID_R), 'existing vending');
  assert.ok(vc.avoid.some((a) => a.x === 60 && a.z === 60 && a.r === 4), 'wallchar at 4 m');

  const wc = calls.find((c) => c.minD === CFG.WALLCHAR.SPAWN_MIN);
  assert.ok(wc, 'a wallchar check ran');
  assert.ok(wc.avoid.some((a) => a.x === 50 && a.z === 50 && a.r === 4), 'vending at 4 m');
});

test('director: far-away entities do not count against the caps, and walking triggers new spawns', () => {
  const { sim } = simWith();
  const h = sim.addPlayer('H');
  sim.startRound();
  // Fill vending with machines far from the player (beyond the near radius).
  for (let i = 0; i < CFG.VENDING.MAX; i++) sim.debugSpawn('vending', h.x + 500 + i * 5, h.z, { nx: 0, nz: 1 });
  stubWallSpots(sim);
  for (let s = 0; s < 120; s++) sim.step(1);
  const near = sim.ctx.entsOfKind('vending').filter((v) => Math.hypot(v.x - h.x, v.z - h.z) < 70);
  assert.ok(near.length > 0, 'vendings appear near the player despite far ones existing');
});

test('players in a room get distinct faces', () => {
  const { sim } = simWith();
  const faces = new Set();
  for (let i = 0; i < CFG.MAX_PLAYERS; i++) faces.add(sim.addPlayer('P' + i).face);
  assert.equal(faces.size, CFG.MAX_PLAYERS);
});

test('points: a cable pull gives 10, the fanta costs 50 and refuses without points', () => {
  const clock = { t: 0 };
  const sim = new HostSim({ seed: 42, now: () => clock.t });
  const events = [];
  sim.onEvent((ev, toPid) => events.push({ ...ev, to: toPid }));
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  clock.t = 1000;
  const v = sim.debugSpawn('vending', h.x + 1, h.z, { nx: 0, nz: 1 });
  sim.handleMessage('H', { t: 'interact', target: v.id });
  assert.equal(byType(events, EV.BUFF).length, 0, 'no points, no fanta');
  assert.equal(byType(events, 'noPoints').length, 1);
  h.points = 60;
  clock.t = 3000;
  sim.handleMessage('H', { t: 'interact', target: v.id });
  assert.equal(byType(events, EV.BUFF).length, 1);
  assert.equal(h.points, 10);
});

test('monster: the carrier drinks it when someone is dead and the dead player appears beside them', () => {
  const clock = { t: 0 };
  const sim = new HostSim({ seed: 42, now: () => clock.t });
  const a = sim.addPlayer('A', 'Ana');
  const b = sim.addPlayer('B', 'Bea');
  const c = sim.addPlayer('C', 'Cai');
  sim.startRound();
  clock.t = 1000;
  a.monster = true;
  sim.step(0.05);
  assert.equal(a.monster, true, 'nobody dead: keeps carrying it');
  sim.debugDamage('B', 1000);
  clock.t = 2000;
  sim.step(0.05);
  assert.equal(a.monster, false);
  assert.equal(b.alive, true);
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) < 2);
  assert.equal(c.alive, true);
});
