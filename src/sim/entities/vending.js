// Vending machine entity (PLAN3 B.1). Wall-mounted, sells Fanta: interacting grants a speed buff
// to the player and puts the machine on cooldown. Machines have no collision.
// States: 'ready' and 'cooldown'.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

export const KIND = 'vending';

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
    s: 'ready',
    coolT: 0,
  };
}

export function update(ent, dt, ctx) {
  const V = cfgOf(ctx).VENDING;

  if (ent.s === 'cooldown') {
    ent.coolT -= dt * 1000;
    if (ent.coolT <= 0) {
      ent.s = 'ready';
      ent.coolT = 0;
    }
  }

  // Despawn when every alive player is farther than DESPAWN_DIST (in any state).
  return ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= V.DESPAWN_DIST);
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
    c: Math.ceil(ent.coolT / 1000),
  };
}

// Returns true when the interaction was accepted (buff granted, machine on cooldown).
export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'ready') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive) return false;

  const cost = cfgOf(ctx).POINTS?.FANTA_COST ?? 0;
  if ((p.points ?? 0) < cost) {
    ctx.emit({ e: 'noPoints', cost, have: p.points ?? 0 }, pid);
    return false;
  }
  p.points = (p.points ?? 0) - cost;
  const V = cfgOf(ctx).VENDING;
  ent.s = 'cooldown';
  ent.coolT = V.COOLDOWN_MS;
  ctx.applyBuff(pid, 'fanta', V.BUFF_MS, V.SPEED_MULT);
  ctx.emit({ e: 'sfx', name: 'fanta', x: r2(ent.x), y: 1, z: r2(ent.z) }, null);
  return true;
}
