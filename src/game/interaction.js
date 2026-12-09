// Pure interaction target picking. No DOM or three dependencies.
import { CFG } from '../config.js';
import { angleBetween } from '../util/math.js';

const DOG_POINT_Y = 0.4;
const RANGE_SLACK = 0.3;

const PROMPTS = {
  cable: 'Pulsa E para estirar',
  dog: 'Pulsa E para interactuar',
};

// `eye` and `forward` are {x,y,z}. `cables` are [{id,x,z}] and `dogs` are [{id,x,z}]
// (entities with a non-dog `kind`/`k` are skipped). Returns the candidate inside
// the range and angle limits with the smallest view angle (ties: nearest), or null.
export function findInteractTarget({ eye, forward, cables = [], dogs = [], cfg = CFG }) {
  const maxDist = cfg.INTERACT_RANGE + RANGE_SLACK;
  const maxAngle = (cfg.INTERACT_ANGLE_DEG * Math.PI) / 180;
  const cableY = cfg.WALL_H - cfg.CABLE.LENGTH;

  let best = null;

  const consider = (id, kind, px, py, pz) => {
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
    consider(c.id, 'cable', c.x, cableY, c.z);
  }
  for (const d of dogs) {
    if (!d) continue;
    const k = d.kind ?? d.k;
    if (k !== undefined && k !== 'dog') continue;
    consider(d.id, 'dog', d.x, DOG_POINT_Y, d.z);
  }

  if (!best) return null;
  return { id: best.id, kind: best.kind, prompt: best.prompt };
}
