// Jaume entity (PLAN4). The teacher who catches a player after a 4 s head start.
// Created at a classroom teacher desk. States:
//   'wait'  stands still WAIT_MS (the "4 segundos de ventaja"); sfx 'jaume' is emitted at spawn.
//   'chase' walks (steerToward) at SPEED toward its target player. If the target dies or leaves the
//           dimension it picks the nearest alive player. Gives up after GIVE_UP_MS of chasing.
//   'leave' after touching the target (the host wraps that player in an RJ45 cable through
//           ctx.sendToLlosa) or after giving up. Despawns after LEAVE_MS.
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';
import { steerToward } from './steer.js';

export const KIND = 'jaume';

// Tunables. The orchestrator may override them through ctx.cfg.JAUME.
const DEFAULTS = {
  WAIT_MS: 4000,
  SPEED: 6.2,
  RADIUS: 0.35,
  TOUCH_DIST: 0.9,
  GIVE_UP_MS: 60000,
  LEAVE_MS: 1000,
  REPATH_MS: 500,
  PATH_MAX_NODES: 3000,
};

const cfgOf = (ctx) => ({ ...DEFAULTS, ...((ctx && ctx.cfg && ctx.cfg.JAUME) || {}) });

export function create(id, params = {}, ctx = null) {
  const x = params.x ?? 0;
  const z = params.z ?? 0;
  const J = cfgOf(ctx);
  const ent = {
    id,
    kind: KIND,
    x,
    y: 0,
    z,
    ry: params.ry ?? 0,
    s: 'wait',
    waitT: J.WAIT_MS,
    chaseT: 0,
    leaveT: 0,
    hit: false,
    targetPid: params.targetPid ?? null,
    _path: null,
    _repathT: 0,
  };
  if (ctx && typeof ctx.emit === 'function') {
    ctx.emit({ e: 'sfx', name: 'jaume', x: r2(x), y: 1, z: r2(z) }, null);
  }
  return ent;
}

// True when `p` can still be chased: alive, not hidden and still in this entity's dimension.
function isChasable(p, ctx) {
  if (!p || !p.alive || p.hidden) return false;
  return typeof ctx.alivePlayers === 'function' ? ctx.alivePlayers().includes(p) : true;
}

// Keeps the current target while it is valid, otherwise picks the nearest alive player.
function resolveTarget(ent, ctx) {
  const cur = ent.targetPid !== null ? ctx.players.get(ent.targetPid) : null;
  if (isChasable(cur, ctx)) return cur;
  const near = typeof ctx.nearestAlive === 'function' ? ctx.nearestAlive(ent.x, ent.z) : null;
  const p = near ? (near.p ?? near) : null;
  if (!p || !p.id) {
    ent.targetPid = null;
    return null;
  }
  ent.targetPid = p.id;
  ent._path = null;
  return p;
}

export function update(ent, dt, ctx) {
  const J = cfgOf(ctx);
  const ms = dt * 1000;

  if (ent.s === 'leave') {
    ent.leaveT += ms;
    return ent.leaveT < J.LEAVE_MS;
  }

  if (ent.s === 'wait') {
    ent.waitT -= ms;
    if (ent.waitT > 0) return true;
    ent.s = 'chase';
  }

  // Chase.
  ent.chaseT += ms;
  if (ent.chaseT > J.GIVE_UP_MS) {
    ent.s = 'leave';
    ent.leaveT = 0;
    return true;
  }

  const target = resolveTarget(ent, ctx);
  if (!target) return true; // nobody to chase: stand until the give-up timer ends it

  steerToward(ent, target.x, target.z, dt, ctx, {
    speed: J.SPEED,
    radius: J.RADIUS,
    repathMs: J.REPATH_MS,
    maxNodes: J.PATH_MAX_NODES,
  });

  if (dist2D(ent.x, ent.z, target.x, target.z) < J.TOUCH_DIST) {
    if (!ent.hit) {
      ent.hit = true;
      if (typeof ctx.sendToLlosa === 'function') ctx.sendToLlosa(target.id);
    }
    ent.s = 'leave';
    ent.leaveT = 0;
  }
  return true;
}

export function toSnap(ent) {
  return {
    id: ent.id,
    k: KIND,
    x: ent.x,
    y: 0,
    z: ent.z,
    ry: ent.ry,
    s: ent.s,
    w: ent.s === 'wait' ? Math.max(0, Math.ceil(ent.waitT / 1000)) : 0,
  };
}

// Jaume is not interactive.
export function onInteract() {
  return false;
}
