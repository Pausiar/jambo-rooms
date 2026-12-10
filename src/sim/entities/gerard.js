// Gerard entity (PLAN4). The trumpet player: "te toca la trompeta". Never damages.
// The host creates him 6-12 m from params.targetPid's player (params.x, params.z).
// States:
//   'play'  keeps 4-7 m from its target, drifting around it slowly (FOLLOW_SPEED) and always facing
//           it. Plays sfx 'trompeta' (positional) at spawn and every TRUMPET_EVERY_MS.
//   'leave' after PLAY_MS (or when no alive target is left). Despawns after LEAVE_MS.
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';
import { steerToward } from './steer.js';

export const KIND = 'gerard';

const DEFAULTS = {
  PLAY_MS: 15000,
  LEAVE_MS: 600,
  TRUMPET_EVERY_MS: 3500,
  FOLLOW_SPEED: 2.5,
  RADIUS: 0.35,
  MIN_DIST: 4,
  MAX_DIST: 7,
  CIRCLE_RATE: 0.25, // rad/s of the slow circling around the target
  REPATH_MS: 500,
  PATH_MAX_NODES: 3000,
};

const cfgOf = (ctx) => ({ ...DEFAULTS, ...((ctx && ctx.cfg && ctx.cfg.GERARD) || {}) });

function randOf(ctx) {
  return ctx && typeof ctx.rng === 'function' ? ctx.rng() : 0.5;
}

export function create(id, params = {}, ctx = null) {
  const G = cfgOf(ctx);
  const x = params.x ?? 0;
  const z = params.z ?? 0;
  const ent = {
    id,
    kind: KIND,
    x,
    y: 0,
    z,
    ry: params.ry ?? 0,
    s: 'play',
    age: 0,
    leaveT: 0,
    trumpetT: G.TRUMPET_EVERY_MS,
    targetPid: params.targetPid ?? null,
    // Preferred distance to the target and the current angle around it.
    dist: G.MIN_DIST + randOf(ctx) * (G.MAX_DIST - G.MIN_DIST),
    angle: Math.atan2(z, x),
    _path: null,
    _repathT: 0,
  };
  if (ctx && typeof ctx.emit === 'function') {
    ctx.emit({ e: 'sfx', name: 'trompeta', x: r2(x), y: 1.5, z: r2(z) }, null);
  }
  return ent;
}

function resolveTarget(ent, ctx) {
  const cur = ent.targetPid !== null ? ctx.players.get(ent.targetPid) : null;
  if (cur && cur.alive && !cur.hidden) return cur;
  const near = typeof ctx.nearestAlive === 'function' ? ctx.nearestAlive(ent.x, ent.z) : null;
  const p = near ? (near.p ?? near) : null;
  if (!p || !p.id) return null;
  ent.targetPid = p.id;
  ent._path = null;
  return p;
}

export function update(ent, dt, ctx) {
  const G = cfgOf(ctx);
  const ms = dt * 1000;

  if (ent.s === 'leave') {
    ent.leaveT += ms;
    return ent.leaveT < G.LEAVE_MS;
  }

  ent.age += ms;
  const target = resolveTarget(ent, ctx);
  if (!target || ent.age > G.PLAY_MS) {
    ent.s = 'leave';
    ent.leaveT = 0;
    return true;
  }

  ent.trumpetT -= ms;
  if (ent.trumpetT <= 0) {
    ent.trumpetT = G.TRUMPET_EVERY_MS;
    ctx.emit({ e: 'sfx', name: 'trompeta', x: r2(ent.x), y: 1.5, z: r2(ent.z) }, null);
  }

  // Slow circling: the goal point rotates around the target at the preferred distance.
  ent.angle += G.CIRCLE_RATE * dt;
  const gx = target.x + Math.cos(ent.angle) * ent.dist;
  const gz = target.z + Math.sin(ent.angle) * ent.dist;
  steerToward(ent, gx, gz, dt, ctx, {
    speed: G.FOLLOW_SPEED,
    radius: G.RADIUS,
    repathMs: G.REPATH_MS,
    maxNodes: G.PATH_MAX_NODES,
  });

  // Always face the target (yaw 0 looks toward -Z).
  const dx = target.x - ent.x;
  const dz = target.z - ent.z;
  if (dist2D(ent.x, ent.z, target.x, target.z) > 1e-6) ent.ry = Math.atan2(-dx, -dz);
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s === 'leave' ? 'leave' : 'play' };
}

// Gerard is not interactive.
export function onInteract() {
  return false;
}
