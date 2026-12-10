// Nutella foot entity (PLAN2 B.4). Chases its target player and splats on contact.
// It is never lethal. States: 'walk' (chasing) and 'leave' (after a hit, after its
// lifetime, or when the target is gone). Times are accumulated from dt.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';
import { steerToward } from './steer.js';

export const KIND = 'foot';

function cfgOf(ctx) {
  return (ctx && ctx.cfg) || CFG;
}

export function create(id, params = {}, ctx = null) {
  return {
    id,
    kind: KIND,
    x: params.x ?? 0,
    y: 0,
    z: params.z ?? 0,
    ry: params.ry ?? 0,
    s: 'walk',
    age: 0,
    leaveT: 0,
    hit: false,
    targetPid: params.targetPid ?? null,
    _path: null,
    _repathT: 0,
  };
}

export function update(ent, dt, ctx) {
  const F = cfgOf(ctx).FOOT;
  const ms = dt * 1000;

  if (ent.s === 'leave') {
    ent.leaveT += ms;
    return ent.leaveT < F.LEAVE_MS;
  }

  ent.age += ms;
  const target = ent.targetPid !== null ? ctx.players.get(ent.targetPid) : null;
  if (!target || !target.alive || target.hidden || ent.age > F.LIFETIME_MS) {
    ent.s = 'leave';
    ent.leaveT = 0;
    return true;
  }

  steerToward(ent, target.x, target.z, dt, ctx, {
    speed: F.SPEED,
    radius: F.RADIUS,
    repathMs: F.REPATH_MS,
    maxNodes: F.PATH_MAX_NODES,
  });

  if (dist2D(ent.x, ent.z, target.x, target.z) < F.TOUCH_DIST) {
    ctx.emit({ e: 'nutellaHit', pid: target.id }, target.id);
    ctx.emit({ e: 'sfx', name: 'nutella', x: r2(ent.x), y: 1, z: r2(ent.z) }, null);
    ent.hit = true;
    ent.s = 'leave';
    ent.leaveT = 0;
  }
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

// The foot is not interactive.
export function onInteract() {
  return false;
}
