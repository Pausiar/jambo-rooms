import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CFG } from '../../src/config.js';
import { createWorld } from '../../src/world/mapgen.js';
import { mulberry32 } from '../../src/util/rng.js';
import { createController } from '../../src/player/controller.js';
import { createInput } from '../../src/player/input.js';
import { createSpectator } from '../../src/player/spectator.js';
import { findInteractTarget } from '../../src/game/interaction.js';

// Fake input: keys are a Set of KeyboardEvent.code values; mouse deltas are queued.
function fakeInput() {
  const keys = new Set();
  let mdx = 0, mdy = 0;
  return {
    keys,
    isDown: (c) => keys.has(c),
    consumePressed: () => false,
    consumeMouseDelta() {
      const o = { dx: mdx, dy: mdy };
      mdx = 0; mdy = 0;
      return o;
    },
    consumeClick: () => false,
    addMouse(dx, dy) { mdx += dx; mdy += dy; },
  };
}

// Distance from a point to a solid cell's AABB (0 if inside).
function distToCell(x, z, gx, gz, cell) {
  const minX = gx * cell, maxX = minX + cell;
  const minZ = gz * cell, maxZ = minZ + cell;
  const nx = Math.min(Math.max(x, minX), maxX);
  const nz = Math.min(Math.max(z, minZ), maxZ);
  return Math.hypot(x - nx, z - nz);
}

// Returns the largest penetration depth of a circle into any solid cell (<= 0 when clear),
// and the minimum clearance to a solid cell (used to confirm the walker really touched walls).
function clearance(world, x, z, r, cell) {
  let minDist = Infinity;
  const g0x = world.cellOf(x) - 2, g1x = world.cellOf(x) + 2;
  const g0z = world.cellOf(z) - 2, g1z = world.cellOf(z) + 2;
  for (let gx = g0x; gx <= g1x; gx++) {
    for (let gz = g0z; gz <= g1z; gz++) {
      if (!world.isSolidCell(gx, gz)) continue;
      minDist = Math.min(minDist, distToCell(x, z, gx, gz, cell));
    }
  }
  return minDist - r; // negative => penetrating
}

test('controller moves forward (yaw 0 is -Z) and stays in open space', () => {
  const world = createWorld(42);
  const ctl = createController(world, CFG);
  const [spawn] = world.spawnPointsAroundOrigin(1);
  ctl.teleport(spawn.x, spawn.z, 0);
  const input = fakeInput();
  input.keys.add('KeyW');
  const z0 = ctl.state.z;
  for (let i = 0; i < 30; i++) ctl.update(1 / 60, input);
  assert.ok(ctl.state.z < z0 - 0.5, 'moved toward -Z');
  assert.ok(Math.abs(ctl.state.x - spawn.x) < 1e-6, 'no sideways drift');
  assert.equal(world.isSolidAt(ctl.state.x, ctl.state.z), false);
});

test('controller never penetrates walls over a long random walk (real createWorld)', () => {
  const seed = 42;
  const world = createWorld(seed);
  const ctl = createController(world, CFG);
  const r = CFG.PLAYER_RADIUS;
  const [spawn] = world.spawnPointsAroundOrigin(1);
  ctl.teleport(spawn.x, spawn.z, 0);

  const rng = mulberry32(1234);
  const input = fakeInput();
  const keyCodes = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];
  const dt = 1 / 60;
  let contacts = 0;
  let maxPenetration = -Infinity;
  let moved = 0;
  let lastX = ctl.state.x, lastZ = ctl.state.z;

  for (let step = 0; step < 10000; step++) {
    // Re-roll the held keys every ~0.5s and jitter the mouse so the walk covers ground.
    if (step % 30 === 0) {
      input.keys.clear();
      const k = keyCodes[Math.floor(rng() * keyCodes.length)];
      input.keys.add(k);
      if (rng() < 0.3) input.keys.add(keyCodes[Math.floor(rng() * keyCodes.length)]);
      if (rng() < 0.2) input.keys.add('ShiftLeft');
    }
    input.addMouse((rng() - 0.5) * 120, 0);

    ctl.update(dt, input);
    const { x, z } = ctl.state;
    assert.ok(Number.isFinite(x) && Number.isFinite(z), 'finite position');
    assert.equal(world.isSolidAt(x, z), false, `centre inside solid at step ${step}`);

    const c = clearance(world, x, z, r, CFG.CELL);
    maxPenetration = Math.max(maxPenetration, -c);
    if (c < 0.05) contacts++;
    moved += Math.hypot(x - lastX, z - lastZ);
    lastX = x; lastZ = z;
  }

  assert.ok(maxPenetration <= 1e-6, `wall penetration depth ${maxPenetration}`);
  assert.ok(contacts > 0, 'walker reached walls, so the test is meaningful');
  assert.ok(moved > 50, `walker covered ground (moved ${moved.toFixed(1)} m)`);
});

test('controller applies impulses that decay and keeps collision', () => {
  const world = createWorld(42);
  const ctl = createController(world, CFG);
  const [spawn] = world.spawnPointsAroundOrigin(1);
  ctl.teleport(spawn.x, spawn.z, 0);
  const input = fakeInput();
  ctl.applyImpulse(4, 0);
  ctl.update(1 / 60, input);
  const vx1 = ctl.state.vx;
  for (let i = 0; i < 120; i++) ctl.update(1 / 60, input);
  assert.ok(vx1 > 0, 'impulse gives velocity');
  assert.ok(Math.abs(ctl.state.vx) < vx1, 'impulse decays');
  assert.equal(world.isSolidAt(ctl.state.x, ctl.state.z), false);
});

test('findInteractTarget respects the range limit', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  // Cable point y = WALL_H - LENGTH = 1.6, so there is no vertical offset.
  const near = findInteractTarget({ eye, forward, cables: [{ id: 'cb_a', x: 0, z: -2 }], dogs: [], cfg: CFG });
  assert.ok(near && near.id === 'cb_a' && near.kind === 'cable');
  const far = findInteractTarget({ eye, forward, cables: [{ id: 'cb_b', x: 0, z: -3.5 }], dogs: [], cfg: CFG });
  assert.equal(far, null, 'beyond INTERACT_RANGE+0.3 is rejected');
});

test('findInteractTarget respects the angle limit', () => {
  // Eye at dog height so the dog point is level with the eye.
  const eye = { x: 0, y: 0.4, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  // 30 degrees off-axis, distance 2: inside INTERACT_ANGLE_DEG (40).
  const inside = { id: 'dog_in', x: 2 * Math.sin(Math.PI / 6), z: -2 * Math.cos(Math.PI / 6) };
  const t1 = findInteractTarget({ eye, forward, cables: [], dogs: [inside], cfg: CFG });
  assert.ok(t1 && t1.id === 'dog_in' && t1.kind === 'dog');
  // 60 degrees off-axis, distance 2: outside.
  const outside = { id: 'dog_out', x: 2 * Math.sin(Math.PI / 3), z: -2 * Math.cos(Math.PI / 3) };
  assert.equal(findInteractTarget({ eye, forward, cables: [], dogs: [outside], cfg: CFG }), null);
  // Behind the player is never a target.
  assert.equal(
    findInteractTarget({ eye, forward, cables: [], dogs: [{ id: 'dog_b', x: 0, z: 1.5 }], cfg: CFG }),
    null,
  );
});

test('findInteractTarget picks the candidate with the smallest view angle', () => {
  const eye = { x: 0, y: 0.4, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  // Two dogs at the same distance: the centred one wins.
  const side = { id: 'dog_side', x: 1.0, z: -1.7 };
  const centre = { id: 'dog_centre', x: 0.1, z: -1.7 };
  const t = findInteractTarget({ eye, forward, cables: [], dogs: [side, centre], cfg: CFG });
  assert.equal(t.id, 'dog_centre');
  assert.equal(t.prompt, 'Pulsa E para interactuar');
});

test('findInteractTarget mixes cables and dogs, breaking angle ties by distance', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  // Same direction (angle 0), the cable is nearer.
  const cable = { id: 'cb_1_1', x: 0, z: -1 };
  const dog = { id: 'dog_1', x: 0, z: -2 };
  const t = findInteractTarget({ eye, forward, cables: [cable], dogs: [dog], cfg: CFG });
  assert.equal(t.id, 'cb_1_1');
  assert.equal(t.kind, 'cable');
  assert.equal(t.prompt, 'Pulsa E para estirar');
});

test('findInteractTarget returns null with no candidates', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  assert.equal(findInteractTarget({ eye, forward, cables: [], dogs: [], cfg: CFG }), null);
});

test('input testMode counts mouse clicks without pointer lock', () => {
  // Node has no DOM: a plain EventTarget stands in for the canvas, and no window is defined.
  const canvas = new EventTarget();
  const mk = (type, props) => Object.assign(new Event(type), props);
  const input = createInput(canvas, { testMode: true });
  canvas.dispatchEvent(mk('mousedown', { button: 0 }));
  assert.equal(input.consumeClick(), true);
  assert.equal(input.consumeClick(), false);
  canvas.dispatchEvent(mk('mousemove', { movementX: 5, movementY: -3 }));
  assert.deepEqual(input.consumeMouseDelta(), { dx: 5, dy: -3 });
  canvas.dispatchEvent(mk('keydown', { code: 'KeyW', repeat: false }));
  assert.equal(input.isDown('KeyW'), true);
  assert.equal(input.consumePressed('KeyW'), true);
  canvas.dispatchEvent(mk('keyup', { code: 'KeyW' }));
  assert.equal(input.isDown('KeyW'), false);
});

test('input without testMode ignores mouse events when not locked', () => {
  const canvas = new EventTarget();
  const input = createInput(canvas, { testMode: false });
  canvas.dispatchEvent(Object.assign(new Event('mousedown'), { button: 0 }));
  assert.equal(input.consumeClick(), false);
});

test('spectator follows the first alive player and cycles targets', () => {
  const spec = createSpectator(createWorld(42), CFG);
  const cam = { position: { set() {} }, rotation: { order: '', set() {} } };
  const players = [
    { id: 'a', x: 1, z: 2, yaw: 0.5, pitch: 0, alive: false },
    { id: 'b', x: 3, z: 4, yaw: 1, pitch: 0.1, alive: true },
    { id: 'c', x: 5, z: 6, yaw: 0, pitch: 0, alive: true },
  ];
  spec.update(1 / 60, fakeInput(), players, cam);
  assert.equal(spec.mode, 'follow');
  assert.equal(spec.targetId, 'b');
  spec.cycle(players);
  assert.equal(spec.targetId, 'c');
  spec.cycle(players);
  assert.equal(spec.targetId, 'b');
});

test('spectator falls back to free cam when nobody is alive', () => {
  const spec = createSpectator(createWorld(42), CFG);
  const cam = { position: { set() {} }, rotation: { order: '', set() {} } };
  spec.update(1 / 60, fakeInput(), [{ id: 'a', x: 0, z: 0, yaw: 0, pitch: 0, alive: false }], cam);
  assert.equal(spec.mode, 'free');
});

// ---- W6: wallchar, piece and rabbit interaction ----

test('findInteractTarget picks a wallchar with the interact prompt', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const wall = { id: 'wc_1', k: 'wallchar', s: 'idle', x: 0, z: -2 };
  const t = findInteractTarget({ eye, forward, wallchars: [wall], cfg: CFG });
  assert.ok(t && t.id === 'wc_1' && t.kind === 'wallchar');
  assert.equal(t.prompt, 'Pulsa E para interactuar');
});

test('findInteractTarget ignores a used wallchar', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const used = { id: 'wc_2', k: 'wallchar', s: 'used', x: 0, z: -2 };
  assert.equal(findInteractTarget({ eye, forward, wallchars: [used], cfg: CFG }), null);
});

test('findInteractTarget respects the wallchar range', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  // Limit is INTERACT_RANGE + 0.3 + 0.5 = 3.3 m; a wall 3.6 m away is out of reach.
  const far = { id: 'wc_far', k: 'wallchar', s: 'idle', x: 0, z: -3.6 };
  assert.equal(findInteractTarget({ eye, forward, wallchars: [far], cfg: CFG }), null);
});

test('findInteractTarget picks a piece with the pickup prompt', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const piece = { id: 'pc_3', x: 0.2, z: -2 };
  const t = findInteractTarget({ eye, forward, pieces: [piece], cfg: CFG });
  assert.ok(t && t.id === 'pc_3' && t.kind === 'piece');
  assert.equal(t.prompt, 'Pulsa E para recoger');
});

test('findInteractTarget prefers the more centred of a piece and a wallchar', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const piece = { id: 'pc_side', x: 1.4, z: -2 };
  const wall = { id: 'wc_centre', k: 'wallchar', s: 'idle', x: 0.05, z: -2 };
  const t = findInteractTarget({ eye, forward, pieces: [piece], wallchars: [wall], cfg: CFG });
  assert.equal(t.id, 'wc_centre');
  assert.equal(t.kind, 'wallchar');
});

test('findInteractTarget picks an idle rabbit and ignores an unmasked (active) one', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const idle = { id: 'rb_1', k: 'rabbit', s: 'idle', x: 0, z: -2 };
  const t = findInteractTarget({ eye, forward, rabbits: [idle], cfg: CFG });
  assert.ok(t && t.id === 'rb_1' && t.kind === 'rabbit');
  assert.equal(t.prompt, 'Pulsa E para interactuar');

  const active = { id: 'rb_2', k: 'rabbit', s: 'active', x: 0, z: -2 };
  assert.equal(findInteractTarget({ eye, forward, rabbits: [active], cfg: CFG }), null);
});

test('findInteractTarget keeps the old cable and dog behaviour when new lists are absent', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const t = findInteractTarget({ eye, forward, cables: [{ id: 'cb_9', x: 0, z: -2 }], cfg: CFG });
  assert.equal(t.kind, 'cable');
  assert.equal(findInteractTarget({ eye, forward, cfg: CFG }), null);
});

// ---- W3: speed multiplier, vending and bread interaction ----

// Holds the current keys for 2 s and returns the steady planar velocity magnitude.
// Velocity is independent of wall collisions, so the walker can stay against a wall.
function steadySpeed(ctl, input, seconds = 2) {
  const dt = 1 / 60;
  for (let i = 0; i < Math.round(seconds / dt); i++) ctl.update(dt, input);
  return Math.hypot(ctl.state.vx, ctl.state.vz);
}

test('controller speed multiplier scales walk and run, clamps, and NaN resets to 1', () => {
  const world = createWorld(42);
  const ctl = createController(world, CFG);
  const [spawn] = world.spawnPointsAroundOrigin(1);
  ctl.teleport(spawn.x, spawn.z, 0);
  const input = fakeInput();
  input.keys.add('KeyW');

  assert.equal(ctl.getSpeedMult(), 1);
  ctl.setSpeedMult(1.5);
  assert.equal(ctl.getSpeedMult(), 1.5);
  const walk = steadySpeed(ctl, input);
  assert.ok(Math.abs(walk - CFG.WALK_SPEED * 1.5) <= CFG.WALK_SPEED * 1.5 * 0.05, `walk ${walk}`);

  input.keys.add('ShiftLeft');
  const run = steadySpeed(ctl, input);
  assert.ok(Math.abs(run - CFG.RUN_SPEED * 1.5) <= CFG.RUN_SPEED * 1.5 * 0.05, `run ${run}`);
  input.keys.delete('ShiftLeft');

  ctl.setSpeedMult(1);
  const normal = steadySpeed(ctl, input);
  assert.ok(Math.abs(normal - CFG.WALK_SPEED) <= CFG.WALK_SPEED * 0.05, `normal ${normal}`);

  ctl.setSpeedMult(NaN);
  assert.equal(ctl.getSpeedMult(), 1, 'NaN gives 1');
  ctl.setSpeedMult('fast');
  assert.equal(ctl.getSpeedMult(), 1, 'non-number gives 1');
  ctl.setSpeedMult(100);
  assert.equal(ctl.getSpeedMult(), 3, 'clamped to 3');
  ctl.setSpeedMult(0);
  assert.equal(ctl.getSpeedMult(), 0.1, 'clamped to 0.1');
});

test('findInteractTarget returns a ready vending with the buy prompt', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const vend = { id: 'vd_1', k: 'vending', s: 'ready', ry: 0, c: 0, x: 0, z: -2 };
  const t = findInteractTarget({ eye, forward, vendings: [vend], cfg: CFG });
  assert.ok(t && t.id === 'vd_1' && t.kind === 'vending');
  assert.equal(t.prompt, 'Pulsa E para comprar fanta sin querer (50 puntos)');
  assert.equal(t.disabled, false);
});

test('findInteractTarget shows a cooling vending as disabled with the countdown', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const vend = { id: 'vd_2', k: 'vending', s: 'cooldown', ry: 0, c: 7, x: 0, z: -2 };
  const t = findInteractTarget({ eye, forward, vendings: [vend], cfg: CFG });
  assert.ok(t && t.id === 'vd_2' && t.kind === 'vending');
  assert.equal(t.prompt, 'Espera… 7 s');
  assert.equal(t.disabled, true);
});

test('findInteractTarget aims a vending at its front face along the wall normal', () => {
  // Normal +X (ry = pi/2): the front face is 0.375 m out along +X, so the aim point sits off-axis.
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const vend = { id: 'vd_3', k: 'vending', s: 'ready', ry: Math.PI / 2, c: 0, x: 0, z: -2 };
  const t = findInteractTarget({ eye, forward, vendings: [vend], cfg: CFG });
  assert.ok(t && t.id === 'vd_3');
  assert.equal(t.disabled, false);
});

test('findInteractTarget shows bread as buyable below full hp and disabled at full hp', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const bread = { id: 'br_1', k: 'bread', s: 'idle', x: 0, z: -2 };
  const hurt = findInteractTarget({ eye, forward, breads: [bread], hp: 50, cfg: CFG });
  assert.ok(hurt && hurt.id === 'br_1' && hurt.kind === 'bread');
  assert.equal(hurt.prompt, 'Pulsa E para bocata sin querer');
  assert.equal(hurt.disabled, false);

  const full = findInteractTarget({ eye, forward, breads: [bread], hp: 100, cfg: CFG });
  assert.ok(full && full.id === 'br_1');
  assert.equal(full.prompt, 'Vida al máximo');
  assert.equal(full.disabled, true);
});

test('findInteractTarget ignores an eaten bread and skips non-matching k entries', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const eaten = { id: 'br_2', k: 'bread', s: 'eaten', x: 0, z: -2 };
  assert.equal(findInteractTarget({ eye, forward, breads: [eaten], hp: 50, cfg: CFG }), null);

  const wrongBread = { id: 'br_3', k: 'vending', s: 'idle', x: 0, z: -2 };
  assert.equal(findInteractTarget({ eye, forward, breads: [wrongBread], hp: 50, cfg: CFG }), null);

  const wrongVend = { id: 'vd_4', k: 'bread', s: 'ready', ry: 0, c: 0, x: 0, z: -2 };
  assert.equal(findInteractTarget({ eye, forward, vendings: [wrongVend], cfg: CFG }), null);
});

test('findInteractTarget reports disabled:false for the existing kinds', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const t = findInteractTarget({ eye, forward, cables: [{ id: 'cb_d', x: 0, z: -2 }], cfg: CFG });
  assert.equal(t.disabled, false);
});

test('findInteractTarget: idle clock and rada get their prompts; a spinning clock is skipped', () => {
  const eye = { x: 0, y: CFG.EYE_H, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const clk = { id: 'c1', k: 'clock', s: 'idle', x: 0, z: -3 };
  const t = findInteractTarget({ eye, forward, clocks: [clk], cfg: CFG });
  assert.ok(t && t.kind === 'clock' && t.prompt === 'Pulsa E para tocar el reloj');
  assert.equal(findInteractTarget({ eye, forward, clocks: [{ ...clk, s: 'spin' }], cfg: CFG }), null);
  const rd = { id: 'r1', k: 'rada', s: 'idle', x: 0, z: -2 };
  const t2 = findInteractTarget({ eye, forward, radas: [rd], cfg: CFG });
  assert.ok(t2 && t2.kind === 'rada' && t2.id === 'r1');
});

test('findInteractTarget: Monster pickup, and corpse prompt depends on carrying a Monster', () => {
  const eye = { x: 0, y: CFG.EYE_H, z: 0 };
  const forward = { x: 0, y: 0, z: -1 };
  const mon = { id: 'm1', k: 'monster', s: 'idle', x: 0, z: -2 };
  const t = findInteractTarget({ eye, forward, monsters: [mon], cfg: CFG });
  assert.ok(t && t.kind === 'monster');
  const corpse = { id: 'C', name: 'Bo', x: 0, z: -2.5 };
  const no = findInteractTarget({ eye, forward, corpses: [corpse], cfg: CFG });
  assert.ok(no && no.id === 'rv_C' && no.disabled === true);
  const yes = findInteractTarget({ eye, forward, corpses: [corpse], hasMonster: true, cfg: CFG });
  assert.ok(yes && yes.disabled === false && yes.prompt.includes('Bo'));
});
