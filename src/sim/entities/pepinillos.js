// Pepinillos entity (PLAN4). A radioactive jar of pickles on the floor of La Llosa.
// Floor pickup: interacting calls ctx.startPickle(pid) (host function, a no-op when absent), then
// the jar is taken and removed. States: 'idle' and 'taken'. Lifetime 240 s, despawn 100 m.
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

export const KIND = 'pepinillos';

const DEFAULTS = {
  LIFETIME_MS: 240000,
  DESPAWN_DIST: 100,
};

const cfgOf = (ctx) => ({ ...DEFAULTS, ...((ctx && ctx.cfg && ctx.cfg.PEPINILLOS) || {}) });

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
  const P = cfgOf(ctx);
  if (ent.s === 'taken') return false;

  ent.age += dt * 1000;
  if (ent.age > P.LIFETIME_MS) return false;

  return ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= P.DESPAWN_DIST);
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

// Returns true when the jar was taken. Without the host hook nothing happens (the jar stays).
export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'idle') return false;
  if (typeof ctx.startPickle !== 'function') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive) return false;

  ctx.startPickle(pid);
  ent.s = 'taken';
  ctx.emit({ e: 'sfx', name: 'hum', x: r2(ent.x), y: 0.5, z: r2(ent.z) }, null);
  return true;
}
