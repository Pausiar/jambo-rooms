// Ink thrower (plan §5 INK THROWER). Host-only entity. Pure JS: no DOM, no three.
// States: appear -> aim -> (throw) -> cool -> aim ... -> leave -> removed.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';

export const KIND = 'ink';

const PEN_LAUNCH_Y = 1.5;  // pen leaves the thrower at this height
const TARGET_Y = 1.2;      // pen aims at this height (player chest)
const LAUNCH_OFFSET = 0.3; // origin is pushed this far toward the target
const MIN_FLIGHT_S = 0.05; // lower bound for flight time (avoids divide-by-tiny)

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
    s: 'appear',
    cableId: params.cableId ?? null,
    targetPid: params.targetPid ?? null,
    throws: 0,
    age: 0,     // ms since spawn
    stateMs: 0, // ms spent in the current state
    tgt: null,  // pid currently aimed at
  };
}

function setState(ent, s) {
  ent.s = s;
  ent.stateMs = 0;
}

function faceToward(ent, dx, dz) {
  // Plan convention: forward = (-sin(ry), -cos(ry)), so ry = atan2(-dx, -dz).
  if (dx === 0 && dz === 0) return;
  ent.ry = Math.atan2(-dx, -dz);
}

// The targetPid if it is alive and in range; otherwise the nearest alive player in range; otherwise null.
function pickTarget(ent, ctx) {
  const range = cfgOf(ctx).INK.RANGE;
  if (ent.targetPid) {
    const p = ctx.alivePlayers().find((q) => q.id === ent.targetPid && !q.hidden);
    if (p && dist2D(ent.x, ent.z, p.x, p.z) <= range) return p;
  }
  const near = ctx.nearestAlive(ent.x, ent.z);
  if (near && near.p && dist2D(ent.x, ent.z, near.p.x, near.p.z) <= range) return near.p;
  return null;
}

// Launch a pen at the target with a ballistic arc. Ignores walls. The arc passes through
// (tx, TARGET_Y, tz), where tx/tz carry the random inaccuracy.
function throwPen(ent, target, ctx) {
  const cfg = cfgOf(ctx);
  const INK = cfg.INK;
  const g = cfg.GRAVITY;

  const dirX = target.x - ent.x;
  const dirZ = target.z - ent.z;
  const len = Math.hypot(dirX, dirZ);
  const ux = len > 1e-9 ? dirX / len : 0;
  const uz = len > 1e-9 ? dirZ / len : 0;

  const ox = ent.x + ux * LAUNCH_OFFSET;
  const oy = PEN_LAUNCH_Y;
  const oz = ent.z + uz * LAUNCH_OFFSET;

  const tx = target.x + (ctx.rng() * 2 - 1) * INK.INACCURACY;
  const ty = TARGET_Y;
  const tz = target.z + (ctx.rng() * 2 - 1) * INK.INACCURACY;

  const h = Math.hypot(tx - ox, tz - oz);
  const t = Math.max(h / INK.PEN_SPEED, MIN_FLIGHT_S);

  const vx = (tx - ox) / t;
  const vz = (tz - oz) / t;
  // y(t) = oy + vy*t - g*t^2/2 = ty
  const vy = (ty - oy) / t + 0.5 * g * t;

  ctx.spawnProjectile({ kind: 'pen', x: ox, y: oy, z: oz, vx, vy, vz, ownerId: ent.id });
}

export function update(ent, dt, ctx) {
  const INK = cfgOf(ctx).INK;
  const ms = dt * 1000;
  ent.age += ms;
  ent.stateMs += ms;

  if (ent.s !== 'leave' && (ent.throws >= INK.MAX_THROWS || ent.age >= INK.LIFETIME_MS)) {
    setState(ent, 'leave');
  }

  switch (ent.s) {
    case 'appear':
      if (ent.stateMs >= INK.APPEAR_MS) setState(ent, 'aim');
      return true;

    case 'aim': {
      const target = pickTarget(ent, ctx);
      if (!target) {
        setState(ent, 'leave');
        return true;
      }
      ent.tgt = target.id;
      faceToward(ent, target.x - ent.x, target.z - ent.z);
      if (ent.stateMs >= INK.AIM_MS) {
        throwPen(ent, target, ctx);
        ent.throws++;
        setState(ent, ent.throws >= INK.MAX_THROWS ? 'leave' : 'cool');
      }
      return true;
    }

    case 'cool':
      if (ent.stateMs >= INK.COOLDOWN_MS) setState(ent, 'aim');
      return true;

    case 'leave':
      return ent.stateMs < INK.LEAVE_MS;

    default:
      return true;
  }
}

export function toSnap(ent) {
  return { id: ent.id, k: ent.kind, x: ent.x, y: ent.y, z: ent.z, ry: ent.ry, s: ent.s };
}

// Ink throwers do not react to interaction.
export function onInteract() {}
