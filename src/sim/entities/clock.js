// CLOCK entity (plan §5). Looking at it starts a 5s countdown for that player only.
// If the player is still within KILL_RADIUS when it ends, they die. Leaving the
// radius before then cancels the countdown and starts a short retrigger cooldown.
import { CFG } from '../../config.js';
import { dist2D, angleBetween, forwardFromYawPitch } from '../../util/math.js';

export const KIND = 'clock';

export function create(id, params = {}) {
  return {
    id,
    kind: KIND,
    x: params.x ?? 0,
    y: 0,
    z: params.z ?? 0,
    ry: params.ry ?? 0,
    s: 'idle',
    timers: new Map(), // pid -> { endsAt }
    cool: new Map(),   // pid -> untilMs
  };
}

export function update(ent, dt, ctx) {
  const cfg = ctx.cfg ?? CFG;
  const C = cfg.CLOCK;
  const now = ctx.now();
  const cy = C.CENTER_Y;

  // Drop timers of players who died or left.
  for (const pid of [...ent.timers.keys()]) {
    const p = ctx.players.get(pid);
    if (!p || !p.alive) ent.timers.delete(pid);
  }

  for (const p of ctx.alivePlayers()) {
    const d = dist2D(p.x, p.z, ent.x, ent.z);
    const timer = ent.timers.get(p.id);

    if (!timer) {
      const until = ent.cool.get(p.id);
      if (until !== undefined) {
        if (now < until) continue;
        ent.cool.delete(p.id);
      }
      if (d > C.VIEW_MAX_DIST) continue;

      const eyeY = cfg.EYE_H;
      const toClock = { x: ent.x - p.x, y: cy - eyeY, z: ent.z - p.z };
      const fwd = forwardFromYawPitch(p.yaw, p.pitch);
      const inView = angleBetween(fwd, toClock) <= (C.VIEW_HALF_ANGLE_DEG * Math.PI) / 180;
      if (inView && ctx.world.lineOfSight(p.x, eyeY, p.z, ent.x, cy, ent.z)) {
        ent.timers.set(p.id, { endsAt: now + C.COUNTDOWN_MS });
        ctx.emit({ e: 'clockStart', clockId: ent.id, ms: C.COUNTDOWN_MS }, p.id);
      }
    } else if (d > C.KILL_RADIUS) {
      ent.timers.delete(p.id);
      ent.cool.set(p.id, now + C.RETRIGGER_COOLDOWN_MS);
      ctx.emit({ e: 'clockCancel', clockId: ent.id }, p.id);
    } else if (now >= timer.endsAt) {
      ent.timers.delete(p.id);
      ctx.kill(p.id, 'clock');
    }
  }

  if (ent.timers.size > 0) return true;
  // Despawn when no countdown is running and every alive player is far away.
  for (const p of ctx.alivePlayers()) {
    if (dist2D(p.x, p.z, ent.x, ent.z) <= C.DESPAWN_DIST) return true;
  }
  return false;
}

export function toSnap(ent) {
  return { id: ent.id, k: ent.kind, x: ent.x, y: ent.y, z: ent.z, ry: ent.ry, s: ent.s };
}

export function onInteract() {}
