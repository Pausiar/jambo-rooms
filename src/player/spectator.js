// Spectator camera: follows another alive player in first person, or flies
// freely (noclip) when toggled or when nobody is alive.
import { CFG } from '../config.js';
import { clamp, forwardFromYawPitch } from '../util/math.js';

const FREE_SPEED = 8;

// Players may come as an array (getView) or a Map/object; normalise to an array.
function toList(players) {
  if (!players) return [];
  if (Array.isArray(players)) return players;
  if (typeof players.values === 'function') return [...players.values()];
  return Object.values(players);
}

export function createSpectator(world, cfg = CFG) {
  const api = {
    mode: 'follow',   // 'follow' | 'free'
    targetId: null,
  };

  // Free-cam pose. While following, this is kept in sync with the followed
  // eye, so toggling to free cam starts exactly where the camera was.
  let fx = 0, fy = cfg.EYE_H, fz = 0, fyaw = 0, fpitch = 0;
  // True when the free cam was forced because nobody is alive.
  let forced = false;

  const aliveOf = (list) => list.filter((p) => p && p.alive);

  function pickTarget(alive) {
    const cur = alive.find((p) => p.id === api.targetId);
    if (cur) return cur;
    const first = alive[0] ?? null;
    api.targetId = first ? first.id : null;
    return first;
  }

  function setPose(camera, x, y, z, yaw, pitch) {
    camera.position.set(x, y, z);
    if (camera.rotation) {
      camera.rotation.order = 'YXZ';
      camera.rotation.set(pitch, yaw, 0);
    }
  }

  function update(dt, input, players, camera) {
    dt = clamp(dt, 0, 0.1);
    const alive = aliveOf(toList(players));

    if (alive.length === 0) {
      // Nobody alive: free cam, from the current pose.
      if (api.mode !== 'free') forced = true;
      api.mode = 'free';
      api.targetId = null;
    } else if (forced) {
      // Someone is alive again: return to following.
      forced = false;
      api.mode = 'follow';
    }

    if (api.mode === 'follow') {
      // Consume look input so it does not pile up while following.
      if (input && input.consumeMouseDelta) input.consumeMouseDelta();
      const target = pickTarget(alive);
      if (!target) return;
      fx = target.x;
      fy = cfg.EYE_H;
      fz = target.z;
      fyaw = target.yaw ?? 0;
      fpitch = target.pitch ?? 0;
      setPose(camera, fx, fy, fz, fyaw, fpitch);
      return;
    }

    // Free cam: mouse look, WASD fly along the view, Space up, C down. No collision.
    const md = input && input.consumeMouseDelta ? input.consumeMouseDelta() : { dx: 0, dy: 0 };
    fyaw -= md.dx * cfg.MOUSE_SENS;
    fpitch = clamp(fpitch - md.dy * cfg.MOUSE_SENS, -cfg.PITCH_LIMIT, cfg.PITCH_LIMIT);

    if (input) {
      const f = (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0);
      const r = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0);
      const u = (input.isDown('Space') ? 1 : 0) - (input.isDown('KeyC') ? 1 : 0);
      const fwd = forwardFromYawPitch(fyaw, fpitch);
      // Right vector on the horizontal plane (same convention as the controller).
      const rx = Math.cos(fyaw), rz = -Math.sin(fyaw);
      const mx = fwd.x * f + rx * r;
      const my = fwd.y * f + u;
      const mz = fwd.z * f + rz * r;
      const len = Math.hypot(mx, my, mz);
      if (len > 0) {
        const s = (FREE_SPEED * dt) / len;
        fx += mx * s;
        fy += my * s;
        fz += mz * s;
      }
    }

    setPose(camera, fx, fy, fz, fyaw, fpitch);
  }

  function cycle(players) {
    const alive = aliveOf(toList(players));
    if (alive.length === 0) return;
    forced = false;
    api.mode = 'follow';
    const idx = alive.findIndex((p) => p.id === api.targetId);
    api.targetId = alive[(idx + 1) % alive.length].id;
  }

  function toggleFree() {
    forced = false;
    api.mode = api.mode === 'follow' ? 'free' : 'follow';
  }

  // New round / respawn: back to following, free-cam pose at (x, z) facing yaw 0.
  function reset(x, z) {
    api.mode = 'follow';
    api.targetId = null;
    forced = false;
    fx = x;
    fy = cfg.EYE_H;
    fz = z;
    fyaw = 0;
    fpitch = 0;
  }

  return {
    get mode() { return api.mode; },
    get targetId() { return api.targetId; },
    update,
    cycle,
    toggleFree,
    reset,
  };
}
