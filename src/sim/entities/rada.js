// Rada (radar) pickup. A floor item: E takes it and the taker carries a radar for DURATION_MS,
// during which EVERY player sees a bar with the other players' dots (see hostSim.giveRada).
// States: 'idle' and 'taken'. A taken pickup is removed on its next update.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

export const KIND = 'rada';

function cfgOf(ctx) {
  return (ctx && ctx.cfg) || CFG;
}

export function create(id, params = {}) {
  // v: 'players' (dots with each player's colour) or 'pieces' (white dots, one per missing piece).
  return { id, kind: KIND, x: params.x ?? 0, y: 0, z: params.z ?? 0, ry: params.ry ?? 0, s: 'idle', age: 0, v: params.v ?? 'players' };
}

export function update(ent, dt, ctx) {
  const R = cfgOf(ctx).RADA;
  if (ent.s === 'taken') return false;
  ent.age += dt * 1000;
  if (ent.age > R.LIFETIME_MS) return false;
  return ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= R.DESPAWN_DIST);
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s, v: ent.v };
}

export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'idle') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive) return false;
  ctx.giveRada(pid, cfgOf(ctx).RADA.DURATION_MS, ent.v);
  ent.s = 'taken';
  ctx.emit({ e: 'sfx', name: 'whatsapp', x: r2(ent.x), y: 0.8, z: r2(ent.z) }, null);
  return true;
}
