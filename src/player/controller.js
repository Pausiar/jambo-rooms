// First-person movement with circle-vs-grid collision (via world.moveCircle).
// Pure JS: no three import. applyToCamera only uses position/rotation fields.
import { CFG } from '../config.js';
import { clamp, forwardFromYawPitch } from '../util/math.js';

const ACCEL_K = 12;      // velocity lerp rate toward target speed (1/s)
const IMPULSE_K = 4;     // impulse decay rate (1/s)
const BOB_FREQ = 9;      // head-bob rad/m walked
const BOB_AMP = 0.045;   // head-bob amplitude (m)
const MAX_DT = 0.1;

export function createController(world, cfg = CFG) {
  const state = { x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0 };

  // Walking velocity and external impulse are tracked separately so the
  // impulse decays without affecting the walk acceleration.
  let wx = 0, wz = 0;
  let ix = 0, iz = 0;
  let running = false;
  let moving = 0;      // 0..1 how much the player is moving
  let bobPhase = 0;
  let speedMult = 1;   // external speed multiplier (e.g. fanta buff), applies to walk and run

  // Clamp to [0.1, 3]. Non-finite or non-number input resets to 1.
  function setSpeedMult(m) {
    speedMult = typeof m === 'number' && Number.isFinite(m) ? clamp(m, 0.1, 3) : 1;
  }

  function getSpeedMult() {
    return speedMult;
  }

  function axis(input, plus, minus) {
    return (input.isDown(plus) ? 1 : 0) - (input.isDown(minus) ? 1 : 0);
  }

  function update(dt, input) {
    dt = clamp(dt, 0, MAX_DT);
    if (!input) return;

    // Look: mouse deltas. Mouse right turns right (yaw decreases), mouse down looks down.
    const md = input.consumeMouseDelta ? input.consumeMouseDelta() : { dx: 0, dy: 0 };
    state.yaw -= md.dx * cfg.MOUSE_SENS;
    state.pitch = clamp(state.pitch - md.dy * cfg.MOUSE_SENS, -cfg.PITCH_LIMIT, cfg.PITCH_LIMIT);

    // Wish direction in the xz plane. Forward = (-sin yaw, -cos yaw); right = (cos yaw, -sin yaw).
    const f = axis(input, 'KeyW', 'KeyS');
    const r = axis(input, 'KeyD', 'KeyA');
    const fwdX = -Math.sin(state.yaw), fwdZ = -Math.cos(state.yaw);
    const rightX = Math.cos(state.yaw), rightZ = -Math.sin(state.yaw);
    let dirX = fwdX * f + rightX * r;
    let dirZ = fwdZ * f + rightZ * r;
    const len = Math.hypot(dirX, dirZ);
    const wantMove = len > 0;
    if (wantMove) {
      dirX /= len;
      dirZ /= len;
    }

    running = wantMove && (input.isDown('ShiftLeft') || input.isDown('ShiftRight'));
    const targetSpeed = wantMove ? (running ? cfg.RUN_SPEED : cfg.WALK_SPEED) * speedMult : 0;
    const targetX = dirX * targetSpeed;
    const targetZ = dirZ * targetSpeed;

    const a = 1 - Math.exp(-ACCEL_K * dt);
    wx += (targetX - wx) * a;
    wz += (targetZ - wz) * a;

    const d = Math.exp(-IMPULSE_K * dt);
    ix *= d;
    iz *= d;

    state.vx = wx + ix;
    state.vz = wz + iz;

    const speed = Math.hypot(wx, wz);
    moving = clamp(speed / cfg.WALK_SPEED, 0, 1);
    bobPhase += speed * dt * BOB_FREQ;

    const next = world.moveCircle(state.x, state.z, state.vx * dt, state.vz * dt, cfg.PLAYER_RADIUS);
    state.x = next.x;
    state.z = next.z;
  }

  function teleport(x, z, yaw = 0) {
    const p = world.collideCircle(x, z, cfg.PLAYER_RADIUS);
    state.x = p.x;
    state.z = p.z;
    state.yaw = yaw;
    state.vx = 0;
    state.vz = 0;
    wx = wz = ix = iz = 0;
    running = false;
    moving = 0;
  }

  function applyImpulse(vx, vz) {
    ix += vx;
    iz += vz;
  }

  function getEye() {
    const bob = Math.sin(bobPhase) * BOB_AMP * moving;
    return { x: state.x, y: cfg.EYE_H + bob, z: state.z };
  }

  function getForward() {
    return forwardFromYawPitch(state.yaw, state.pitch);
  }

  function applyToCamera(cam) {
    const eye = getEye();
    cam.position.set(eye.x, eye.y, eye.z);
    if (cam.rotation) {
      cam.rotation.order = 'YXZ';
      cam.rotation.set(state.pitch, state.yaw, 0);
    }
  }

  return {
    state,
    update,
    teleport,
    applyImpulse,
    getEye,
    getForward,
    applyToCamera,
    setSpeedMult,
    getSpeedMult,
    isRunning: () => running,
  };
}
