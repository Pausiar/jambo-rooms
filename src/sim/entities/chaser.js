// CHASER entity (plan §5). Chases the nearest alive player and kills on contact.
// States: 'chase' (hunts) and 'leave' (after its lifetime or when nobody is alive;
// it does not attack while leaving). Times are accumulated from dt so the
// behaviour does not depend on the wall clock.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { findPath } from '../../world/pathfind.js';

export const KIND = 'chaser';

const RETARGET_MS = 1000;
const STRAIGHT_DIST = 25;
const LOS_Y = 1;
const WAYPOINT_R = 0.5;

export function create(id, params = {}) {
  return {
    id,
    kind: KIND,
    x: params.x ?? 0,
    y: 0,
    z: params.z ?? 0,
    ry: params.ry ?? 0,
    s: 'chase',
    age: 0,
    leaveT: 0,
    target: null,
    retargetT: 0,
    path: null,
    repathT: 0,
  };
}

function aimAt(ent, tx, tz) {
  return { dx: tx - ent.x, dz: tz - ent.z };
}

export function update(ent, dt, ctx) {
  const C = (ctx.cfg ?? CFG).CHASER;
  const ms = dt * 1000;

  if (ent.s === 'leave') {
    ent.leaveT += ms;
    return ent.leaveT < C.LEAVE_MS;
  }

  ent.age += ms;
  if (ent.age > C.LIFETIME_MS || ctx.alivePlayers().length === 0) {
    ent.s = 'leave';
    ent.leaveT = 0;
    return true;
  }

  // Re-pick the nearest alive target every second, or when the target is gone.
  ent.retargetT -= ms;
  let target = ent.target !== null ? ctx.players.get(ent.target) : null;
  if (!target || !target.alive || target.hidden || ent.retargetT <= 0) {
    const near = ctx.nearestAlive(ent.x, ent.z);
    const pid = near ? near.p.id : null;
    if (pid !== ent.target) {
      ent.path = null;
      ent.repathT = 0;
    }
    ent.target = pid;
    ent.retargetT = RETARGET_MS;
    target = near ? near.p : null;
  }
  if (!target) {
    ent.s = 'leave';
    ent.leaveT = 0;
    return true;
  }

  const d = dist2D(ent.x, ent.z, target.x, target.z);
  if (d < C.KILL_DIST) {
    ctx.kill(target.id, 'chaser');
    return true;
  }

  let dir;
  if (d < STRAIGHT_DIST && ctx.world.lineOfSight(ent.x, LOS_Y, ent.z, target.x, LOS_Y, target.z)) {
    ent.path = null;
    dir = aimAt(ent, target.x, target.z);
  } else {
    ent.repathT -= ms;
    if (!ent.path || ent.repathT <= 0) {
      ent.path = findPath(ctx.world, ent.x, ent.z, target.x, target.z, C.PATH_MAX_NODES);
      ent.repathT = C.REPATH_MS;
    }
    if (ent.path) {
      while (ent.path.length > 0 && dist2D(ent.x, ent.z, ent.path[0].x, ent.path[0].z) < WAYPOINT_R) {
        ent.path.shift();
      }
    }
    dir = ent.path && ent.path.length > 0
      ? aimAt(ent, ent.path[0].x, ent.path[0].z)
      : aimAt(ent, target.x, target.z); // no path: move straight, the slide handles walls
  }

  const len = Math.hypot(dir.dx, dir.dz);
  if (len > 1e-9) {
    const ux = dir.dx / len;
    const uz = dir.dz / len;
    const step = C.SPEED * dt;
    const p = ctx.world.moveCircle(ent.x, ent.z, ux * step, uz * step, C.RADIUS);
    ent.x = p.x;
    ent.z = p.z;
    // Yaw 0 looks toward -Z, so forward = (-sin(ry), -cos(ry)).
    ent.ry = Math.atan2(-ux, -uz);
  }
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: ent.kind, x: ent.x, y: ent.y, z: ent.z, ry: ent.ry, s: ent.s };
}

export function onInteract() {}
