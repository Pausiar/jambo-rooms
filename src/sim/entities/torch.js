// Flashlight pickup on the floor. Taking it gives the player a flashlight for the rest of the
// round (p.torch); F toggles it on the client and the state travels in the input message.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

export const KIND = 'torch';

const cfgOf = (ctx) => (ctx && ctx.cfg) || CFG;

export function create(id, params = {}) {
  return { id, kind: KIND, x: params.x ?? 0, y: 0, z: params.z ?? 0, ry: params.ry ?? 0, s: 'idle', age: 0 };
}

export function update(ent, dt, ctx) {
  const T = cfgOf(ctx).TORCH;
  if (ent.s === 'taken') return false;
  ent.age += dt * 1000;
  if (ent.age > T.LIFETIME_MS) return false;
  return ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= T.DESPAWN_DIST);
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'idle') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive || p.torch) return false;
  p.torch = true;
  ent.s = 'taken';
  ctx.emit({ e: 'torchTaken', pid: p.id, name: p.name });
  ctx.emit({ e: 'sfx', name: 'hum', x: r2(ent.x), y: 0.5, z: r2(ent.z) }, null);
  return true;
}
