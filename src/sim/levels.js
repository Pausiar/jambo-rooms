// Level logic (PLAN4): school laugh duty + Jaume, wrapping into La Llosa, lever, certificate,
// the pickle jar. Pure functions over a HostSim instance (`sim`).
import { dist2D } from '../util/math.js';
import { r2 } from '../net/protocol.js';

export const LEVELS = {
  LAUGH_EVERY_MS: 20000,
  LAUGH_PENALTY: 10,
  LAUGH_COOLDOWN_MS: 1500,
  JAUME_COOLDOWN_MS: 25000,
  WRAP_MS: 1800,
  LEVER_RANGE: 3.2,
  CERT_RANGE: 3,
  PICKLE_MS: 30000,
  PICKLE_SPAWN_MIN: 9,
  PICKLE_SPAWN_MAX: 16,
};

const now = (sim) => sim.now();

export function initPlayerLevels(p) {
  p.dim = 'rooms';
  p.wrapUntil = 0; // wrapped in an RJ45 cable until then (frozen), then sent to La Llosa
  p.laughDue = 0; // 0 = not in a school zone
  p.laughAt = -Infinity;
  p.pickleUntil = 0;
  p.rx = 0; // last position in the backrooms (to come back to)
  p.rz = 0;
}

// ---- school: laugh duty and Jaume ----------------------------------------------------------

export function onLaugh(sim, p) {
  if (sim.state !== 'playing' || !p.alive || p.dim !== 'rooms') return;
  const t = now(sim);
  if (t - p.laughAt < LEVELS.LAUGH_COOLDOWN_MS) return;
  p.laughAt = t;
  sim.emit({ e: 'sfx', name: 'risa', x: r2(p.x), y: 1.4, z: r2(p.z) }, null);
  const w = sim.world;
  if (w.isSchool?.(p.x, p.z)) p.laughDue = t + LEVELS.LAUGH_EVERY_MS;
  const cl = w.classroomAt?.(p.x, p.z);
  if (!cl) return;
  // Laughing inside a classroom summons Jaume at the teacher's desk (one at a time, with cooldown).
  if (sim.ents.size && [...sim.ents.values()].some((e) => e.kind === 'jaume' && (e.dim ?? 'rooms') === 'rooms')) return;
  if (t < (sim._jaumeReadyAt ?? 0)) return;
  sim._jaumeReadyAt = t + LEVELS.JAUME_COOLDOWN_MS;
  sim._withDim('rooms', () => {
    sim.spawnEntity('jaume', { x: cl.teacher.x, z: cl.teacher.z, ry: cl.teacher.ry ?? 0, targetPid: p.id });
  });
  sim.emit({ e: 'jaumeAppears', pid: p.id, name: p.name });
}

export function updateLevels(sim, dtMs) {
  const t = now(sim);
  for (const p of sim.players.values()) {
    if (!p.alive) continue;
    // Wrapped players are frozen, then carried into La Llosa.
    if (p.wrapUntil && t >= p.wrapUntil) {
      p.wrapUntil = 0;
      enterLlosa(sim, p);
      continue;
    }
    if (p.dim === 'rooms') {
      p.rx = p.x;
      p.rz = p.z;
      const inSchool = !!sim.world.isSchool?.(p.x, p.z);
      if (!inSchool) {
        p.laughDue = 0;
      } else {
        if (!p.laughDue) p.laughDue = t + LEVELS.LAUGH_EVERY_MS;
        if (t >= p.laughDue) {
          p.laughDue = t + LEVELS.LAUGH_EVERY_MS;
          sim.damage(p.id, LEVELS.LAUGH_PENALTY, 'risa');
          sim.emit({ e: 'laughMiss', hp: LEVELS.LAUGH_PENALTY }, p.id);
        }
      }
    }
    if (p.pickleUntil && t >= p.pickleUntil) {
      p.pickleUntil = 0;
      const idx = sim.collectRandomPiece(p.id);
      sim.emit({ e: 'pickleDone', pid: p.id, name: p.name, idx });
    }
  }
}

// ---- wrapping and dimensions --------------------------------------------------------------

// Wrap the player in an RJ45 cable (visible to everybody) and send them to La Llosa when it ends.
export function wrapPlayer(sim, pid, instant = false) {
  const p = sim.players.get(String(pid));
  if (!p || !p.alive || p.dim !== 'rooms' || p.wrapUntil) return;
  p.hidden = null;
  sim.emit({ e: 'wrap', pid: p.id, name: p.name, instant });
  if (instant) enterLlosa(sim, p);
  else p.wrapUntil = now(sim) + LEVELS.WRAP_MS;
}

export function enterLlosa(sim, p) {
  const w = sim.llosaWorld;
  if (!w) return;
  const pts = w.spawnPointsAroundOrigin?.(sim.cfg.MAX_PLAYERS) ?? [w.info.spawn];
  const idx = [...sim.players.keys()].indexOf(p.id);
  const s = pts[Math.max(0, idx) % pts.length] ?? w.info.spawn;
  p.rx = p.x;
  p.rz = p.z;
  p.dim = 'llosa';
  p.x = s.x;
  p.z = s.z;
  p.yaw = w.info.spawn.yaw ?? 0;
  p.laughDue = 0;
  p.lastPos = { x: p.x, z: p.z, t: now(sim) };
  sim.emit({ e: 'dimension', pid: p.id, dim: 'llosa', x: r2(p.x), z: r2(p.z), yaw: r2(p.yaw) });
}

export function leaveLlosa(sim, p) {
  p.dim = 'rooms';
  p.x = p.rx;
  p.z = p.rz;
  p.lastPos = { x: p.x, z: p.z, t: now(sim) };
  p.laughDue = 0;
  sim.emit({ e: 'dimension', pid: p.id, dim: 'rooms', x: r2(p.x), z: r2(p.z), yaw: r2(p.yaw) });
}

// Lever at the Llosa arrival point: Jaume wraps everyone still in the backrooms, instantly.
export function pullLever(sim, p) {
  if (p.dim !== 'llosa' || !p.alive) return false;
  const w = sim.llosaWorld;
  const lv = w?.info?.lever;
  if (!lv || dist2D(p.x, p.z, lv.x, lv.z) > LEVELS.LEVER_RANGE + sim.cfg.INTERACT_RANGE) return false;
  if (sim._leverPulled) return false;
  sim._leverPulled = true;
  sim.emit({ e: 'lever', pid: p.id, name: p.name });
  for (const q of sim.players.values()) {
    if (q.alive && q.dim === 'rooms') wrapPlayer(sim, q.id, true);
  }
  return true;
}

// Certificate in the town hall: everybody in La Llosa goes back to the backrooms.
export function takeCertificate(sim, p) {
  if (p.dim !== 'llosa' || !p.alive) return false;
  const c = sim.llosaWorld?.info?.certificate;
  if (!c || dist2D(p.x, p.z, c.x, c.z) > LEVELS.CERT_RANGE + sim.cfg.INTERACT_RANGE) return false;
  if (sim._certTaken) return false;
  sim._certTaken = true;
  sim.emit({ e: 'certificate', pid: p.id, name: p.name });
  for (const q of sim.players.values()) {
    if (q.dim === 'llosa') {
      leaveLlosa(sim, q);
    }
  }
  // La Llosa resets for the next visit.
  sim._leverPulled = false;
  sim._certTaken = false;
  for (const e of [...sim.ents.values()]) if (e.dim === 'llosa') sim._removeEnt(e.id);
  return true;
}

// ---- pickle jar --------------------------------------------------------------------------

const PICKLE_MOBS = {
  rooms: ['chaser', 'foot', 'preacher', 'vale', 'dog', 'rabbit', 'gerard'],
  llosa: ['moto', 'dog', 'rabbit'],
};

export function startPickle(sim, pid) {
  const p = sim.players.get(String(pid));
  if (!p || !p.alive || p.pickleUntil) return false;
  p.pickleUntil = now(sim) + LEVELS.PICKLE_MS;
  sim.emit({ e: 'pickleStart', pid: p.id, name: p.name, ms: LEVELS.PICKLE_MS });
  const world = sim.worldOf(p.dim);
  sim._withDim(p.dim, () => {
    for (const kind of PICKLE_MOBS[p.dim] ?? PICKLE_MOBS.rooms) {
      if (!sim.modules[kind]) continue;
      const spot = world.findSpawnPoint(sim.rng, p.x, p.z, LEVELS.PICKLE_SPAWN_MIN, LEVELS.PICKLE_SPAWN_MAX);
      if (!spot) continue;
      sim.spawnEntity(kind, { x: spot.x, z: spot.z, ry: sim.rng() * Math.PI * 2, targetPid: p.id });
    }
  });
  return true;
}

export function pickleFailed(sim, p) {
  if (!p.pickleUntil) return;
  p.pickleUntil = 0;
  sim.emit({ e: 'pickleFail', pid: p.id, name: p.name });
}
