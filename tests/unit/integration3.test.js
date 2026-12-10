// Phase 3 integration (PLAN3 W6): real HostSim with a manual clock and the real vending,
// bread and director modules. No DOM. The sim is stepped by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CFG } from '../../src/config.js';
import { HostSim } from '../../src/sim/hostSim.js';
import { mulberry32 } from '../../src/util/rng.js';

const SEED = 9137;
const DT = 1 / 30;

// Fresh sim with 'p1' in a round. `advance(sec)` steps the sim and the manual clock.
function setup(seed = SEED) {
  const clock = { t: 10000 };
  const sim = new HostSim({ seed, now: () => clock.t });
  const evs = [];
  sim.onEvent((ev, toPid) => evs.push({ ...ev, _to: toPid ?? null }));
  sim.addPlayer('p1', 'Ana');
  sim.startRound();
  const advance = (sec) => {
    const n = Math.round(sec / DT);
    for (let i = 0; i < n; i++) {
      clock.t += DT * 1000;
      sim.step(DT);
    }
  };
  const rng = mulberry32(seed ^ 0x51);
  return { sim, clock, evs, advance, rng, p: sim.players.get('p1') };
}

const named = (evs, e) => evs.filter((ev) => ev.e === e);
const snapEnt = (sim, id) => sim.buildSnapshot().ents.find((e) => e.id === id) ?? null;
const ofKind = (sim, kind) => [...sim.ents.values()].filter((e) => e.kind === kind);

// A direction from (x,z) where `steps` points spaced `stepLen` apart are all open floor.
function openDirection(world, x, z, steps, stepLen) {
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    let ok = true;
    for (let k = 1; k <= steps && ok; k++) {
      const px = x + dx * stepLen * k;
      const pz = z + dz * stepLen * k;
      ok = !world.isSolidAt(px, pz);
    }
    if (ok) return { dx, dz };
  }
  return null;
}

test('vending: interact buys fanta (buff, sfx, cooldown), second interact ignored, ready after 10 s', () => {
  const { sim, evs, advance, rng, p } = setup();
  const spot = sim.world.findWallSpot(rng, p.x, p.z, 2, 10);
  assert.ok(spot, 'a real wall spot exists near the player');
  p.points = 100;
  const machine = sim.debugSpawn('vending', spot.x, spot.z, { nx: spot.nx, nz: spot.nz });
  // Stand in front of the machine, inside range.
  p.x = spot.x + spot.nx * 0.8;
  p.z = spot.z + spot.nz * 0.8;
  p.lastPos = { x: p.x, z: p.z, t: sim.now() };

  sim.handleMessage('p1', { t: 'interact', target: machine.id });

  const buffs = named(evs, 'buff');
  assert.equal(buffs.length, 1, 'one buff event');
  assert.equal(buffs[0].pid, 'p1');
  assert.equal(buffs[0].kind, 'fanta');
  assert.equal(buffs[0].ms, CFG.VENDING.BUFF_MS);
  assert.equal(buffs[0].mult, CFG.VENDING.SPEED_MULT);
  assert.equal(buffs[0]._to, null, 'buff is broadcast');
  assert.ok(named(evs, 'sfx').some((ev) => ev.name === 'fanta'), 'sfx fanta');
  const snap = snapEnt(sim, machine.id);
  assert.equal(snap.s, 'cooldown');
  assert.equal(snap.c, 10);

  // A second player standing at the same machine gets nothing.
  sim.addPlayer('p2', 'Bea');
  const p2 = sim.players.get('p2');
  p2.x = p.x;
  p2.z = p.z;
  p2.lastPos = { x: p2.x, z: p2.z, t: sim.now() };
  sim.handleMessage('p2', { t: 'interact', target: machine.id });
  assert.equal(named(evs, 'buff').length, 1, 'no second buff while on cooldown');
  assert.equal(snapEnt(sim, machine.id).s, 'cooldown');

  // Ready again once the cooldown has run out (10 s; a little over to absorb float steps).
  advance(10.1);
  assert.equal(snapEnt(sim, machine.id).s, 'ready');
});

test('fast inputs are accepted while buffed and rejected without a buff', () => {
  const { sim, evs, clock, p } = setup();
  const stepLen = 1.6; // 16 m/s over 100 ms: above the unbuffed limit (1.55), below the buffed one (2.075)
  const dir = openDirection(sim.world, p.x, p.z, 8, stepLen);
  assert.ok(dir, 'an open straight path exists from the spawn');

  const move = (k) => {
    clock.t += 100;
    sim.handleMessage('p1', {
      t: 'input',
      x: p.x + dir.dx * stepLen * k,
      z: p.z + dir.dz * stepLen * k,
      yaw: 0,
      pitch: 0,
      run: true,
    });
  };

  // Without a buff the 1.6 m step is rejected with setPos and the position stays put.
  const before = { x: p.x, z: p.z };
  move(1);
  assert.equal(p.x, before.x, 'unbuffed fast step is rejected');
  assert.equal(p.z, before.z);
  assert.ok(named(evs, 'setPos').some((ev) => ev._to === 'p1'), 'setPos sent to p1');

  // Buy fanta (in front of a machine) and the same steps are accepted.
  const spot = sim.world.findWallSpot(mulberry32(3), p.x, p.z, 2, 10);
  assert.ok(spot);
  p.points = 100;
  const machine = sim.debugSpawn('vending', spot.x, spot.z, { nx: spot.nx, nz: spot.nz });
  p.x = spot.x + spot.nx * 0.8;
  p.z = spot.z + spot.nz * 0.8;
  p.lastPos = { x: p.x, z: p.z, t: sim.now() };
  sim.handleMessage('p1', { t: 'interact', target: machine.id });
  assert.equal(named(evs, 'buff').length, 1);

  // Buffed: six 1.6 m steps in 100 ms each, from the machine front along an open direction.
  const path = openDirection(sim.world, p.x, p.z, 6, stepLen);
  assert.ok(path, 'an open path exists from the machine front');
  const startX = p.x;
  const startZ = p.z;
  const setPosBefore = named(evs, 'setPos').length;
  for (let k = 1; k <= 6; k++) {
    clock.t += 100;
    sim.handleMessage('p1', {
      t: 'input',
      x: p.x + path.dx * stepLen,
      z: p.z + path.dz * stepLen,
      yaw: 0,
      pitch: 0,
      run: true,
    });
  }
  assert.equal(named(evs, 'setPos').length, setPosBefore, 'no rubber-banding while buffed');
  assert.ok(Math.hypot(p.x - startX, p.z - startZ) > 5, 'the player moved several metres');
});

test('bread: eat at 50 hp heals to 70 and the bread is gone; at full hp nothing happens', () => {
  const { sim, evs, advance, p } = setup();
  sim.debugDamage('p1', 50);
  assert.equal(p.hp, 50);

  const bread = sim.debugSpawn('bread', p.x + 0.5, p.z, {});
  sim.handleMessage('p1', { t: 'interact', target: bread.id });

  assert.equal(p.hp, 70);
  const heals = named(evs, 'heal');
  assert.equal(heals.length, 1);
  assert.equal(heals[0].pid, 'p1');
  assert.equal(heals[0].cause, 'bocata');
  assert.equal(heals[0].amount, 20);
  assert.equal(heals[0].hp, 70);
  assert.ok(named(evs, 'sfx').some((ev) => ev.name === 'bocata'), 'sfx bocata');
  advance(0.1);
  assert.equal(snapEnt(sim, bread.id), null, 'the eaten bread is gone from the snapshot');

  // At full HP: no heal, and the bread stays.
  p.hp = CFG.MAX_HP;
  const later = sim.debugSpawn('bread', p.x + 0.5, p.z, {});
  sim.handleMessage('p1', { t: 'interact', target: later.id });
  assert.equal(named(evs, 'heal').length, 1, 'no second heal event');
  assert.equal(p.hp, CFG.MAX_HP);
  advance(0.1);
  const stillThere = snapEnt(sim, later.id);
  assert.ok(stillThere, 'the bread stays at full hp');
  assert.equal(stillThere.s, 'idle');
});

test('director over 5 simulated minutes with one player: at most 2 vendings and 6 breads', () => {
  const { sim, clock, p } = setup(4321);
  let maxVend = 0;
  let maxBread = 0;
  const steps = Math.round((5 * 60) / DT);
  for (let i = 0; i < steps; i++) {
    clock.t += DT * 1000;
    sim.step(DT);
    // Keep the player alive and in place: only the director is under test here.
    p.hp = CFG.MAX_HP;
    maxVend = Math.max(maxVend, ofKind(sim, 'vending').length);
    maxBread = Math.max(maxBread, ofKind(sim, 'bread').length);
    if (sim.state !== 'playing') break;
  }
  assert.ok(maxVend <= 2, `vendings never exceed 2 (saw ${maxVend})`);
  assert.ok(maxBread <= 6, `breads never exceed 6 (saw ${maxBread})`);
  assert.ok(maxBread >= 1, 'the director spawns breads over 5 minutes');
  assert.ok(maxVend >= 1, 'the director spawns a vending over 5 minutes');
});
