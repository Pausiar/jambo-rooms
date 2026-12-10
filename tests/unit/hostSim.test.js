import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HostSim } from '../../src/sim/hostSim.js';
import { CFG } from '../../src/config.js';

// Fake entity module: create/update/toSnap/onInteract per the plan §3.5 contract.
function fakeModule(kind, opts = {}) {
  const created = [];
  return {
    KIND: kind,
    created,
    create(id, params = {}) {
      const ent = {
        id,
        kind,
        x: params.x ?? 0,
        y: 0,
        z: params.z ?? 0,
        ry: params.ry ?? 0,
        s: 'idle',
        cableId: params.cableId,
        targetPid: params.targetPid,
      };
      created.push(ent);
      return ent;
    },
    update: opts.update ?? (() => true),
    toSnap(e) {
      return { id: e.id, k: e.kind, x: e.x, y: e.y, z: e.z, ry: e.ry, s: e.s };
    },
    onInteract: opts.onInteract ?? (() => {}),
  };
}

// The fake dog does what the real one does: bark sfx plus a poop behind it.
// foot/wallchar/bond/rabbit are inert fakes so the existing timelines are not
// disturbed by the new director schedules.
function fakeEntities() {
  const bond = fakeModule('bond');
  bond.dismiss = () => {};
  return {
    clock: fakeModule('clock'),
    chaser: fakeModule('chaser'),
    // Ink throwers vanish on the next step, so each cable pull can spawn one.
    ink: fakeModule('ink', { update: () => false }),
    dog: fakeModule('dog', {
      onInteract(ent, pid, ctx) {
        ctx.emit({ e: 'sfx', name: 'bark_fart', x: ent.x, y: 0.5, z: ent.z });
        ctx.addPoop(ent.x, ent.z);
      },
    }),
    foot: fakeModule('foot'),
    wallchar: fakeModule('wallchar'),
    bond,
    rabbit: fakeModule('rabbit'),
    vending: fakeModule('vending'),
    bread: fakeModule('bread'),
  };
}

function makeSim({ seed = 42, cfg = CFG } = {}) {
  const clock = { t: 0 };
  const sim = new HostSim({ seed, cfg, now: () => clock.t, entityModules: fakeEntities() });
  const events = [];
  sim.onEvent((ev, toPid) => events.push({ ...ev, to: toPid }));
  return { sim, clock, events };
}

const byType = (events, e) => events.filter((ev) => ev.e === e);

// First open cell with a solid cell directly on its +x side. A ray from the
// open cell's centre toward +x hits that wall at 1 m with normal (-1,0,0).
function findWallOrigin(world) {
  for (let gx = 5; gx < 300; gx++) {
    for (let gz = -30; gz < 30; gz++) {
      if (!world.isSolidCell(gx, gz) && world.isSolidCell(gx + 1, gz)) {
        return { x: world.cellCenter(gx), z: world.cellCenter(gz) };
      }
    }
  }
  throw new Error('no wall found');
}

// First cable in a small region of chunks.
function findCable(world) {
  for (let cx = -4; cx <= 4; cx++) {
    for (let cz = -4; cz <= 4; cz++) {
      const c = world.getChunkData(cx, cz).cables[0];
      if (c) return c;
    }
  }
  throw new Error('no cable found');
}

test('add/remove player, startRound, and input sanity check', () => {
  const { sim, clock, events } = makeSim();
  const h = sim.addPlayer('H', 'Ana');
  const c = sim.addPlayer('C', 'Bo');
  assert.equal(h.color, CFG.PLAYER_COLORS[0]);
  assert.equal(c.color, CFG.PLAYER_COLORS[1]);
  assert.equal(sim.players.size, 2);
  assert.equal(sim.hostPid, 'H');
  assert.equal(h.alive, false, 'lobby players are not alive yet');

  sim.removePlayer('C');
  assert.equal(sim.players.size, 1);

  sim.handleMessage('H', { t: 'start' });
  assert.equal(sim.state, 'playing');
  assert.equal(h.alive, true);
  assert.equal(h.hp, CFG.MAX_HP);
  const rs = byType(events, 'roundStart');
  assert.equal(rs.length, 1);
  assert.ok(rs[0].spawns.H, 'roundStart carries the spawn of each player');

  const late = sim.addPlayer('L', 'Late');
  assert.equal(late.alive, true, 'late joiners spawn alive while playing');

  // Legal move: a short step inside the same open area.
  clock.t += 100;
  const x0 = h.x;
  sim.handleMessage('H', { t: 'input', seq: 1, x: x0 + 0.1, z: h.z, yaw: 0.5, pitch: 0, run: 0 });
  assert.equal(h.x, x0 + 0.1);
  assert.equal(byType(events, 'setPos').length, 0);

  // Teleport attempt: rejected, client gets setPos (targeted), position kept.
  clock.t += 100;
  const kept = h.x;
  sim.handleMessage('H', { t: 'input', seq: 2, x: kept + 50, z: h.z, yaw: 0.5, pitch: 0, run: 0 });
  assert.equal(h.x, kept);
  const sp = byType(events, 'setPos');
  assert.equal(sp.length, 1);
  assert.equal(sp[0].to, 'H');
  assert.equal(sp[0].x, kept);
});

test('all players dead triggers gameOver with survivalMs', () => {
  const { sim, clock, events } = makeSim();
  sim.addPlayer('H');
  sim.addPlayer('C');
  sim.startRound();
  clock.t = 5000;

  sim.debugDamage('H', 1000);
  sim.step(0.1);
  assert.equal(sim.state, 'playing', 'one survivor keeps the round going');
  assert.equal(byType(events, 'death').length, 1);

  sim.debugDamage('C', 1000);
  sim.step(0.1);
  assert.equal(sim.state, 'over');
  const go = byType(events, 'gameOver');
  assert.equal(go.length, 1);
  assert.equal(go[0].survivalMs, 5000);
});

test('restart resets hp and decals, and only the host can restart', () => {
  const { sim, clock, events } = makeSim();
  sim.addPlayer('H');
  sim.addPlayer('C');
  sim.startRound();
  const seedBefore = sim.seed;

  // Put a decal on the floor by firing a pen at a wall.
  const spot = findWallOrigin(sim.world);
  sim.proj.spawn({ kind: 'pen', x: spot.x, y: 1.5, z: spot.z, vx: 14, vy: 0, vz: 0, ownerId: 'nobody' });
  sim.step(0.1);
  assert.equal(sim.decals.length, 1);

  sim.debugDamage('H', 30);
  assert.equal(sim.players.get('H').hp, CFG.MAX_HP - 30);
  sim.debugDamage('H', 1000);
  sim.debugDamage('C', 1000);
  sim.step(0.1);
  assert.equal(sim.state, 'over');

  sim.handleMessage('C', { t: 'restart' });
  assert.equal(sim.state, 'over', 'non-host restart is ignored');

  clock.t += 1000;
  sim.handleMessage('H', { t: 'restart' });
  assert.equal(sim.state, 'playing');
  assert.equal(sim.players.get('H').hp, CFG.MAX_HP);
  assert.equal(sim.players.get('H').alive, true);
  assert.equal(sim.decals.length, 0);
  assert.notEqual(sim.seed, seedBefore, 'restart uses a new seed');
  assert.equal(byType(events, 'roundStart').length, 2);
});

test('dog combo: three interacts give one item, only into an empty slot', () => {
  const { sim, clock, events } = makeSim();
  const h = sim.addPlayer('H');
  sim.startRound();
  h.x = 1;
  h.z = 1;
  const dog = sim.debugSpawn('dog', 2, 1);

  const poke = () => {
    clock.t += 1000; // above INTERACT_COOLDOWN_MS
    sim.handleMessage('H', { t: 'interact', target: dog.id });
  };

  poke();
  poke();
  poke();
  assert.equal(byType(events, 'itemGiven').length, 1);
  assert.equal(h.item, 'cushion');
  assert.equal(byType(events, 'poop').length, 3, 'each dog interact drops a poop');
  assert.equal(byType(events, 'sfx').length, 3);

  // Slot full: three more interacts give nothing new.
  poke();
  poke();
  poke();
  assert.equal(byType(events, 'itemGiven').length, 1);

  // Empty the slot. A cable interact in between resets the dog combo.
  h.item = null;
  const cable = findCable(sim.world);
  h.x = cable.x;
  h.z = cable.z;
  dog.x = cable.x + 1;
  dog.z = cable.z;
  clock.t += 1000;
  sim.handleMessage('H', { t: 'interact', target: dog.id }); // count 1
  clock.t += 1000;
  sim.handleMessage('H', { t: 'interact', target: dog.id }); // count 2
  clock.t += 1000;
  sim.handleMessage('H', { t: 'interact', target: cable.id }); // resets combo
  assert.equal(byType(events, 'cablePulled').length, 1);
  poke(); // count 1
  poke(); // count 2
  assert.equal(byType(events, 'itemGiven').length, 1, 'no item after the reset');
  assert.equal(h.item, null);
  poke(); // count 3
  assert.equal(byType(events, 'itemGiven').length, 2);
  assert.equal(h.item, 'cushion');
});

test('pen fired at a wall gives an inkSplat with the wall normal', () => {
  const { sim, events } = makeSim();
  sim.addPlayer('H');
  sim.startRound();
  const spot = findWallOrigin(sim.world);
  sim.proj.spawn({ kind: 'pen', x: spot.x, y: 1.5, z: spot.z, vx: 14, vy: 0, vz: 0, ownerId: 'nobody' });
  sim.step(0.1);

  const splats = byType(events, 'inkSplat');
  assert.equal(splats.length, 1);
  assert.equal(splats[0].nx, -1);
  assert.equal(splats[0].ny, 0);
  assert.equal(splats[0].nz, 0);
  assert.equal(byType(events, 'damage').length, 0);
  assert.equal(sim.proj.toSnap().length, 0, 'pen is consumed on impact');
});

test('pen fired at a player gives damage 10 and a targeted inkHit', () => {
  const { sim, events } = makeSim();
  sim.addPlayer('H');
  const v = sim.addPlayer('V');
  sim.startRound();
  // Victim at the centre of an open safe-zone cell, 4 m east of the pen origin.
  v.x = 1;
  v.z = 1;
  sim.proj.spawn({ kind: 'pen', x: -3, y: 1.2, z: 1, vx: 14, vy: 0, vz: 0, ownerId: 'nobody' });
  sim.step(0.5);

  const dmg = byType(events, 'damage');
  assert.equal(dmg.length, 1);
  assert.equal(dmg[0].pid, 'V');
  assert.equal(dmg[0].amount, CFG.INK.DAMAGE);
  assert.equal(dmg[0].cause, 'ink');
  assert.equal(dmg[0].hp, CFG.MAX_HP - CFG.INK.DAMAGE);
  assert.equal(v.hp, CFG.MAX_HP - CFG.INK.DAMAGE);

  const hit = byType(events, 'inkHit');
  assert.equal(hit.length, 1);
  assert.equal(hit[0].to, 'V', 'inkHit is targeted at the victim');
  assert.equal(hit[0].pid, 'V');

  const splat = byType(events, 'inkSplat')[0];
  assert.equal(splat.ny, 1, 'player hit puts the decal on the floor');
  assert.equal(splat.y, 0);
  assert.equal(splat.x, 1);
  assert.equal(splat.z, 1);
});

test('cushion explodes with no damage by default, and damages with AOE_DAMAGE', () => {
  // Default config: explosion, no damage.
  // The owner stands far from the blast (about 9 m) so only the victim is in AoE.
  {
    const { sim, events } = makeSim();
    const h = sim.addPlayer('H');
    const v = sim.addPlayer('V');
    sim.startRound();
    h.x = -5;
    h.z = -5;
    v.x = 1;
    v.z = 1;
    sim.proj.spawn({ kind: 'cushion', x: 2, y: 1, z: 1, vx: 0, vy: -5, vz: 0, ownerId: 'H' });
    sim.step(0.5);
    assert.equal(byType(events, 'explosion').length, 1);
    assert.equal(byType(events, 'damage').length, 0);
    assert.equal(v.hp, CFG.MAX_HP);
  }
  // AOE_DAMAGE 20: the nearby victim takes it.
  {
    const cfg = { ...CFG, CUSHION: { ...CFG.CUSHION, AOE_DAMAGE: 20 } };
    const { sim, events } = makeSim({ cfg });
    const h = sim.addPlayer('H');
    const v = sim.addPlayer('V');
    sim.startRound();
    h.x = -5;
    h.z = -5;
    v.x = 1;
    v.z = 1;
    sim.proj.spawn({ kind: 'cushion', x: 2, y: 1, z: 1, vx: 0, vy: -5, vz: 0, ownerId: 'H' });
    sim.step(0.5);
    assert.equal(byType(events, 'explosion').length, 1);
    const dmg = byType(events, 'damage');
    assert.equal(dmg.length, 1);
    assert.equal(dmg[0].pid, 'V');
    assert.equal(dmg[0].amount, 20);
    assert.equal(dmg[0].cause, 'cushion');
    assert.equal(v.hp, CFG.MAX_HP - 20);
  }
});

test('throw consumes the cushion and launches a projectile', () => {
  const { sim } = makeSim();
  const h = sim.addPlayer('H');
  sim.startRound();
  sim.debugGiveItem('H', 'cushion');
  sim.handleMessage('H', {
    t: 'throw',
    o: { x: h.x, y: CFG.EYE_H, z: h.z },
    d: { x: 0, y: 0, z: -1 },
  });
  assert.equal(h.item, null);
  assert.equal(sim.proj.toSnap().length, 1);
  assert.equal(sim.proj.toSnap()[0].k, 'cushion');
});

test('ink spawn rate over 1000 cable pulls is 0.5 +/- 0.05', () => {
  const { sim, clock, events } = makeSim();
  const h = sim.addPlayer('H');
  sim.startRound();
  sim.world.isSchool = () => false; // the school laugh duty would kill the player over 50 simulated minutes
  const cable = findCable(sim.world);
  h.x = cable.x;
  h.z = cable.z;

  const inks = sim.modules.ink.created;
  let spawned = 0;
  for (let i = 0; i < 1000; i++) {
    clock.t += CFG.CABLE.COOLDOWN_MS + 1; // mocked cooldown: every pull is allowed
    const before = inks.length;
    sim.handleMessage('H', { t: 'interact', target: cable.id });
    if (inks.length > before) spawned++;
    sim.step(0); // the fake ink throwers despawn, so the next pull can spawn again
  }
  const rate = spawned / 1000;
  assert.ok(Math.abs(rate - 0.5) <= 0.05, `rate ${rate}`);
  assert.equal(byType(events, 'cablePulled').length, 1000);
});

test('snapshot and welcome carry the session contract fields', () => {
  const { sim } = makeSim();
  sim.addPlayer('H', 'Ana');
  sim.addPlayer('C', 'Bo');
  sim.startRound();

  const snap = sim.buildSnapshot();
  assert.equal(snap.players.length, 2);
  assert.deepEqual(Object.keys(snap.players[0]).sort(), ['alive', 'dm', 'fc', 'hd', 'hp', 'id', 'item', 'lq', 'mn', 'pitch', 'pk', 'pt', 'tl', 'vl', 'wr', 'x', 'yaw', 'z']);
  assert.ok(Array.isArray(snap.ents));
  assert.ok(Array.isArray(snap.projs));

  const w = sim.buildWelcome('C');
  assert.equal(w.you, 'C');
  assert.equal(w.hostPlayerId, 'H');
  assert.equal(w.seed, sim.seed);
  assert.equal(w.state, 'playing');
  assert.equal(w.players.length, 2);
  assert.deepEqual(w.decals, []);
  assert.deepEqual(w.poops, []);
});

test('chaser director: first spawn at FIRST_SPAWN_MS, not before', () => {
  const { sim } = makeSim();
  sim.addPlayer('H');
  sim.startRound();
  const chasers = sim.modules.chaser.created;
  const first = CFG.CHASER.FIRST_SPAWN_MS;
  for (let t = 0; t < first - 1000; t += 1000) sim.step(1);
  assert.equal(chasers.length, 0, 'no chaser before the first spawn time');
  sim.step(2);
  assert.equal(chasers.length, 1, 'one chaser at the first spawn time');
});

test('registry maps foot, wallchar, bond and rabbit to their modules', () => {
  const real = new HostSim({ seed: 42, now: () => 0 });
  assert.equal(real.modules.foot.KIND, 'foot');
  assert.equal(real.modules.wallchar.KIND, 'wallchar');
  assert.equal(real.modules.bond.KIND, 'bond');
  assert.equal(real.modules.rabbit.KIND, 'rabbit');

  const { sim } = makeSim();
  for (const k of ['foot', 'wallchar', 'bond', 'rabbit']) assert.ok(sim.modules[k], k);
});

test('wallchar interact: range is INTERACT_RANGE + INTERACT_SLACK and uses the dog cooldown', () => {
  const calls = [];
  const clock = { t: 0 };
  const entityModules = {
    ...fakeEntities(),
    wallchar: fakeModule('wallchar', {
      onInteract(ent, pid) {
        calls.push({ id: ent.id, pid });
      },
    }),
  };
  const sim = new HostSim({ seed: 42, now: () => clock.t, entityModules });
  const h = sim.addPlayer('H');
  sim.startRound();
  h.x = 1;
  h.z = 1;

  const near = sim.debugSpawn('wallchar', 1 + 3.9, 1); // limit is 2.5 + 1.5 = 4.0
  clock.t += 1000;
  sim.handleMessage('H', { t: 'interact', target: near.id });
  assert.deepEqual(calls, [{ id: near.id, pid: 'H' }]);

  clock.t += 100; // inside INTERACT_COOLDOWN_MS
  sim.handleMessage('H', { t: 'interact', target: near.id });
  assert.equal(calls.length, 1, 'cooldown blocks a second interact');

  const far = sim.debugSpawn('wallchar', 1 + 4.5, 1);
  clock.t += 1000;
  sim.handleMessage('H', { t: 'interact', target: far.id });
  assert.equal(calls.length, 1, 'out of range does nothing');
});

test('rabbit interact: range is INTERACT_RANGE + INTERACT_RANGE_BONUS, the module decides the rest', () => {
  const calls = [];
  const clock = { t: 0 };
  const entityModules = {
    ...fakeEntities(),
    rabbit: fakeModule('rabbit', {
      onInteract(ent, pid) {
        calls.push(pid);
      },
    }),
  };
  const sim = new HostSim({ seed: 42, now: () => clock.t, entityModules });
  const h = sim.addPlayer('H');
  sim.startRound();
  h.x = 1;
  h.z = 1;

  const r = sim.debugSpawn('rabbit', 1 + 3.4, 1); // limit is 2.5 + 1 = 3.5
  sim.handleMessage('H', { t: 'interact', target: r.id });
  sim.handleMessage('H', { t: 'interact', target: r.id });
  assert.deepEqual(calls, ['H', 'H'], 'no host-side cooldown; the rabbit module enforces once per player');

  const far = sim.debugSpawn('rabbit', 1 + 3.7, 1);
  sim.handleMessage('H', { t: 'interact', target: far.id });
  assert.equal(calls.length, 2, 'out of range does nothing');
});
