// Bond (007) entity (PLAN2 B.4). Follows its owner, teleports back when too far, and
// shoots the nearest chaser in line of sight; a chaser held in its sights for KILL_MS dies.
// States: 'follow', 'shoot' (stands still while it has a target) and 'leave'.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';
import { steerToward } from './steer.js';

export const KIND = 'bond';

const SPAWN_MIN = 1.5;
const SPAWN_MAX = 4;
const GOAL_EPS = 0.4;   // follow steers only while further than this from its goal
const SHOT_Y = 1.4;     // height of the shot events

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
    owner: params.ownerPid ?? null,
    s: 'follow',
    age: 0,
    leaveT: 0,
    aim: null,    // { id, t, shotT } while a chaser is targeted
    _path: null,
    _repathT: 0,
  };
}

// Plan convention: forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw).
function followGoal(owner, C) {
  const s = Math.sin(owner.yaw);
  const c = Math.cos(owner.yaw);
  return {
    x: owner.x + s * C.FOLLOW_DIST + c * C.SIDE,
    z: owner.z + c * C.FOLLOW_DIST - s * C.SIDE,
  };
}

// Nearest chaser that is not leaving, within RANGE, with line of sight at LOS_Y.
function pickChaser(ent, ctx, C) {
  let best = null;
  let bestD = Infinity;
  for (const c of ctx.entsOfKind('chaser')) {
    if (c.s === 'leave') continue;
    const d = dist2D(ent.x, ent.z, c.x, c.z);
    if (d > C.RANGE || d >= bestD) continue;
    if (!ctx.world.lineOfSight(ent.x, C.LOS_Y, ent.z, c.x, C.LOS_Y, c.z)) continue;
    best = c;
    bestD = d;
  }
  return best;
}

function faceToward(ent, dx, dz) {
  if (dx === 0 && dz === 0) return;
  ent.ry = Math.atan2(-dx, -dz);
}

export function update(ent, dt, ctx) {
  const C = cfgOf(ctx).BOND;
  const ms = dt * 1000;

  // 1. Leaving: stays for LEAVE_MS and then is removed.
  if (ent.s === 'leave') {
    ent.leaveT += ms;
    return ent.leaveT < C.LEAVE_MS;
  }

  // 2. Owner gone or lifetime over: start leaving.
  ent.age += ms;
  const owner = ctx.players.get(ent.owner);
  if (!owner || !owner.alive || ent.age > C.LIFETIME_MS) {
    dismiss(ent);
    return true;
  }

  // 3. Teleport back next to the owner when too far away.
  if (dist2D(ent.x, ent.z, owner.x, owner.z) > C.TELEPORT_DIST) {
    const spot = ctx.world.findSpawnPoint(ctx.rng, owner.x, owner.z, SPAWN_MIN, SPAWN_MAX);
    ent.x = spot ? spot.x : owner.x;
    ent.z = spot ? spot.z : owner.z;
    ent._path = null;
    ent._repathT = 0;
  }

  // 4. Combat.
  const c = pickChaser(ent, ctx, C);
  if (c) {
    if (!ent.aim || ent.aim.id !== c.id) ent.aim = { id: c.id, t: 0, shotT: 0 };
    ent.s = 'shoot';
    faceToward(ent, c.x - ent.x, c.z - ent.z);

    ent.aim.t += ms;
    ent.aim.shotT -= ms;
    if (ent.aim.shotT <= 0) {
      ctx.emit({
        e: 'shot', id: ent.id,
        x: r2(ent.x), y: SHOT_Y, z: r2(ent.z),
        tx: r2(c.x), ty: SHOT_Y, tz: r2(c.z),
      }, null);
      ent.aim.shotT = C.SHOT_INTERVAL_MS;
    }

    if (ent.aim.t >= C.KILL_MS) {
      ctx.killEntity(c.id, { cause: 'bond', by: ent.owner });
      ent.aim = null;
    }
    return true;
  }

  // 5. No target: follow the owner.
  ent.aim = null;
  ent.s = 'follow';
  const goal = followGoal(owner, C);
  if (dist2D(ent.x, ent.z, goal.x, goal.z) > GOAL_EPS) {
    steerToward(ent, goal.x, goal.z, dt, ctx, {
      speed: C.SPEED,
      radius: C.RADIUS,
      repathMs: C.REPATH_MS,
      maxNodes: C.PATH_MAX_NODES,
    });
  } else {
    ent.ry = owner.yaw;
  }
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s, o: ent.owner };
}

// The bond is not interactive.
export function onInteract() {
  return false;
}

// Starts leaving (no-op if already leaving). The module is removed LEAVE_MS later.
export function dismiss(ent) {
  if (ent.s === 'leave') return;
  ent.s = 'leave';
  ent.leaveT = 0;
  ent.aim = null;
}
