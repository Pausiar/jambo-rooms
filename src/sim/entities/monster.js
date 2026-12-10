// Monster Mango Loco pickup. E takes it (one carried at a time per player); the carrier can then
// revive a fallen teammate with E on their body (hostSim._onRevive). States: 'idle' and 'taken'.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

export const KIND = 'monster';

function cfgOf(ctx) {
  return (ctx && ctx.cfg) || CFG;
}

export function create(id, params = {}) {
  return { id, kind: KIND, x: params.x ?? 0, y: 0, z: params.z ?? 0, ry: params.ry ?? 0, s: 'idle', age: 0 };
}

export function update(ent, dt, ctx) {
  const M = cfgOf(ctx).MONSTER;
  if (ent.s === 'taken') return false;
  ent.age += dt * 1000;
  if (ent.age > M.LIFETIME_MS) return false;
  return ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= M.DESPAWN_DIST);
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'idle') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive || p.monster) return false;
  p.monster = true;
  ent.s = 'taken';
  ctx.emit({ e: 'monsterTaken', pid: p.id, name: p.name });
  ctx.emit({ e: 'sfx', name: 'monster', x: r2(ent.x), y: 0.5, z: r2(ent.z) }, null);
  return true;
}
