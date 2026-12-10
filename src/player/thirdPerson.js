// GTA 3 style third-person chase camera. Pure math: no three.js, no DOM.
// Conventions match the first-person controller: yaw 0 looks along -Z,
// forward = (-sin yaw, -cos yaw), pitch > 0 looks up, camera rotation order YXZ.
// 1 unit = 1 m. The ground is y = 0.

export const CHASE_DEFAULTS = Object.freeze({
  distance: 5.2, // horizontal boom length (m)
  height: 2.6, // camera height above ground at pitch 0 (m)
  aimHeight: 1.4, // the camera looks at a point this high above the target (m)
  pitchHeightGain: 0.5, // height change per radian of pitch; looking down raises the camera
  minHeight: 1.6,
  maxHeight: 3.6,
  minDistance: 0.5, // closest the boom gets when a wall is behind the target (m)
  wallMargin: 0.3, // stop this far short of a solid along the boom (m)
  wallStep: 0.1, // sampling step when probing the boom for solids (m)
  smoothing: 10, // exponential follow rate (1/s); higher is tighter
  groundY: 0,
});

const MAX_DT = 0.25;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// Fraction of the gap closed this step for an exponential follow at `rate` 1/s.
function blendFactor(dt, rate) {
  if (!(dt > 0)) return 0;
  return 1 - Math.exp(-rate * Math.min(dt, MAX_DT));
}

// Fresh smoothing state. The first computeChaseCamera call snaps to the target.
export function createChaseState() {
  return { init: false, px: 0, pz: 0, yaw: 0, boom: 0, h: 0 };
}

// Computes the camera pose for a target { x, z, yaw, pitch } and advances `state`
// (mutated) by dt seconds. `world` only needs isSolidAt(x, z); it may be null.
// Returns { position: {x,y,z}, rotation: {x: pitch, y: yaw, z: 0} }.
export function computeChaseCamera(target, state, dt, world, opts = {}) {
  const c = { ...CHASE_DEFAULTS, ...opts };
  const a = blendFactor(dt, c.smoothing);
  const pitch = Number.isFinite(target.pitch) ? target.pitch : 0;
  const hWant = clamp(c.height - pitch * c.pitchHeightGain, c.minHeight, c.maxHeight);

  // Smoothed pivot (the target's feet), smoothed yaw (shortest way round), smoothed height.
  if (!state.init) {
    state.init = true;
    state.px = target.x;
    state.pz = target.z;
    state.yaw = target.yaw;
    state.h = hWant;
    state.boom = c.distance;
  } else {
    state.px += (target.x - state.px) * a;
    state.pz += (target.z - state.pz) * a;
    state.yaw += wrapAngle(target.yaw - state.yaw) * a;
    state.h += (hWant - state.h) * a;
  }

  // Unit vector from the pivot back toward the camera (the opposite of forward).
  const bx = Math.sin(state.yaw);
  const bz = Math.cos(state.yaw);

  // Boom length: cut short at the first solid along the boom, minus a margin.
  let want = c.distance;
  if (world && typeof world.isSolidAt === 'function') {
    for (let s = c.wallStep; s <= c.distance + 1e-9; s += c.wallStep) {
      if (world.isSolidAt(state.px + bx * s, state.pz + bz * s)) {
        want = Math.max(c.minDistance, s - c.wallMargin);
        break;
      }
    }
  }
  // Pull in at once when a wall blocks the boom; ease back out when it clears.
  if (want < state.boom) state.boom = want;
  else state.boom += (want - state.boom) * a;

  const cx = state.px + bx * state.boom;
  const cz = state.pz + bz * state.boom;
  const cy = c.groundY + state.h;

  // Look at the aim point: yaw from the horizontal offset, pitch from the vertical one.
  const ax = state.px;
  const ay = c.groundY + c.aimHeight;
  const az = state.pz;
  const dx = ax - cx;
  const dy = ay - cy;
  const dz = az - cz;
  const hl = Math.hypot(dx, dz);
  const outYaw = Math.atan2(-dx, -dz);
  const outPitch = Math.atan2(dy, hl);

  return {
    position: { x: cx, y: cy, z: cz },
    rotation: { x: outPitch, y: outYaw, z: 0 },
  };
}

function applyPose(camera, pose) {
  const p = camera.position;
  if (typeof p.set === 'function') p.set(pose.position.x, pose.position.y, pose.position.z);
  else Object.assign(p, pose.position);
  const r = camera.rotation;
  if (r) {
    r.order = 'YXZ';
    if (typeof r.set === 'function') r.set(pose.rotation.x, pose.rotation.y, pose.rotation.z);
    else Object.assign(r, pose.rotation);
  }
}

// Chase camera controller. update(dt, target, camera, world) writes camera.position
// and camera.rotation; reset() forgets the smoothing history (use after teleports).
export function createThirdPersonCamera(opts = {}) {
  let state = createChaseState();
  return {
    update(dt, target, camera, world) {
      const pose = computeChaseCamera(target, state, dt, world, opts);
      if (camera) applyPose(camera, pose);
      return pose;
    },
    reset() {
      state = createChaseState();
    },
  };
}
