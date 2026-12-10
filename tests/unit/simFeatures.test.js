import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HostSim } from '../../src/sim/hostSim.js';
import { computePieces, piecesNear } from '../../src/world/pieces.js';
import { CFG } from '../../src/config.js';
import { dist2D } from '../../src/util/math.js';

// Fake entity module: records creations; update() is controlled by opts.update.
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
        s: opts.initialState ?? 'idle',
        nx: params.nx,
        nz: params.nz,
        owner: params.ownerPid ?? null,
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

// Fake modules. `ctl` lets a test steer the foot's lifetime and record dismissals.
function makeModules(ctl) {
  const bond = fakeModule('bond');
  bond.dismissed = [];
  bond.dismiss = (ent) => {
    bond.dismissed.push(ent);
  };
  return {
    clock: fakeModule('clock'),
    chaser: fakeModule('chaser', { initialState: 'chase' }),
    ink: fakeModule('ink', { update: () => false }),
    dog: fakeModule('dog'),
    foot: fakeModule('foot', { update: () => ctl.footKeep }),
    wallchar: fakeModule('wallchar'),
    bond,
    rabbit: fakeModule('rabbit'),
    vending: fakeModule('vending'),
    bread: fakeModule('bread'),
  };
}

function makeSim({ seed = 42, cfg = CFG } = {}) {
  const clock = { t: 0 };
  const ctl = { footKeep: true };
  const mods = makeModules(ctl);
  const sim = new HostSim({ seed, cfg, now: () => clock.t, entityModules: mods });
  const events = [];
  sim.onEvent((ev, toPid) => events.push({ ...ev, to: toPid }));
  return { sim, clock, events, mods, ctl };
}

const byType = (events, e) => events.filter((ev) => ev.e === e);

// First open cell with a solid cell directly on its +x side. A ray from the
// open cell's centre toward +x hits that wall at 1 m.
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

// Pieces placed far from the spawn area unless a test moves a player next to one.
function makePieces(n = CFG.PIECES.LIST.length, x0 = 500, z0 = 500) {
  return Array.from({ length: n }, (_, idx) => ({
    idx,
    id: `pc_${idx}`,
    key: CFG.PIECES.LIST[idx % CFG.PIECES.LIST.length].key,
    name: CFG.PIECES.LIST[idx % CFG.PIECES.LIST.length].name,
    img: CFG.PIECES.LIST[idx % CFG.PIECES.LIST.length].img,
    x: x0 + idx * 10,
    z: z0,
  }));
}

// ---- chat ----------------------------------------------------------------

test('chat broadcasts {pid, name, color, text} to everyone', () => {
  const { sim, events } = makeSim();
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  sim.handleMessage('H', { t: 'chat', text: 'hola' });
  const ch = byType(events, 'chat');
  assert.equal(ch.length, 1);
  assert.deepEqual(
    { pid: ch[0].pid, name: ch[0].name, color: ch[0].color, text: ch[0].text },
    { pid: 'H', name: 'Ana', color: h.color, text: 'hola' },
  );
  assert.equal(ch[0].to, null, 'chat is broadcast, not targeted');
});

test('chat is sanitized: control chars become spaces, whitespace collapses, cut at 120 code points, no HTML escaping', () => {
  const { sim, clock, events } = makeSim();
  sim.addPlayer('H', 'Ana');
  sim.startRound();

  sim.handleMessage('H', { t: 'chat', text: '  <b>hi</b>\u0007  there  ' });
  clock.t += 1000;
  sim.handleMessage('H', { t: 'chat', text: 'x'.repeat(200) });
  clock.t += 1000;
  sim.handleMessage('H', { t: 'chat', text: '\u{1F600}'.repeat(130) });

  const ch = byType(events, 'chat');
  assert.equal(ch.length, 3);
  assert.equal(ch[0].text, '<b>hi</b> there');
  assert.equal(ch[1].text.length, CFG.CHAT.MAX_LEN);
  assert.equal(Array.from(ch[2].text).length, CFG.CHAT.MAX_LEN);
  assert.ok(Array.from(ch[2].text).every((c) => c === '\u{1F600}'), 'emoji are not split');
});

test('an empty chat after sanitizing is dropped and does not use up the rate limit', () => {
  const { sim, clock, events } = makeSim();
  sim.addPlayer('H', 'Ana');
  sim.startRound();
  clock.t = 0;
  sim.handleMessage('H', { t: 'chat', text: '  \u0001 ​ \t ' });
  assert.equal(byType(events, 'chat').length, 0);
  sim.handleMessage('H', { t: 'chat', text: 'ok' });
  assert.equal(byType(events, 'chat').length, 1, 'the empty one did not start the 1 s window');
});

test('chat is limited to one accepted message per second per player', () => {
  const { sim, clock, events } = makeSim();
  sim.addPlayer('H', 'Ana');
  sim.addPlayer('C', 'Bo');
  sim.startRound();

  clock.t = 0;
  sim.handleMessage('H', { t: 'chat', text: 'a' });
  clock.t = 999;
  sim.handleMessage('H', { t: 'chat', text: 'b' });
  assert.deepEqual(byType(events, 'chat').map((e) => e.text), ['a'], 'within 1 s: dropped');

  clock.t = 1000;
  sim.handleMessage('H', { t: 'chat', text: 'c' });
  sim.handleMessage('C', { t: 'chat', text: 'd' });
  assert.deepEqual(byType(events, 'chat').map((e) => e.text), ['a', 'c', 'd'], 'after 1 s passes; limit is per player');
});

test('chat works in the lobby and when dead', () => {
  const { sim, clock, events } = makeSim();
  sim.addPlayer('H', 'Ana');
  clock.t = 0;
  sim.handleMessage('H', { t: 'chat', text: 'en el lobby' });
  assert.equal(byType(events, 'chat').length, 1);

  sim.startRound();
  sim.debugDamage('H', 1000); // dead, but the round goes on for the test
  clock.t = 2000;
  sim.handleMessage('H', { t: 'chat', text: 'muerto' });
  assert.deepEqual(byType(events, 'chat').map((e) => e.text), ['en el lobby', 'muerto']);
});

// ---- cushion vs chasers ---------------------------------------------------

test('a cushion that hits a chaser gives explosion, then entDeath{cause cushion, by owner}; the chaser is gone', () => {
  const { sim, events } = makeSim();
  const h = sim.addPlayer('H');
  sim.startRound();
  h.x = -5;
  h.z = -5;
  const c = sim.spawnEntity('chaser', { x: 1, z: 1 });
  sim.proj.spawn({ kind: 'cushion', x: -3, y: 1.2, z: 1, vx: 14, vy: 0, vz: 0, ownerId: 'H' });
  sim.step(0.5);

  const ex = byType(events, 'explosion');
  const dead = byType(events, 'entDeath');
  assert.equal(ex.length, 1);
  assert.equal(dead.length, 1);
  assert.equal(dead[0].id, c.id);
  assert.equal(dead[0].k, 'chaser');
  assert.equal(dead[0].cause, 'cushion');
  assert.equal(dead[0].by, 'H');
  assert.equal(dead[0].byName, h.name);
  assert.ok(events.indexOf(ex[0]) < events.indexOf(dead[0]), 'explosion is emitted first');
  assert.equal(sim.ents.has(c.id), false);
});

test('an AoE kill: a cushion hitting a wall kills chasers within AOE_RADIUS + HIT_RADIUS only', () => {
  const { sim, events } = makeSim();
  sim.addPlayer('H');
  sim.startRound();
  const spot = findWallOrigin(sim.world);
  // The wall impact is about 1 m east of spot. The near chaser is 3 m from it,
  // the far one 7 m (AOE 4 + hit radius 0.7 = 4.7 m).
  const near = sim.spawnEntity('chaser', { x: spot.x - 2, z: spot.z });
  const far = sim.spawnEntity('chaser', { x: spot.x - 6, z: spot.z });
  sim.proj.spawn({ kind: 'cushion', x: spot.x, y: 1.5, z: spot.z, vx: 14, vy: 0, vz: 0, ownerId: 'H' });
  sim.step(0.5);

  assert.equal(byType(events, 'explosion').length, 1);
  const dead = byType(events, 'entDeath');
  assert.equal(dead.length, 1, 'only the near chaser dies');
  assert.equal(dead[0].id, near.id);
  assert.equal(dead[0].cause, 'cushion');
  assert.equal(dead[0].by, 'H');
  assert.equal(sim.ents.has(far.id), true);
});

test('a chaser that is leaving is not hit by a cushion', () => {
  const { sim, events } = makeSim();
  sim.addPlayer('H');
  sim.startRound();
  const c = sim.spawnEntity('chaser', { x: 1, z: 1 });
  c.s = 'leave';
  sim.proj.spawn({ kind: 'cushion', x: -3, y: 1.2, z: 1, vx: 14, vy: 0, vz: 0, ownerId: 'H' });
  sim.step(0.5);
  assert.equal(byType(events, 'entDeath').length, 0);
  assert.equal(sim.ents.has(c.id), true);
});

test('a bond is dismissed when its chaser dies by a cushion', () => {
  const { sim, mods } = makeSim();
  sim.addPlayer('H');
  sim.startRound();
  const c = sim.spawnEntity('chaser', { x: 1, z: 1 });
  const b = sim.spawnEntity('bond', { x: -2, z: 1, ownerPid: 'H' });
  sim.proj.spawn({ kind: 'cushion', x: -3, y: 1.2, z: 1, vx: 14, vy: 0, vz: 0, ownerId: 'H' });
  sim.step(0.5);
  assert.equal(sim.ents.has(c.id), false);
  assert.deepEqual(mods.bond.dismissed, [b]);
});

test('a bond is dismissed when its chaser dies by a 007 (killEntity), but not for other kinds', () => {
  const { sim, mods } = makeSim();
  sim.addPlayer('H');
  sim.startRound();
  const c = sim.spawnEntity('chaser', { x: 1, z: 1 });
  const r = sim.spawnEntity('rabbit', { x: 3, z: 3 });
  const b = sim.spawnEntity('bond', { x: -2, z: 1, ownerPid: 'H' });

  assert.equal(sim.killEntity(r.id, { cause: 'test' }), true);
  assert.deepEqual(mods.bond.dismissed, [], 'a rabbit death dismisses nothing');

  assert.equal(sim.killEntity(c.id, { cause: 'bond', by: 'H' }), true);
  assert.deepEqual(mods.bond.dismissed, [b]);
  assert.equal(sim.killEntity(c.id, { cause: 'bond', by: 'H' }), false, 'already gone');
});

test('pens pass through chasers', () => {
  const { sim, events } = makeSim();
  sim.addPlayer('H');
  sim.startRound();
  const c = sim.spawnEntity('chaser', { x: 1, z: 1 });
  sim.proj.spawn({ kind: 'pen', x: -3, y: 1.2, z: 1, vx: 14, vy: 0, vz: 0, ownerId: 'nobody' });
  sim.step(0.5);
  assert.equal(byType(events, 'entDeath').length, 0);
  assert.equal(byType(events, 'explosion').length, 0);
  assert.equal(sim.ents.has(c.id), true);
});

// ---- pieces ----------------------------------------------------------------

test('frontier piece copies are collected by E and by walking over them; collecting marks the idx for the team', () => {
  const { sim, events } = makeSim();
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  let copy = null;
  for (let r = 3; r < 12 && !copy; r++) {
    for (const [sx, sz] of [[r, r], [-r, r], [r, -r], [-r, -r]]) {
      const list = piecesNear(sim.world, sx * CFG.PIECES.REGION + 50, sz * CFG.PIECES.REGION + 50);
      if (list.length) { copy = list[0]; break; }
    }
  }
  assert.ok(copy, 'a frontier copy exists');
  h.x = copy.x + 2;
  h.z = copy.z;
  sim.handleMessage('H', { t: 'interact', target: copy.id });
  assert.ok(sim.collected.has(copy.idx), 'E collects a frontier copy');
  assert.equal(byType(events, 'pieceCollected').length, 1);
  sim.handleMessage('H', { t: 'interact', target: 'pc_99_1_1' });
  assert.equal(sim.collected.size, 1, 'a bogus id does nothing');
});

test('E interact collects a piece within INTERACT_RANGE + 1, and not one out of range', () => {
  const { sim, events } = makeSim();
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  h.x = 1;
  h.z = 1;
  sim.pieces = makePieces();
  sim.pieces[0].x = 1 + 3; // 3 m, inside 3.5
  sim.pieces[0].z = 1;
  sim.pieces[1].x = 1 + 6; // 6 m, outside
  sim.pieces[1].z = 1;

  sim.handleMessage('H', { t: 'interact', target: 'pc_1' });
  assert.equal(sim.collected.size, 0, 'out of range does not collect');

  sim.handleMessage('H', { t: 'interact', target: 'pc_0' });
  assert.equal(sim.collected.size, 1);
  const pc = byType(events, 'pieceCollected');
  assert.equal(pc.length, 1);
  assert.deepEqual(
    { idx: pc[0].idx, pid: pc[0].pid, name: pc[0].name, got: pc[0].got, total: pc[0].total },
    { idx: 0, pid: 'H', name: 'Ana', got: 1, total: 10 },
  );

  sim.handleMessage('H', { t: 'interact', target: 'pc_0' });
  assert.equal(byType(events, 'pieceCollected').length, 1, 'a collected piece is not collected again');
});

test('auto pickup collects a piece within PICKUP_RADIUS (1.5 m) on step', () => {
  const { sim, events } = makeSim();
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  h.x = 1;
  h.z = 1;
  sim.pieces = makePieces();
  sim.pieces[0].x = 1 + 1.0;
  sim.pieces[0].z = 1;
  sim.pieces[1].x = 1 + 2.0;
  sim.pieces[1].z = 1;

  sim.step(0.1);
  assert.deepEqual([...sim.collected.keys()], [0]);
  assert.equal(byType(events, 'pieceCollected').length, 1);
  assert.equal(byType(events, 'pieceCollected')[0].pid, 'H');
});

test('dead players do not auto-pick pieces, and got is in the snapshot and in welcome', () => {
  const { sim } = makeSim();
  const h = sim.addPlayer('H', 'Ana');
  const c = sim.addPlayer('C', 'Bo');
  sim.startRound();
  sim.pieces = makePieces();
  sim.pieces[2].x = h.x + 0.5;
  sim.pieces[2].z = h.z;
  sim.pieces[3].x = c.x + 0.5;
  sim.pieces[3].z = c.z;
  sim.debugDamage('H', 1000); // H dies, C lives
  sim.step(0.1);

  assert.deepEqual([...sim.collected.keys()], [3], 'only the living player picks up');
  assert.deepEqual(sim.buildSnapshot().got, [3]);
  assert.deepEqual(sim.buildWelcome('C').got, [3]);
  assert.deepEqual(sim.buildWelcome('H').got, [3], 'welcome carries the team got too');
});

test('collecting 10/10 gives win and state won, with no gameOver', () => {
  const { sim, clock, events } = makeSim();
  sim.addPlayer('H', 'Ana');
  sim.startRound();
  sim.pieces = makePieces(10);
  sim.debugCollectAll('H');
  clock.t = 5000; // startedAt was 0
  sim.step(0.1);

  const win = byType(events, 'win');
  assert.equal(win.length, 1);
  assert.equal(win[0].timeMs, 5000);
  assert.equal(win[0].collected.length, 10);
  assert.deepEqual(win[0].collected[0], { idx: 0, pid: 'H', name: 'Ana' });
  assert.equal(sim.state, 'won');
  assert.equal(byType(events, 'gameOver').length, 0);

  const tick = sim.tick;
  sim.step(0.1);
  assert.equal(sim.tick, tick, 'no simulation after the win');
});

test('restart from won gives a new seed and an empty got', () => {
  const { sim, clock, events } = makeSim();
  sim.addPlayer('H', 'Ana');
  sim.startRound();
  sim.pieces = makePieces(10);
  sim.debugCollectAll('H');
  sim.step(0.1);
  assert.equal(sim.state, 'won');
  const seedBefore = sim.seed;

  clock.t += 1000;
  sim.handleMessage('H', { t: 'restart' });
  assert.equal(sim.state, 'playing');
  assert.notEqual(sim.seed, seedBefore);
  assert.deepEqual(sim.buildSnapshot().got, []);
  assert.equal(byType(events, 'roundStart').length, 2);
});

test('restart from over also clears got', () => {
  const { sim, clock } = makeSim();
  sim.addPlayer('H', 'Ana');
  sim.addPlayer('C', 'Bo');
  sim.startRound();
  sim.pieces = makePieces(10);
  const h = sim.players.get('H');
  h.x = sim.pieces[0].x - 0.5; // one piece by auto pickup, not a win
  h.z = sim.pieces[0].z;
  sim.step(0.1);
  assert.equal(sim.collected.size, 1);
  sim.debugDamage('H', 1000);
  sim.debugDamage('C', 1000);
  sim.step(0.1);
  assert.equal(sim.state, 'over');
  assert.equal(sim.buildSnapshot().got.length, 1, 'got survives into the over state');
  clock.t += 1000;
  sim.handleMessage('H', { t: 'restart' });
  assert.equal(sim.state, 'playing');
  assert.deepEqual(sim.buildSnapshot().got, []);
});

test('the all-dead gameOver carries got', () => {
  const { sim, events } = makeSim();
  const h = sim.addPlayer('H', 'Ana');
  const c = sim.addPlayer('C', 'Bo');
  sim.startRound();
  sim.pieces = makePieces(10);
  h.x = sim.pieces[0].x - 0.5; // auto pickup of piece 0 by H
  h.z = sim.pieces[0].z;
  c.x = sim.pieces[1].x - 0.5; // auto pickup of piece 1 by C
  c.z = sim.pieces[1].z;
  sim.step(0.1);
  assert.equal(sim.collected.size, 2);

  sim.debugDamage('H', 1000);
  sim.debugDamage('C', 1000);
  sim.step(0.1);

  const go = byType(events, 'gameOver');
  assert.equal(go.length, 1);
  assert.equal(go[0].got, 2);
  assert.equal(sim.state, 'over');
});

// ---- director -----------------------------------------------------------------

test('foot spawns at 30 s, never more than one at a time, the next one 30 s after the last is gone', () => {
  const { sim, mods, ctl } = makeSim();
  const h = sim.addPlayer('H');
  sim.startRound();

  for (let s = 1; s <= 29; s++) sim.step(1);
  assert.equal(mods.foot.created.length, 0, 'none before 30 s');

  sim.step(1); // 30 s
  assert.equal(mods.foot.created.length, 1, 'first foot at 30 s');
  const foot = mods.foot.created[0];
  assert.equal(foot.targetPid, 'H');
  const d = dist2D(foot.x, foot.z, h.x, h.z);
  assert.ok(d >= CFG.FOOT.SPAWN_MIN && d <= CFG.FOOT.SPAWN_MAX, `spawn distance ${d}`);

  for (let s = 31; s <= 40; s++) {
    sim.step(1);
    assert.equal(sim.ctx.entsOfKind('foot').length, 1, `at most one at ${s} s`);
  }
  assert.equal(mods.foot.created.length, 1);

  // The foot leaves at 41 s. The director notices at 42 s, and the next one is due 30 s later.
  ctl.footKeep = false;
  sim.step(1); // 41 s: removed in the entity loop
  assert.equal(sim.ctx.entsOfKind('foot').length, 0);
  ctl.footKeep = true;
  for (let s = 42; s <= 71; s++) sim.step(1);
  assert.equal(mods.foot.created.length, 1, 'no new foot before 30 s after the removal');
  sim.step(1); // 72 s
  assert.equal(mods.foot.created.length, 2, 'next foot 31 s after removal (>= 30 s)');
});

test('foot retries every RETRY_MS when there is no spawn point', () => {
  const { sim, mods } = makeSim();
  sim.addPlayer('H');
  sim.startRound();
  const world = sim.world;
  const orig = world.findSpawnPoint;
  world.findSpawnPoint = () => null;

  for (let s = 1; s <= 32; s++) sim.step(1); // attempts at 30 s and 32 s, both fail
  assert.equal(mods.foot.created.length, 0);

  world.findSpawnPoint = orig;
  sim.step(1); // 33 s: not yet due (retry at 34 s)
  assert.equal(mods.foot.created.length, 0);
  sim.step(1); // 34 s
  assert.equal(mods.foot.created.length, 1, 'retry succeeds once a spawn point exists');
});

test('wall characters: at most 2 alive, with the AVOID_R of existing ones passed to findWallSpot', () => {
  const { sim, mods } = makeSim();
  sim.addPlayer('H');
  sim.startRound();
  const calls = [];
  let n = 0;
  sim.world.findWallSpot = (rng, cx, cz, minD, maxD, opts) => {
    calls.push({ minD, maxD, avoid: opts.avoid.map((a) => ({ ...a })) });
    n += 1;
    return { x: 100 + n, z: 100, nx: 0, nz: 1, gx: 0, gz: 0 };
  };

  for (let s = 1; s <= 300; s++) {
    sim.step(1);
    assert.ok(sim.ctx.entsOfKind('wallchar').length <= CFG.WALLCHAR.MAX);
  }
  assert.equal(sim.ctx.entsOfKind('wallchar').length, CFG.WALLCHAR.MAX, 'fills up to the max');
  assert.equal(mods.wallchar.created.length, CFG.WALLCHAR.MAX);
  const w = mods.wallchar.created[0];
  assert.equal(w.nz, 1, 'the wall normal is passed through');

  assert.ok(calls.length >= 2);
  assert.equal(calls[0].minD, CFG.WALLCHAR.SPAWN_MIN);
  assert.equal(calls[0].maxD, CFG.WALLCHAR.SPAWN_MAX);
  const withOne = calls.find((c) => c.avoid.length === 1);
  assert.ok(withOne, 'a later call avoids the existing wall character');
  assert.equal(withOne.avoid[0].r, CFG.WALLCHAR.AVOID_R);
});

test('rabbit: spawns after SPAWN_INTERVAL_MS 20-45 m from a player, and at most MAX alive', () => {
  const { sim, mods } = makeSim();
  const h = sim.addPlayer('H');
  sim.startRound();

  for (let s = 1; s <= 59; s++) sim.step(1);
  assert.equal(mods.rabbit.created.length, 0, 'none before the interval');
  sim.step(1); // 60 s
  assert.equal(mods.rabbit.created.length, 1);
  const r = mods.rabbit.created[0];
  const d = dist2D(r.x, r.z, h.x, h.z);
  assert.ok(d >= CFG.RABBIT.SPAWN_MIN && d <= CFG.RABBIT.SPAWN_MAX, `spawn distance ${d}`);

  for (let s = 61; s <= 180; s++) sim.step(1);
  assert.equal(sim.ctx.entsOfKind('rabbit').length, 1, 'MAX is 1');
  assert.equal(mods.rabbit.created.length, 1);
});

test('restart recomputes pieces for the new seed', () => {
  const { sim } = makeSim();
  sim.addPlayer('H', 'Ana');
  sim.startRound();
  sim.debugDamage('H', 1000);
  sim.step(0.1);
  assert.equal(sim.state, 'over');
  sim.handleMessage('H', { t: 'restart' });
  assert.equal(sim.state, 'playing');
  assert.deepEqual(sim.pieces, computePieces(sim.world, CFG));
});

test('veilHit marks the player in snapshots (vl) for OVERLAY_MS, so other players can see the burka', () => {
  const { sim, clock } = makeSim();
  sim.addPlayer('H', 'Ana');
  sim.addPlayer('C', 'Bo');
  sim.startRound();
  const vl = (id) => sim.buildSnapshot().players.find((q) => q.id === id).vl;
  assert.equal(vl('H'), 0);
  sim.emit({ e: 'veilHit', pid: 'H' }, 'H');
  assert.equal(vl('H'), 1);
  assert.equal(vl('C'), 0, 'only the touched player');
  clock.t += CFG.PREACHER.OVERLAY_MS - 1;
  assert.equal(vl('H'), 1);
  clock.t += 2;
  assert.equal(vl('H'), 0, 'veil ends with the overlay');
});

function makeRealSim() {
  const clock = { t: 0 };
  const sim = new HostSim({ seed: 42, cfg: CFG, now: () => clock.t });
  const events = [];
  sim.onEvent((ev, toPid) => events.push({ ...ev, to: toPid }));
  return { sim, clock, events };
}

test('rada: E gives the radar to the taker, snapshot lists holders, it expires and ends on death', () => {
  const { sim, clock, events } = makeRealSim();
  const h = sim.addPlayer('H', 'Ana');
  sim.addPlayer('C', 'Bo');
  sim.startRound();
  const holders = () => sim.buildSnapshot().rada;
  assert.deepEqual(holders(), []);
  const r = sim.spawnEntity('rada', { x: 1, z: 1 });
  h.x = 1.5;
  h.z = 1;
  sim.handleMessage('H', { t: 'interact', target: r.id });
  const taken = byType(events, 'radaTaken');
  assert.equal(taken.length, 1);
  assert.equal(taken[0].pid, 'H');
  assert.deepEqual(holders(), ['H']);
  clock.t += CFG.RADA.DURATION_MS + 1;
  assert.deepEqual(holders(), []);
  sim.giveRada('H', 10000);
  assert.deepEqual(holders(), ['H']);
  sim.kill('H', 'test');
  assert.deepEqual(holders(), [], 'a dead holder no longer shows the radar');
});

test('clock interact is routed to the clock module within range only', () => {
  const { sim, events } = makeRealSim();
  const h = sim.addPlayer('H', 'Ana');
  sim.startRound();
  const c = sim.spawnEntity('clock', { x: 20, z: 20 });
  h.x = 0; h.z = 0;
  sim.handleMessage('H', { t: 'interact', target: c.id });
  assert.equal(c.s, 'idle', 'out of range');
  h.x = 19; h.z = 20;
  sim.handleMessage('H', { t: 'interact', target: c.id });
  assert.equal(c.s, 'spin');
  assert.ok(byType(events, 'sfx').some((e) => e.name === 'clock'));
});
