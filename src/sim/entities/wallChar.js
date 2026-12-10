// Wall WhatsApp character entity (PLAN2 B.4). Idle until a player interacts with it.
// Interacting once spawns a 007 bond for that player. States: 'idle' and 'used'.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

export const KIND = 'wallchar';

const SPAWN_MIN = 1.5;
const SPAWN_MAX = 4;

function cfgOf(ctx) {
  return (ctx && ctx.cfg) || CFG;
}

export function create(id, params = {}, ctx = null) {
  const nx = params.nx ?? 0;
  const nz = params.nz ?? 1;
  return {
    id,
    kind: KIND,
    x: params.x ?? 0,
    y: 0,
    z: params.z ?? 0,
    nx,
    nz,
    ry: Math.atan2(nx, nz),
    s: 'idle',
    usedT: 0,
  };
}

export function update(ent, dt, ctx) {
  const W = cfgOf(ctx).WALLCHAR;
  const ms = dt * 1000;

  if (ent.s === 'used') {
    ent.usedT += ms;
    return ent.usedT < W.USED_MS;
  }

  // Idle: despawn when every alive player is farther than DESPAWN_DIST.
  const near = ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= W.DESPAWN_DIST);
  return near;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

// Returns true when the interaction was accepted (the 007 bond was spawned).
export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'idle') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive) return false;
  if (ctx.entsOfKind('bond').some((b) => b.owner === pid && b.s !== 'leave')) return false;

  ent.s = 'used';
  ent.usedT = 0;
  ctx.emit({ e: 'sfx', name: 'whatsapp', x: r2(ent.x), y: 1.5, z: r2(ent.z) }, null);

  const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, SPAWN_MIN, SPAWN_MAX) ?? { x: p.x, z: p.z };
  const bond = ctx.spawnEntity('bond', { x: spot.x, z: spot.z, ownerPid: pid });
  ctx.emit({ e: 'bondSpawned', id: bond.id, pid }, null);
  return true;
}
