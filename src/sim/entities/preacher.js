// Preacher entity. Walks toward its target player while reciting (sfx 'profeta', re-emitted
// every VOICE_MS) and, on touch, puts a black veil on that player's screen. Never lethal.
// States: 'walk' and 'leave' (after a hit, after its lifetime, or when the target is gone).
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';
import { steerToward } from './steer.js';

export const KIND = 'preacher';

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
    voiceT: Infinity, // forces the first recital on the first update
    hit: false,
    targetPid: params.targetPid ?? null,
    _path: null,
    _repathT: 0,
  };
}

export function update(ent, dt, ctx) {
  const P = cfgOf(ctx).PREACHER;
  const ms = dt * 1000;

  if (ent.s === 'leave') {
    ent.leaveT += ms;
    return ent.leaveT < P.LEAVE_MS;
  }

  ent.age += ms;
  const target = ent.targetPid !== null ? ctx.players.get(ent.targetPid) : null;
  if (!target || !target.alive || ent.age > P.LIFETIME_MS) {
    ent.s = 'leave';
    ent.leaveT = 0;
    return true;
  }

  ent.voiceT += ms;
  if (ent.voiceT >= P.VOICE_MS) {
    ent.voiceT = 0;
    ctx.emit({ e: 'sfx', name: 'profeta', x: r2(ent.x), y: 1, z: r2(ent.z) }, null);
  }

  steerToward(ent, target.x, target.z, dt, ctx, {
    speed: P.SPEED,
    radius: P.RADIUS,
    repathMs: P.REPATH_MS,
    maxNodes: P.PATH_MAX_NODES,
  });

  if (dist2D(ent.x, ent.z, target.x, target.z) < P.TOUCH_DIST) {
    ctx.emit({ e: 'veilHit', pid: target.id }, target.id);
    ent.hit = true;
    ent.s = 'leave';
    ent.leaveT = 0;
  }
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

// The preacher is not interactive.
export function onInteract() {
  return false;
}
