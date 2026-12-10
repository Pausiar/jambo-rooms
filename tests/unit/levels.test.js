import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HostSim } from '../../src/sim/hostSim.js';

function findClassroom(world) {
  for (let x = -2000; x < 2000; x += 4) {
    for (let z = -2000; z < 2000; z += 4) {
      const c = world.classroomAt(x, z);
      if (c) return c;
    }
  }
  return null;
}

function setup() {
  const clock = { t: 0 };
  const sim = new HostSim({ seed: 42, now: () => clock.t });
  const events = [];
  sim.onEvent((ev, to) => events.push({ ...ev, to }));
  const a = sim.addPlayer('A', 'Ana');
  const b = sim.addPlayer('B', 'Bea');
  sim.startRound();
  const adv = (ms) => {
    for (let i = 0; i < ms / 50; i++) {
      clock.t += 50;
      sim.step(0.05);
    }
  };
  return { sim, a, b, events, adv, clock };
}

test('laughing in a classroom calls Jaume, who wraps and sends the player to La Llosa', () => {
  const { sim, a, events, adv, clock } = setup();
  const cl = findClassroom(sim.world);
  assert.ok(cl, 'a classroom exists');
  a.x = (cl.x0 + cl.x1) / 2;
  a.z = (cl.z0 + cl.z1) / 2;
  a.lastPos = { x: a.x, z: a.z, t: clock.t };
  clock.t += 2000;
  sim.handleMessage('A', { t: 'laugh' });
  assert.ok([...sim.ents.values()].some((e) => e.kind === 'jaume'), 'Jaume appears');
  adv(20000);
  assert.equal(a.dim, 'llosa', 'caught player ends in La Llosa');
  assert.ok(events.some((e) => e.e === 'wrap'));
  assert.ok(events.some((e) => e.e === 'dimension' && e.dim === 'llosa'));
});

test('lever wraps everyone left in the backrooms; certificate brings everybody back', () => {
  const { sim, a, b, events, adv } = setup();
  a.x = 5; a.z = 5;
  a.hp = 100;
  sim.ctx.sendToLlosa('A');
  adv(2500);
  assert.equal(a.dim, 'llosa');
  const info = sim.llosaWorld.info;
  a.x = info.lever.x + 1;
  a.z = info.lever.z;
  sim.handleMessage('A', { t: 'interact', target: 'lever' });
  assert.equal(b.dim, 'llosa', 'lever sends the others instantly');
  assert.ok(events.some((e) => e.e === 'lever'));
  a.x = info.certificate.x;
  a.z = info.certificate.z;
  sim.handleMessage('A', { t: 'interact', target: 'cert' });
  assert.equal(a.dim, 'rooms');
  assert.equal(b.dim, 'rooms');
});

test('laugh duty costs 10 HP every 20 s in a school zone and 67 in chat plays once per 2 s', () => {
  const { sim, a, events, adv, clock } = setup();
  const cl = findClassroom(sim.world);
  a.x = cl.x0 - 3;
  a.z = cl.z0 - 3;
  a.lastPos = { x: a.x, z: a.z, t: clock.t };
  assert.ok(sim.world.isSchool(a.x, a.z));
  adv(21000);
  assert.ok(events.some((e) => e.e === 'laughMiss'));
  clock.t += 3000;
  sim.handleMessage('A', { t: 'chat', text: '67' });
  sim.handleMessage('A', { t: 'chat', text: '67' });
  assert.equal(events.filter((e) => e.e === 'sfx' && e.name === '67').length, 1);
});

test('pickle jar spawns mobs and gives a piece after 30 s alive', () => {
  const { sim, a, events, adv } = setup();
  a.x = 3; a.z = 3;
  const n0 = sim.ents.size;
  sim.ctx.startPickle('A');
  assert.ok(sim.ents.size > n0, 'mobs appear');
  sim.ents.clear(); // the player survives (the mobs themselves are covered elsewhere)
  adv(31000);
  assert.ok(events.some((e) => e.e === 'pickleDone'));
});
