// Moto entity (PLAN4, "mocete moto"). Only used in the La Llosa dimension.
// States:
//   'rev'    revs in place for REV_MS (sfx 'moto_rev' at each entry).
//   'charge' drives straight at its target (steerToward, radius 0.5). After 4-7 s of charging it stalls.
//   'stall'  stopped for STALL_MS (sfx 'moto_stall').
//   'orbit'  no other player to hit: circles the last hit player at 25-30 m for ORBIT_MS, then revs again.
// Touching the target (dist < TOUCH_DIST) deals DAMAGE once (ctx.damage, cause 'moto', sfx 'moto_hit'),
// then the moto picks ANOTHER alive player (never the one it just hit).
// Despawns when no alive player is within 150 m for 10 s, or after 120 s of age.
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';
import { steerToward } from './steer.js';

export const KIND = 'moto';

const DEFAULTS = {
  REV_MS: 1200,
  SPEED: 11,
  RADIUS: 0.5,
  CHARGE_MIN_MS: 4000,
  CHARGE_MAX_MS: 7000,
  STALL_MS: 2500,
  TOUCH_DIST: 1.2,
  DAMAGE: 50,
  ORBIT_MS: 20000,
  ORBIT_MIN_R: 25,
  ORBIT_MAX_R: 30,
  NEAR_DIST: 150,
  NEAR_LOSS_MS: 10000,
  LIFETIME_MS: 120000,
  REPATH_MS: 500,
  PATH_MAX_NODES: 3000,
};

const cfgOf = (ctx) => ({ ...DEFAULTS, ...((ctx && ctx.cfg && ctx.cfg.MOTO) || {}) });

const rnd = (ctx) => (ctx && typeof ctx.rng === 'function' ? ctx.rng() : 0.5);

export function create(id, params = {}, ctx = null) {
  const x = params.x ?? 0;
  const z = params.z ?? 0;
  const ent = {
    id,
    kind: KIND,
    x,
    y: 0,
    z,
    ry: params.ry ?? 0,
    s: 'rev',
    revT: 0,
    chargeT: 0,
    chargeLimit: 0,
    stallT: 0,
    orbitT: 0,
    orbitR: 0,
    orbitA: 0,
    orbitCx: x,
    orbitCz: z,
    age: 0,
    noneNearT: 0,
    targetPid: params.targetPid ?? null,
    lastHitPid: null,
    _path: null,
    _repathT: 0,
  };
  enterRev(ent, ctx);
  return ent;
}

function enterRev(ent, ctx) {
  const M = cfgOf(ctx);
  ent.s = 'rev';
  ent.revT = M.REV_MS;
  ent._path = null;
  if (ctx && typeof ctx.emit === 'function') {
    ctx.emit({ e: 'sfx', name: 'moto_rev', x: r2(ent.x), y: 0.6, z: r2(ent.z) }, null);
  }
}

function enterCharge(ent, ctx) {
  const M = cfgOf(ctx);
  ent.s = 'charge';
  ent.chargeT = 0;
  ent.chargeLimit = M.CHARGE_MIN_MS + rnd(ctx) * (M.CHARGE_MAX_MS - M.CHARGE_MIN_MS);
  ent._path = null;
}

function enterStall(ent, ctx) {
  const M = cfgOf(ctx);
  ent.s = 'stall';
  ent.stallT = M.STALL_MS;
  if (ctx && typeof ctx.emit === 'function') {
    ctx.emit({ e: 'sfx', name: 'moto_stall', x: r2(ent.x), y: 0.6, z: r2(ent.z) }, null);
  }
}

function isAlive(p, ctx) {
  if (!p || !p.alive) return false;
  return typeof ctx.alivePlayers === 'function' ? ctx.alivePlayers().includes(p) : true;
}

// Nearest alive player other than `exceptPid`, or null.
function nearestOther(ent, ctx, exceptPid) {
  const list = typeof ctx.alivePlayers === 'function' ? ctx.alivePlayers() : [...ctx.players.values()].filter((p) => p.alive);
  let best = null;
  let bestD = Infinity;
  for (const p of list) {
    if (!p.alive || p.hidden || p.id === exceptPid) continue;
    const d = dist2D(ent.x, ent.z, p.x, p.z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

// Current target while alive; otherwise the nearest alive player (any).
function resolveTarget(ent, ctx) {
  const cur = ent.targetPid !== null ? ctx.players.get(ent.targetPid) : null;
  if (cur && cur.alive && !cur.hidden && isAlive(cur, ctx)) return cur;
  const near = nearestOther(ent, ctx, null);
  ent.targetPid = near ? near.id : null;
  return near;
}

export function update(ent, dt, ctx) {
  const M = cfgOf(ctx);
  const ms = dt * 1000;
  ent.age += ms;
  if (ent.age > M.LIFETIME_MS) return false;

  // Despawn when nobody alive is near for NEAR_LOSS_MS.
  const alive = typeof ctx.alivePlayers === 'function' ? ctx.alivePlayers() : [];
  const someNear = alive.some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= M.NEAR_DIST);
  if (someNear) ent.noneNearT = 0;
  else ent.noneNearT += ms;
  if (ent.noneNearT >= M.NEAR_LOSS_MS) return false;

  if (ent.s === 'rev') {
    ent.revT -= ms;
    if (ent.revT > 0) return true;
    const target = resolveTarget(ent, ctx);
    if (target) enterCharge(ent, ctx);
    return true;
  }

  if (ent.s === 'stall') {
    ent.stallT -= ms;
    if (ent.stallT <= 0) enterRev(ent, ctx);
    return true;
  }

  if (ent.s === 'orbit') {
    ent.orbitT -= ms;
    if (ent.orbitT <= 0) {
      enterRev(ent, ctx);
      return true;
    }
    // The orbit centre follows the last hit player while they are alive.
    const hit = ent.lastHitPid !== null ? ctx.players.get(ent.lastHitPid) : null;
    if (hit && hit.alive) {
      ent.orbitCx = hit.x;
      ent.orbitCz = hit.z;
    }
    ent.orbitA += (M.SPEED * dt) / ent.orbitR;
    const gx = ent.orbitCx + Math.cos(ent.orbitA) * ent.orbitR;
    const gz = ent.orbitCz + Math.sin(ent.orbitA) * ent.orbitR;
    steerToward(ent, gx, gz, dt, ctx, {
      speed: M.SPEED,
      radius: M.RADIUS,
      repathMs: M.REPATH_MS,
      maxNodes: M.PATH_MAX_NODES,
    });
    return true;
  }

  // 'charge'
  const target = resolveTarget(ent, ctx);
  if (!target) {
    // Nobody to chase right now: wait (the no-one-near timer can still end it).
    return true;
  }

  ent.chargeT += ms;
  if (ent.chargeT >= ent.chargeLimit) {
    enterStall(ent, ctx);
    return true;
  }

  steerToward(ent, target.x, target.z, dt, ctx, {
    speed: M.SPEED,
    radius: M.RADIUS,
    repathMs: M.REPATH_MS,
    maxNodes: M.PATH_MAX_NODES,
  });

  if (dist2D(ent.x, ent.z, target.x, target.z) < M.TOUCH_DIST) {
    ctx.damage(target.id, M.DAMAGE, 'moto');
    ctx.emit({ e: 'sfx', name: 'moto_hit', x: r2(ent.x), y: 0.6, z: r2(ent.z) }, null);
    ent.lastHitPid = target.id;
    const next = nearestOther(ent, ctx, target.id);
    if (next) {
      ent.targetPid = next.id;
      enterRev(ent, ctx);
    } else {
      ent.s = 'orbit';
      ent.orbitT = M.ORBIT_MS;
      ent.orbitR = M.ORBIT_MIN_R + rnd(ctx) * (M.ORBIT_MAX_R - M.ORBIT_MIN_R);
      ent.orbitCx = target.x;
      ent.orbitCz = target.z;
      ent.orbitA = Math.atan2(ent.z - target.z, ent.x - target.x);
      ent._path = null;
      ent.targetPid = null;
    }
  }
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

// The moto is not interactive.
export function onInteract() {
  return false;
}
