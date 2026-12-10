// "Vale" entity. Chases its target saying "vale" / "vale? vale" (sfx events, alternating at random
// every SAY_MIN_MS..SAY_MAX_MS). On touch it hurts the target (DAMAGE hp, never lethal on its own
// unless the target is already low) and leaves. States: 'walk' and 'leave'.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';
import { steerToward } from './steer.js';

export const KIND = 'vale';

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
    sayIn: 0, // says something on the first update
    hit: false,
    targetPid: params.targetPid ?? null,
    _path: null,
    _repathT: 0,
  };
}

export function update(ent, dt, ctx) {
  const V = cfgOf(ctx).VALE;
  const ms = dt * 1000;

  if (ent.s === 'leave') {
    ent.leaveT += ms;
    return ent.leaveT < V.LEAVE_MS;
  }

  ent.age += ms;
  const target = ent.targetPid !== null ? ctx.players.get(ent.targetPid) : null;
  if (!target || !target.alive || target.hidden || ent.age > V.LIFETIME_MS) {
    ent.s = 'leave';
    ent.leaveT = 0;
    return true;
  }

  ent.sayIn -= ms;
  if (ent.sayIn <= 0) {
    ent.sayIn = V.SAY_MIN_MS + ctx.rng() * (V.SAY_MAX_MS - V.SAY_MIN_MS);
    const name = ctx.rng() < 0.5 ? 'vale' : 'vale_vale';
    ctx.emit({ e: 'sfx', name, x: r2(ent.x), y: 1, z: r2(ent.z) }, null);
  }

  steerToward(ent, target.x, target.z, dt, ctx, {
    speed: V.SPEED,
    radius: V.RADIUS,
    repathMs: V.REPATH_MS,
    maxNodes: V.PATH_MAX_NODES,
  });

  if (dist2D(ent.x, ent.z, target.x, target.z) < V.TOUCH_DIST) {
    ctx.damage(target.id, V.DAMAGE, 'vale');
    ent.hit = true;
    ent.s = 'leave';
    ent.leaveT = 0;
  }
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

// Not interactive.
export function onInteract() {
  return false;
}
