// Fuet entity (PLAN4). A cured sausage on the floor of La Llosa; it replaces the bread there.
// Floor pickup: eating it heals the player to full, and gives a 2 s slow (x0.5 speed).
// States: 'idle' and 'eaten'. An eaten fuet is removed on the next update (never via killEntity).
// Lifetime and despawn follow the bread (LIFETIME_MS 180 s, DESPAWN_DIST 90 m from any alive player).
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

export const KIND = 'fuet';

const DEFAULTS = {
  HEAL: 999, // clamped to MAX_HP by the host
  BUFF_KIND: 'fuet',
  BUFF_MS: 2000,
  BUFF_MULT: 0.5,
  LIFETIME_MS: 180000,
  DESPAWN_DIST: 90,
};

const cfgOf = (ctx) => ({ ...DEFAULTS, ...((ctx && ctx.cfg && ctx.cfg.FUET) || {}) });

export function create(id, params = {}) {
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
  const F = cfgOf(ctx);
  if (ent.s === 'eaten') return false;

  ent.age += dt * 1000;
  if (ent.age > F.LIFETIME_MS) return false;

  // Despawn when every alive player is farther than DESPAWN_DIST.
  return ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= F.DESPAWN_DIST);
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

// Returns true when the fuet was eaten by `pid`.
export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'idle') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive) return false;

  const F = cfgOf(ctx);
  ctx.heal(pid, F.HEAL, 'fuet');
  ctx.applyBuff(pid, F.BUFF_KIND, F.BUFF_MS, F.BUFF_MULT);
  ent.s = 'eaten';
  ctx.emit({ e: 'sfx', name: 'bocata', x: r2(ent.x), y: 0.5, z: r2(ent.z) }, null);
  return true;
}
