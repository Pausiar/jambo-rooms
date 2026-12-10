// CLOCK entity. Stationary. A player walks up and presses E: the hand spins and the clock chime
// plays for SPIN_MS (the loud part is the end of the audio). Then, 50/50:
//   - piece: the team gets one piece it does not have yet, or
//   - run: the toucher gets RUN_MS to get RUN_RADIUS metres away from the clock, or dies.
// States: 'idle' (touchable), 'spin' (hand spinning, `user` is the toucher) and 'done'.
import { CFG } from '../../config.js';
import { dist2D } from '../../util/math.js';
import { r2 } from '../../net/protocol.js';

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
    user: null,    // pid of the player who touched it
    spinT: 0,      // ms spent spinning
    runner: null,  // { pid, endsAt } while a run is on
    doneT: 0,      // ms since the clock finished
  };
}

export function update(ent, dt, ctx) {
  const cfg = ctx.cfg ?? CFG;
  const C = cfg.CLOCK;
  const ms = dt * 1000;
  const now = ctx.now();

  if (ent.s === 'spin') {
    ent.spinT += ms;
    const u = ctx.players.get(ent.user);
    if (!u || !u.alive) {
      // The toucher died or left mid-spin: the clock just stops.
      ent.s = 'done';
      ent.doneT = 0;
    } else if (ent.spinT >= C.SPIN_MS) {
      ent.s = 'done';
      ent.doneT = 0;
      const wantPiece = ctx.rng() < C.PIECE_CHANCE;
      const gotPiece = wantPiece && ctx.collectPiece(u.id) !== null;
      if (gotPiece) {
        ctx.emit({ e: 'clockResult', clockId: ent.id, pid: u.id, res: 'piece' });
      } else {
        ent.runner = { pid: u.id, endsAt: now + C.RUN_MS };
        ctx.emit({ e: 'clockResult', clockId: ent.id, pid: u.id, res: 'run' });
        ctx.emit({ e: 'clockStart', clockId: ent.id, ms: C.RUN_MS }, u.id);
      }
    }
    return true;
  }

  if (ent.s === 'done') {
    ent.doneT += ms;
    const r = ent.runner;
    if (r) {
      const p = ctx.players.get(r.pid);
      if (!p || !p.alive) {
        ent.runner = null;
      } else if (dist2D(p.x, p.z, ent.x, ent.z) >= C.KILL_RADIUS) {
        ent.runner = null;
        ctx.emit({ e: 'clockCancel', clockId: ent.id }, p.id);
      } else if (now >= r.endsAt) {
        ent.runner = null;
        ctx.kill(p.id, 'clock');
      }
    }
    return ent.runner !== null || ent.doneT < C.DONE_LINGER_MS;
  }

  // idle: despawn when every alive player is far away.
  for (const p of ctx.alivePlayers()) {
    if (dist2D(p.x, p.z, ent.x, ent.z) <= C.DESPAWN_DIST) return true;
  }
  return false;
}

export function toSnap(ent) {
  return { id: ent.id, k: ent.kind, x: ent.x, y: ent.y, z: ent.z, ry: ent.ry, s: ent.s };
}

// Returns true when the clock started spinning for this player.
export function onInteract(ent, pid, ctx) {
  if (ent.s !== 'idle') return false;
  const p = ctx.players.get(pid);
  if (!p || !p.alive) return false;
  ent.s = 'spin';
  ent.user = pid;
  ent.spinT = 0;
  ctx.emit({ e: 'sfx', name: 'clock', x: r2(ent.x), y: 1.3, z: r2(ent.z) }, null);
  return true;
}
