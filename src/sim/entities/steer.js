// Shared steering for NPC entities (PLAN2 B.3). Same logic as the chaser:
// straight movement when there is line of sight and the target is near, otherwise
// A* waypoints re-planned every repathMs. Path state lives on the entity as
// `_path` / `_repathT`, so each entity keeps its own route.
import { dist2D } from '../../util/math.js';
import { findPath } from '../../world/pathfind.js';

const WAYPOINT_R = 0.5;
const LOS_Y_DEFAULT = 1;
const STRAIGHT_DIST_DEFAULT = 25;

// Moves `ent` one step toward (tx, tz). opts: {speed, radius, repathMs, maxNodes,
// straightDist=25, losY=1}. Returns true when the entity actually moved.
export function steerToward(ent, tx, tz, dt, ctx, opts = {}) {
  const ms = dt * 1000;
  const speed = opts.speed;
  const radius = opts.radius;
  const repathMs = opts.repathMs ?? 500;
  const maxNodes = opts.maxNodes ?? 3000;
  const straightDist = opts.straightDist ?? STRAIGHT_DIST_DEFAULT;
  const losY = opts.losY ?? LOS_Y_DEFAULT;

  let dir;
  const d = dist2D(ent.x, ent.z, tx, tz);
  if (d < straightDist && ctx.world.lineOfSight(ent.x, losY, ent.z, tx, losY, tz)) {
    ent._path = null;
    dir = { dx: tx - ent.x, dz: tz - ent.z };
  } else {
    ent._repathT = (ent._repathT ?? 0) - ms;
    if (!ent._path || ent._repathT <= 0) {
      ent._path = findPath(ctx.world, ent.x, ent.z, tx, tz, maxNodes);
      ent._repathT = repathMs;
    }
    if (ent._path) {
      while (ent._path.length > 0 && dist2D(ent.x, ent.z, ent._path[0].x, ent._path[0].z) < WAYPOINT_R) {
        ent._path.shift();
      }
    }
    dir = ent._path && ent._path.length > 0
      ? { dx: ent._path[0].x - ent.x, dz: ent._path[0].z - ent.z }
      : { dx: tx - ent.x, dz: tz - ent.z }; // no path: move straight, the slide handles walls
  }

  const len = Math.hypot(dir.dx, dir.dz);
  if (len < 1e-9) return false;
  const ux = dir.dx / len;
  const uz = dir.dz / len;
  const step = speed * dt;
  const p = ctx.world.moveCircle(ent.x, ent.z, ux * step, uz * step, radius);
  const moved = Math.hypot(p.x - ent.x, p.z - ent.z) > 1e-9;
  ent.x = p.x;
  ent.z = p.z;
  // Yaw 0 looks toward -Z, so forward = (-sin(ry), -cos(ry)).
  ent.ry = Math.atan2(-ux, -uz);
  return moved;
}
