// Locker (taquilla / escondite). Wall-mounted. E enters it: the player is hidden (enemies lose
// them, pens miss them) and frozen for up to HIDE_MS, or until E again. Then the locker cools down.
// States: 'free', 'busy' (occupant `o`) and 'cool'. Lockers have no collision.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';

export const KIND = 'locker';

function cfgOf(ctx) {
  return (ctx && ctx.cfg) || CFG;
}

export function create(id, params = {}) {
  const nx = params.nx ?? 0;
  const nz = params.nz ?? 1;
  return { id, kind: KIND, x: params.x ?? 0, y: 0, z: params.z ?? 0, nx, nz, ry: Math.atan2(nx, nz), s: 'free', o: null, t: 0 };
}

// Lets the occupant out and starts the cooldown. `ctx.unhide` clears the player's flag and emits.
function release(ent, ctx) {
  if (ent.o !== null) ctx.unhide(ent.o);
  ent.o = null;
  ent.s = 'cool';
  ent.t = cfgOf(ctx).LOCKER.COOLDOWN_MS;
}

export function update(ent, dt, ctx) {
  const L = cfgOf(ctx).LOCKER;
  const ms = dt * 1000;
  if (ent.s === 'busy') {
    const p = ctx.players.get(ent.o);
    ent.t -= ms;
    if (!p || !p.alive || ent.t <= 0) release(ent, ctx);
  } else if (ent.s === 'cool') {
    ent.t -= ms;
    if (ent.t <= 0) {
      ent.s = 'free';
      ent.t = 0;
    }
  }
  // Despawn only when empty and every alive player is far away.
  if (ent.s === 'busy') return true;
  return ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= L.DESPAWN_DIST);
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s, o: ent.o };
}

// Free: enter. Busy by this player: leave. Anything else: false.
export function onInteract(ent, pid, ctx) {
  const p = ctx.players.get(pid);
  if (!p || !p.alive) return false;
  if (ent.s === 'busy' && ent.o === pid) {
    release(ent, ctx);
    return true;
  }
  if (ent.s !== 'free') return false;
  if (ctx.now() < (p.hideReadyAt ?? 0)) return false;
  const L = cfgOf(ctx).LOCKER;
  ent.s = 'busy';
  ent.o = pid;
  ent.t = L.HIDE_MS;
  // Stand just in front of the locker, hidden.
  ctx.hide(pid, ent.id, ent.x + ent.nx * (L.DEPTH + 0.35), ent.z + ent.nz * (L.DEPTH + 0.35));
  return true;
}
