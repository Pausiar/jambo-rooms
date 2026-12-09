// Dog (plan §5 DOG). Host-only entity. Pure JS: no DOM, no three.
// States: idle -> walk -> idle, and react (after an interact) -> idle.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';

export const KIND = 'dog';

const RADIUS = 0.3;          // circle radius used for wall collision
const ARRIVE_M = 0.3;        // a walk ends when this close to the target
const WALK_TIMEOUT_MS = 6000;
const POOP_DIST = 0.5;       // poop is dropped this far behind the dog

function cfgOf(ctx) {
  return (ctx && ctx.cfg) || CFG;
}

function randIdleMs(ctx) {
  const D = cfgOf(ctx).DOG;
  return D.IDLE_MIN_MS + ctx.rng() * (D.IDLE_MAX_MS - D.IDLE_MIN_MS);
}

// Plan convention: forward = (-sin(ry), -cos(ry)), so ry = atan2(-dx, -dz).
function faceDir(ent, dx, dz) {
  if (dx === 0 && dz === 0) return;
  ent.ry = Math.atan2(-dx, -dz);
}

function toIdle(ent, ctx) {
  ent.s = 'idle';
  ent.t = randIdleMs(ctx);
}

// Picks a wander target. Returns false when none is found.
function startWalk(ent, ctx) {
  const D = cfgOf(ctx).DOG;
  const p = ctx.world.findSpawnPoint(ctx.rng, ent.x, ent.z, 1, D.WANDER_RADIUS);
  if (!p) return false;
  ent.tx = p.x;
  ent.tz = p.z;
  ent.walkMs = 0;
  ent.s = 'walk';
  faceDir(ent, p.x - ent.x, p.z - ent.z);
  return true;
}

export function create(id, params = {}, ctx = null) {
  const ent = {
    id,
    kind: KIND,
    x: params.x ?? 0,
    y: 0,
    z: params.z ?? 0,
    ry: params.ry ?? 0,
    s: 'idle',
    t: 0,      // ms left in idle or react
    tx: 0,
    tz: 0,
    walkMs: 0, // ms spent walking to (tx,tz)
  };
  ent.t = ctx ? randIdleMs(ctx) : cfgOf(ctx).DOG.IDLE_MIN_MS;
  return ent;
}

export function update(ent, dt, ctx) {
  const D = cfgOf(ctx).DOG;

  // Despawn when every alive player is farther than DESPAWN_DIST.
  const near = ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= D.DESPAWN_DIST);
  if (!near) return false;

  const ms = dt * 1000;
  switch (ent.s) {
    case 'idle':
      ent.t -= ms;
      if (ent.t <= 0 && !startWalk(ent, ctx)) ent.t = randIdleMs(ctx);
      break;

    case 'walk': {
      ent.walkMs += ms;
      const dx = ent.tx - ent.x;
      const dz = ent.tz - ent.z;
      const d = Math.hypot(dx, dz);
      if (d <= ARRIVE_M || ent.walkMs >= WALK_TIMEOUT_MS) {
        toIdle(ent, ctx);
        break;
      }
      const step = Math.min(D.SPEED * dt, d);
      const p = ctx.world.moveCircle(ent.x, ent.z, (dx / d) * step, (dz / d) * step, RADIUS);
      const mvx = p.x - ent.x;
      const mvz = p.z - ent.z;
      ent.x = p.x;
      ent.z = p.z;
      if (Math.hypot(mvx, mvz) > 1e-6) faceDir(ent, mvx, mvz);
      break;
    }

    case 'react':
      ent.t -= ms;
      if (ent.t <= 0) toIdle(ent, ctx);
      break;

    default:
      toIdle(ent, ctx);
  }
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: ent.kind, x: ent.x, y: ent.y, z: ent.z, ry: ent.ry, s: ent.s };
}

// Barks (broadcast sfx), drops a poop behind the dog, and reacts for REACT_MS.
export function onInteract(ent, pid, ctx) {
  const cfg = cfgOf(ctx);
  ctx.emit({ e: 'sfx', name: 'bark_fart', x: ent.x, y: 0.5, z: ent.z }, null);
  // Behind = opposite the facing direction (forward = (-sin ry, -cos ry)).
  ctx.addPoop(ent.x + Math.sin(ent.ry) * POOP_DIST, ent.z + Math.cos(ent.ry) * POOP_DIST);
  ent.s = 'react';
  ent.t = cfg.DOG.REACT_MS;
}
