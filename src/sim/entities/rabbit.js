// Rabbit "Se acabo el silencio" entity (docs/RABBIT.md). Neutral and still until a player
// presses E on it, once. Then it is unmasked for ACTIVE_MS, emitting a random noise every
// NOISE_MIN_MS..NOISE_MAX_MS as a positional sfx event. Then it is 'done' (masked again)
// for LINGER_MS and is removed. It is also removed after LIFETIME_MS or when every alive
// player is farther than DESPAWN_DIST. It never does damage.
// States: 'idle' (masked, waiting) | 'active' (unmasked, noises) | 'done' (masked, leaving).
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

export const KIND = 'rabbit';

const NOISE_Y = 0.8;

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
    age: 0,     // ms since spawn
    activeT: 0, // ms spent in 'active'
    noiseT: 0,  // ms until the next noise
    leaveT: 0,  // ms spent in 'done'
  };
}

function randNoiseMs(R, ctx) {
  return R.NOISE_MIN_MS + ctx.rng() * (R.NOISE_MAX_MS - R.NOISE_MIN_MS);
}

// Noise file names run from noise01 to noise11 (zero-padded).
function randNoiseName(R, ctx) {
  const n = 1 + Math.floor(ctx.rng() * R.NOISE_COUNT);
  return `noises/noise${String(Math.min(n, R.NOISE_COUNT)).padStart(2, '0')}`;
}

export function update(ent, dt, ctx) {
  const R = cfgOf(ctx).RABBIT;
  const ms = dt * 1000;

  if (ent.s === 'done') {
    ent.leaveT += ms;
    return ent.leaveT < R.LINGER_MS;
  }

  ent.age += ms;
  if (ent.age > R.LIFETIME_MS) return false;
  if (!ctx.alivePlayers().some((p) => dist2D(ent.x, ent.z, p.x, p.z) <= R.DESPAWN_DIST)) return false;

  if (ent.s === 'idle') return true;

  // 'active': emit a noise each time the timer runs out, then finish after ACTIVE_MS.
  ent.activeT += ms;
  ent.noiseT -= ms;
  if (ent.noiseT <= 0) {
    ctx.emit({ e: 'sfx', name: randNoiseName(R, ctx), x: r2(ent.x), y: NOISE_Y, z: r2(ent.z) }, null);
    ent.noiseT = randNoiseMs(R, ctx);
  }
  if (ent.activeT >= R.ACTIVE_MS) {
    ent.s = 'done';
    ent.leaveT = 0;
  }
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

// The first E press activates the rabbit. Later presses (and presses while it is
// 'done') do nothing. Returns true when this press activated it.
export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'idle') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive) return false;
  ent.s = 'active';
  ent.activeT = 0;
  ent.noiseT = randNoiseMs(cfgOf(ctx).RABBIT, ctx);
  return true;
}
