// Bread (bocata) entity (PLAN3 B.2). Floor pickup that heals the player who eats it.
// States: 'idle' and 'eaten'. An eaten bread is removed on the next update (never via killEntity).
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

export const KIND = 'bread';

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
    s: 'idle',
    age: 0,
  };
}

export function update(ent, dt, ctx) {
  const B = cfgOf(ctx).BREAD;

  if (ent.s === 'eaten') return false;

  ent.age += dt * 1000;
  if (ent.age > B.LIFETIME_MS) return false;

  // Despawn when every alive player is farther than DESPAWN_DIST.
  return ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= B.DESPAWN_DIST);
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

// Returns true when the bread was eaten. At full HP the bread is not consumed.
export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'idle') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive) return false;

  const cfg = cfgOf(ctx);
  if (p.hp >= cfg.MAX_HP) return false;

  ctx.heal(pid, cfg.BREAD.HEAL, 'bocata');
  ent.s = 'eaten';
  ctx.emit({ e: 'sfx', name: 'bocata', x: r2(ent.x), y: 0.5, z: r2(ent.z) }, null);
  return true;
}
