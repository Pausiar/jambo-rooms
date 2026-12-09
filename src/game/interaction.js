// Pure interaction target picking. No DOM or three dependencies.
import { CFG } from '../config.js';
import { angleBetween } from '../util/math.js';

const DOG_POINT_Y = 0.4;
const RANGE_SLACK = 0.3;
const WALLCHAR_EXTRA_RANGE = 0.5;
const PIECE_POINT_EXTRA_Y = 0.5;
const RABBIT_POINT_Y = 0.5;

const PROMPTS = {
  cable: 'Pulsa E para estirar',
  dog: 'Pulsa E para interactuar',
  wallchar: 'Pulsa E para interactuar',
  piece: 'Pulsa E para recoger',
  rabbit: 'Pulsa E para interactuar',
};

// `eye` and `forward` are {x,y,z}. Candidate lists hold {id,x,z,...} entries:
//   cables   [{id,x,z}]
//   dogs     [{id,x,z,k?}]        non-dog `k` entries are skipped
//   wallchars[{id,x,z,k,s}]       k must be 'wallchar' (when given) and s must be 'idle'
//   pieces   [{id,x,z}]           id is 'pc_<idx>'
//   rabbits  [{id,x,z,k,s}]       k must be 'rabbit' (when given) and s must be 'idle'
// Returns the candidate inside its range and the angle limit with the smallest
// view angle (ties: nearest), as {id, kind, prompt}, or null.
export function findInteractTarget({
  eye,
  forward,
  cables = [],
  dogs = [],
  wallchars = [],
  pieces = [],
  rabbits = [],
  cfg = CFG,
}) {
  const baseRange = cfg.INTERACT_RANGE + RANGE_SLACK;
  const maxAngle = (cfg.INTERACT_ANGLE_DEG * Math.PI) / 180;
  const cableY = cfg.WALL_H - cfg.CABLE.LENGTH;

  let best = null;

  const consider = (id, kind, px, py, pz, maxDist) => {
    const vx = px - eye.x;
    const vy = py - eye.y;
    const vz = pz - eye.z;
    const d = Math.hypot(vx, vy, vz);
    if (d > maxDist) return;
    const angle = d === 0 ? 0 : angleBetween(forward, { x: vx, y: vy, z: vz });
    if (angle > maxAngle) return;
    if (
      !best ||
      angle < best.angle - 1e-9 ||
      (Math.abs(angle - best.angle) <= 1e-9 && d < best.dist)
    ) {
      best = { id, kind, prompt: PROMPTS[kind], angle, dist: d };
    }
  };

  for (const c of cables) {
    if (!c) continue;
    consider(c.id, 'cable', c.x, cableY, c.z, baseRange);
  }

  for (const d of dogs) {
    if (!d) continue;
    const k = d.kind ?? d.k;
    if (k !== undefined && k !== 'dog') continue;
    consider(d.id, 'dog', d.x, DOG_POINT_Y, d.z, baseRange);
  }

  const wallMax = baseRange + WALLCHAR_EXTRA_RANGE;
  const wallY = cfg.WALLCHAR.BOTTOM_Y + cfg.WALLCHAR.HEIGHT / 2;
  for (const w of wallchars) {
    if (!w) continue;
    if (w.k !== undefined && w.k !== 'wallchar') continue;
    if (w.s !== 'idle') continue;
    consider(w.id, 'wallchar', w.x, wallY, w.z, wallMax);
  }

  const pieceY = cfg.PIECES.BASE_Y + PIECE_POINT_EXTRA_Y;
  for (const p of pieces) {
    if (!p) continue;
    consider(p.id, 'piece', p.x, pieceY, p.z, baseRange);
  }

  const rabbitMax = baseRange + (cfg.RABBIT?.INTERACT_RANGE_BONUS ?? 0);
  for (const r of rabbits) {
    if (!r) continue;
    if (r.k !== undefined && r.k !== 'rabbit') continue;
    if (r.s !== 'idle') continue;
    consider(r.id, 'rabbit', r.x, RABBIT_POINT_Y, r.z, rabbitMax);
  }

  if (!best) return null;
  return { id: best.id, kind: best.kind, prompt: best.prompt };
}
