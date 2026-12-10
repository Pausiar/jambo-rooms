import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createThirdPersonCamera,
  computeChaseCamera,
  createChaseState,
  CHASE_DEFAULTS,
} from '../../src/player/thirdPerson.js';

const DT = 1 / 60;

function fakeCamera() {
  const v = {
    x: 0, y: 0, z: 0,
    set(x, y, z) { this.x = x; this.y = y; this.z = z; },
  };
  const r = {
    x: 0, y: 0, z: 0, order: 'XYZ',
    set(x, y, z) { this.x = x; this.y = y; this.z = z; },
  };
  return { position: v, rotation: r };
}

const openWorld = { isSolidAt: () => false };

// Forward vector of a YXZ camera rotation (same convention as forwardFromYawPitch).
function forwardOf(rx, ry) {
  return {
    x: -Math.sin(ry) * Math.cos(rx),
    y: Math.sin(rx),
    z: -Math.cos(ry) * Math.cos(rx),
  };
}

function runFrames(tp, target, camera, world, frames) {
  let pose = null;
  for (let i = 0; i < frames; i++) pose = tp.update(DT, target, camera, world);
  return pose;
}

test('camera sits behind the target, facing it, at the chase distance', () => {
  const tp = createThirdPersonCamera();
  const cam = fakeCamera();
  const target = { x: 10, z: -4, yaw: 0.7, pitch: 0 };
  runFrames(tp, target, cam, openWorld, 600);

  const fwd = { x: -Math.sin(target.yaw), z: -Math.cos(target.yaw) };
  const ox = cam.position.x - target.x;
  const oz = cam.position.z - target.z;
  const along = ox * fwd.x + oz * fwd.z;
  assert.ok(along < 0, `camera should be behind the target, dot=${along}`);
  assert.ok(Math.abs(Math.hypot(ox, oz) - CHASE_DEFAULTS.distance) < 0.01);
  assert.ok(Math.abs(along + CHASE_DEFAULTS.distance) < 0.01, 'camera is straight behind');
});

test('camera height is 2.6 m at pitch 0 after convergence', () => {
  const tp = createThirdPersonCamera();
  const cam = fakeCamera();
  runFrames(tp, { x: 0, z: 0, yaw: 0, pitch: 0 }, cam, openWorld, 600);
  assert.ok(Math.abs(cam.position.y - 2.6) < 1e-6, `y=${cam.position.y}`);
});

test('camera looks at the aim point 1.4 m above the target', () => {
  const tp = createThirdPersonCamera();
  const cam = fakeCamera();
  const target = { x: -3, z: 8, yaw: -2.1, pitch: 0 };
  runFrames(tp, target, cam, openWorld, 600);

  const f = forwardOf(cam.rotation.x, cam.rotation.y);
  const ax = target.x - cam.position.x;
  const ay = CHASE_DEFAULTS.aimHeight - cam.position.y;
  const az = target.z - cam.position.z;
  const len = Math.hypot(ax, ay, az);
  assert.ok(Math.abs(f.x - ax / len) < 1e-6);
  assert.ok(Math.abs(f.y - ay / len) < 1e-6);
  assert.ok(Math.abs(f.z - az / len) < 1e-6);
  assert.equal(cam.rotation.order, 'YXZ');
});

test('looking down raises the camera, looking up lowers it, both clamped', () => {
  const tp = createThirdPersonCamera();
  const cam = fakeCamera();
  runFrames(tp, { x: 0, z: 0, yaw: 0, pitch: -1.2 }, cam, openWorld, 600);
  const yDown = cam.position.y;
  assert.ok(yDown > 2.6, `looking down should raise the camera, y=${yDown}`);

  const tp2 = createThirdPersonCamera();
  const cam2 = fakeCamera();
  runFrames(tp2, { x: 0, z: 0, yaw: 0, pitch: 1.2 }, cam2, openWorld, 600);
  assert.ok(cam2.position.y < 2.6, `looking up should lower the camera, y=${cam2.position.y}`);

  const tp3 = createThirdPersonCamera();
  const cam3 = fakeCamera();
  runFrames(tp3, { x: 0, z: 0, yaw: 0, pitch: 50 }, cam3, openWorld, 600);
  assert.ok(cam3.position.y >= CHASE_DEFAULTS.minHeight - 1e-6);
  const tp4 = createThirdPersonCamera();
  const cam4 = fakeCamera();
  runFrames(tp4, { x: 0, z: 0, yaw: 0, pitch: -50 }, cam4, openWorld, 600);
  assert.ok(cam4.position.y <= CHASE_DEFAULTS.maxHeight + 1e-6);
});

test('follow is smoothed: one frame does not jump to the new target', () => {
  const state = createChaseState();
  computeChaseCamera({ x: 0, z: 0, yaw: 0, pitch: 0 }, state, DT, openWorld);
  computeChaseCamera({ x: 1, z: 0, yaw: 0, pitch: 0 }, state, DT, openWorld);
  assert.ok(state.px > 0 && state.px < 1, `pivot should lag, px=${state.px}`);
});

test('yaw follows the way round that is shortest', () => {
  const state = createChaseState();
  computeChaseCamera({ x: 0, z: 0, yaw: 3.1, pitch: 0 }, state, DT, openWorld);
  computeChaseCamera({ x: 0, z: 0, yaw: -3.1, pitch: 0 }, state, DT, openWorld);
  const moved = Math.abs(Math.atan2(Math.sin(state.yaw - 3.1), Math.cos(state.yaw - 3.1)));
  assert.ok(moved < 0.1, `yaw should not swing the long way, moved=${moved}`);
});

test('a wall behind the target shortens the boom', () => {
  // Solid for z >= 2: the boom (pointing +Z at yaw 0) hits it at 2 m.
  const wall = { isSolidAt: (x, z) => z >= 2 };
  const tp = createThirdPersonCamera();
  const cam = fakeCamera();
  const target = { x: 0, z: 0, yaw: 0, pitch: 0 };
  runFrames(tp, target, cam, wall, 600);
  const dist = Math.hypot(cam.position.x, cam.position.z);
  assert.ok(cam.position.z < 2, `camera must stay in front of the wall, z=${cam.position.z}`);
  assert.ok(Math.abs(dist - (2 - CHASE_DEFAULTS.wallMargin)) < 0.15, `dist=${dist}`);
});

test('the boom pulls in at once when a wall appears, and eases back out', () => {
  const tp = createThirdPersonCamera();
  const cam = fakeCamera();
  const target = { x: 0, z: 0, yaw: 0, pitch: 0 };
  runFrames(tp, target, cam, openWorld, 600);
  assert.ok(cam.position.z > 5);

  const wall = { isSolidAt: (x, z) => z >= 2 };
  tp.update(DT, target, cam, wall);
  assert.ok(cam.position.z < 2, 'pulled in on the first frame');

  runFrames(tp, target, cam, openWorld, 600);
  assert.ok(Math.abs(cam.position.z - CHASE_DEFAULTS.distance) < 0.01, 'eased back out');
});

test('reset forgets the history', () => {
  const tp = createThirdPersonCamera();
  const cam = fakeCamera();
  runFrames(tp, { x: 0, z: 0, yaw: 0, pitch: 0 }, cam, openWorld, 600);
  tp.reset();
  tp.update(DT, { x: 100, z: 50, yaw: 0, pitch: 0 }, cam, openWorld);
  assert.ok(Math.abs(cam.position.x - 100) < 1e-9, 'first frame after reset snaps to the target');
});

test('null world is allowed (no wall checks)', () => {
  const tp = createThirdPersonCamera();
  const cam = fakeCamera();
  runFrames(tp, { x: 0, z: 0, yaw: 0, pitch: 0 }, cam, null, 600);
  assert.ok(Math.abs(cam.position.z - CHASE_DEFAULTS.distance) < 0.01);
});
