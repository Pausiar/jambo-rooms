// Phase 2 integration (PLAN2): real HostSim with a manual clock, plus the real host and
// client sessions for the chat round trip. No DOM. The sim is stepped by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CFG } from '../../src/config.js';
import { HostSim } from '../../src/sim/hostSim.js';
import { createHostSession } from '../../src/net/hostSession.js';
import { createClientSession } from '../../src/net/clientSession.js';
import { mulberry32 } from '../../src/util/rng.js';
import { dist2D } from '../../src/util/math.js';

const SEED = 4242;
const DT = 1 / 30;

// Fresh sim with one player ('p1') in a round. `advance(sec)` steps the sim and the manual clock.
function setup(seed = SEED) {
  const clock = { t: 10000 };
  const sim = new HostSim({ seed, now: () => clock.t });
  const evs = [];
  sim.onEvent((ev, toPid) => evs.push({ ...ev, _to: toPid }));
  sim.addPlayer('p1', 'Ana');
  sim.startRound();
  const advance = (sec) => {
    const n = Math.round(sec / DT);
    for (let i = 0; i < n; i++) {
      clock.t += DT * 1000;
      sim.step(DT);
    }
  };
  const rng = mulberry32(seed ^ 0x77);
  return { sim, clock, evs, advance, rng, p: sim.players.get('p1') };
}

const ofKind = (sim, kind) => [...sim.ents.values()].filter((e) => e.kind === kind);
const eventsNamed = (evs, e) => evs.filter((ev) => ev.e === e);

// A chaser spot on open ground, `minD..maxD` from (cx,cz), with line of sight to (cx,cz).
function chaserSpot(sim, rng, cx, cz, minD, maxD) {
  return sim.world.findSpawnPoint(rng, cx, cz, minD, maxD, { requireLOSFrom: { x: cx, z: cz } });
}

test('wallchar -> interact -> 007 bond spawns for the owner and follows them', () => {
  const { sim, evs, advance, rng, p } = setup();
  const spot = sim.world.findWallSpot(rng, p.x, p.z, 2, 10);
  assert.ok(spot, 'a wall spot exists near the spawn');
  const wall = sim.debugSpawn('wallchar', spot.x, spot.z, { nx: spot.nx, nz: spot.nz });
  // Stand in front of the wall face, inside interaction range.
  p.x = spot.x + spot.nx * 0.8;
  p.z = spot.z + spot.nz * 0.8;

  sim.handleMessage('p1', { t: 'interact', target: wall.id });

  const bonds = ofKind(sim, 'bond');
  assert.equal(bonds.length, 1, 'one bond spawned');
  assert.equal(bonds[0].owner, 'p1');
  assert.equal(sim.ents.get(wall.id).s, 'used', 'the wallchar is used up');
  const spawned = eventsNamed(evs, 'bondSpawned');
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].pid, 'p1');

  // The owner walks about 8 m away (teleported, within the bond's teleport range); the 007 follows.
  const bond = bonds[0];
  const far = sim.world.findSpawnPoint(rng, p.x, p.z, 7, 9);
  assert.ok(far, 'an open spot 7-9 m away exists');
  p.x = far.x;
  p.z = far.z;
  advance(6);
  const after = dist2D(bond.x, bond.z, p.x, p.z);
  assert.ok(sim.ents.has(bond.id), 'the bond is still alive');
  assert.ok(after <= CFG.BOND.FOLLOW_DIST + 1.5, `bond catches up with its owner (${after.toFixed(2)} m)`);

  // A second wallchar for the same owner does nothing while the bond lives.
  const second = sim.debugSpawn('wallchar', spot.x, spot.z, { nx: spot.nx, nz: spot.nz });
  sim.handleMessage('p1', { t: 'interact', target: second.id });
  assert.equal(ofKind(sim, 'bond').length, 1, 'no second bond for the same owner');
  assert.equal(sim.ents.get(second.id).s, 'idle');
});

test('a chaser at 12 m in line of sight is shot down by the bond, and the bond leaves', () => {
  const { sim, evs, advance, rng, p } = setup();
  const spot = sim.world.findWallSpot(rng, p.x, p.z, 2, 10);
  const wall = sim.debugSpawn('wallchar', spot.x, spot.z, { nx: spot.nx, nz: spot.nz });
  p.x = spot.x + spot.nx * 0.8;
  p.z = spot.z + spot.nz * 0.8;
  sim.handleMessage('p1', { t: 'interact', target: wall.id });
  const bond = ofKind(sim, 'bond')[0];
  assert.ok(bond, 'bond spawned');
  advance(1);

  // A chaser 12 m from the owner, with line of sight from the 007.
  const cs = chaserSpot(sim, rng, bond.x, bond.z, 11.5, 12.5);
  assert.ok(cs, 'an open spot 12 m from the bond exists');
  const chaser = sim.debugSpawn('chaser', cs.x, cs.z);
  const dist = dist2D(chaser.x, chaser.z, bond.x, bond.z);
  assert.ok(dist > 11 && dist < 13.5, `chaser is about 12 m away (${dist.toFixed(2)})`);

  advance(2);
  const deaths = eventsNamed(evs, 'entDeath').filter((e) => e.id === chaser.id);
  assert.equal(deaths.length, 1, 'the chaser died once');
  assert.equal(deaths[0].cause, 'bond');
  assert.equal(deaths[0].by, 'p1');
  assert.equal(deaths[0].byName, 'Ana');
  assert.equal(sim.ents.has(chaser.id), false, 'the chaser is gone');
  assert.ok(eventsNamed(evs, 'shot').length > 0, 'the bond fired shots');

  // The bond is dismissed by the chaser's death and removed after LEAVE_MS.
  advance((CFG.BOND.LEAVE_MS + 500) / 1000);
  assert.equal(ofKind(sim, 'bond').length, 0, 'the bond is gone');
});

test('a cushion thrown at a chaser kills it with cause cushion', () => {
  const { sim, evs, advance, rng, p } = setup();
  sim.debugGiveItem('p1', 'cushion');
  const cs = chaserSpot(sim, rng, p.x, p.z, 5, 7);
  assert.ok(cs, 'an open spot 5-7 m from the player exists');
  const chaser = sim.debugSpawn('chaser', cs.x, cs.z);

  // Aim at the chaser's body from the player's eye.
  const eyeY = CFG.EYE_H;
  const dx = chaser.x - p.x;
  const dz = chaser.z - p.z;
  const len = Math.hypot(dx, 1.0 - eyeY, dz);
  sim.handleMessage('p1', {
    t: 'throw',
    o: { x: p.x, y: eyeY, z: p.z },
    d: { x: dx / len, y: (1.0 - eyeY) / len, z: dz / len },
  });
  assert.equal(p.item, null, 'the cushion is used up');

  advance(2);
  const deaths = eventsNamed(evs, 'entDeath').filter((e) => e.id === chaser.id);
  assert.equal(deaths.length, 1, 'the chaser died once');
  assert.equal(deaths[0].cause, 'cushion');
  assert.equal(deaths[0].by, 'p1');
  assert.equal(sim.ents.has(chaser.id), false);
});

test('collecting all pieces emits win with the ten collected pieces', () => {
  const { sim, evs, advance } = setup();
  assert.equal(sim.pieces.length, CFG.PIECES.LIST.length);

  sim.debugCollectAll('p1');
  advance(DT);

  assert.equal(sim.state, 'won');
  const wins = eventsNamed(evs, 'win');
  assert.equal(wins.length, 1, 'win is emitted once');
  assert.equal(wins[0].collected.length, sim.pieces.length);
  assert.deepEqual(
    wins[0].collected.map((c) => c.idx),
    sim.pieces.map((q) => q.idx),
    'collected in collection order',
  );
  assert.ok(wins[0].timeMs >= 0);
  assert.equal(eventsNamed(evs, 'pieceCollected').length, sim.pieces.length);
});

test('a rabbit E press makes noises for about 20 s, emitted as positional sfx', () => {
  const { sim, evs, advance, rng, p } = setup();
  // A rabbit 1.2 m in front of the player, inside the rabbit's interaction range.
  const rab = sim.debugSpawn('rabbit', p.x + 1.2, p.z, { ry: 0 });
  assert.ok(rab, 'rabbit spawned');
  void rng;

  sim.handleMessage('p1', { t: 'interact', target: rab.id });
  assert.equal(sim.ents.get(rab.id).s, 'active', 'the rabbit unmasks on E');

  const isNoise = (ev) => ev.e === 'sfx' && /^noises\/noise(0[1-9]|1[01])$/.test(ev.name);
  const before = evs.filter(isNoise).length;
  advance(20);
  const during = evs.filter(isNoise).length - before;
  assert.ok(during >= 3, `several noises during the 20 s window (got ${during})`);

  const noise = evs.filter(isNoise).at(-1);
  assert.equal(typeof noise.x, 'number');
  assert.equal(typeof noise.z, 'number');

  // A second press on the same rabbit does nothing new.
  sim.handleMessage('p1', { t: 'interact', target: rab.id });
  assert.ok(sim.ents.has(rab.id));
});

test('chat round trip: client sendChat -> host -> chat event at every client, sanitized', async () => {
  const { sim } = setup();
  const hostSession = createHostSession({ sim, hostTransport: null, cfg: CFG });

  // In-memory pair: sends are delivered in microtasks, in order.
  const makeEnd = (id) => {
    const end = { id, peer: null, closed: false, msgCbs: [], closeCbs: [] };
    end.send = (obj) => {
      if (end.closed || !end.peer) return;
      const data = structuredClone(obj);
      const target = end.peer;
      queueMicrotask(() => {
        for (const cb of target.msgCbs) cb(data);
      });
    };
    end.onMessage = (cb) => end.msgCbs.push(cb);
    end.onClose = (cb) => end.closeCbs.push(cb);
    end.close = () => {
      if (end.closed) return;
      end.closed = true;
      if (end.peer) end.peer.closed = true;
      queueMicrotask(() => {
        for (const cb of end.closeCbs) cb();
        if (end.peer) for (const cb of end.peer.closeCbs) cb();
      });
    };
    return end;
  };
  const hostEnd = makeEnd('pl-host');
  const clientEnd = makeEnd('pl-client');
  hostEnd.peer = clientEnd;
  clientEnd.peer = hostEnd;

  hostSession.acceptConnection(hostEnd);
  const client = createClientSession(clientEnd, { name: 'Bea', cfg: CFG });
  try {
    const welcome = await client.ready;
    assert.equal(welcome.you, 'pl-host');

    const lines = [];
    client.onEvent((ev) => {
      if (ev.e === 'chat') lines.push(ev);
    });

    assert.equal(client.sendChat('   '), false, 'blank text is not sent');
    assert.equal(client.sendChat('  hola   <b>mundo</b>  '), true);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(lines.length, 1, 'the host broadcast one chat line');
    assert.equal(lines[0].text, 'hola <b>mundo</b>', 'whitespace collapsed, markup kept as text');
    assert.equal(lines[0].name, 'Bea');
    assert.equal(lines[0].pid, 'pl-host');
  } finally {
    clientEnd.close();
    hostSession.stop();
  }
});
