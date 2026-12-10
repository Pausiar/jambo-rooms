// Ballistic projectiles (plan §3.5): gravity in short substeps, world raycasts
// and player hit tests. Pen hits leave ink decals; cushion hits explode.
// Pure JS: no DOM, no three.
import { EV, r2 } from '../net/protocol.js';
import { dist2D } from '../util/math.js';

// Entry parameter s in [0,1] at which the segment A + s*D first touches the
// player's vertical cylinder (radius R, 0 < y < H), or null if it never does.
function segmentPlayerEntry(ox, oy, oz, dx, dy, dz, px, pz, R, H) {
  const wx = ox - px;
  const wz = oz - pz;
  const a = dx * dx + dz * dz;
  const c = wx * wx + wz * wz - R * R;
  let lo;
  let hi;
  if (a < 1e-12) {
    if (c > 0) return null;
    lo = 0;
    hi = 1;
  } else {
    const b = 2 * (wx * dx + wz * dz);
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    lo = (-b - sq) / (2 * a);
    hi = (-b + sq) / (2 * a);
  }
  // Vertical slab 0 < y < H as an interval of s.
  let ylo;
  let yhi;
  if (Math.abs(dy) < 1e-12) {
    if (!(oy > 0 && oy < H)) return null;
    ylo = 0;
    yhi = 1;
  } else {
    const s0 = (0 - oy) / dy;
    const s1 = (H - oy) / dy;
    ylo = Math.min(s0, s1);
    yhi = Math.max(s0, s1);
  }
  const sIn = Math.max(lo, ylo, 0);
  const sOut = Math.min(hi, yhi, 1);
  if (sIn > sOut) return null;
  return sIn;
}

export function createProjectileSystem(ctx) {
  const cfg = ctx.cfg;
  const G = cfg.GRAVITY;
  const HIT_R = cfg.PLAYER_HIT_RADIUS;
  const HIT_H = cfg.PLAYER_HEIGHT;
  const SUB = cfg.PROJ.SUBSTEP_M;
  const LIFE = cfg.PROJ.MAX_LIFE_MS;
  const GRACE = cfg.PROJ.OWNER_GRACE_MS;
  const CHASER_R = cfg.CHASER.HIT_RADIUS;
  const CHASER_H = cfg.CHASER.HIT_HEIGHT;

  const list = new Map(); // id -> projectile

  function spawn(p) {
    const proj = {
      id: ctx.newId('p'),
      kind: p.kind,
      x: p.x,
      y: p.y,
      z: p.z,
      vx: p.vx,
      vy: p.vy,
      vz: p.vz,
      ownerId: p.ownerId ?? null,
      born: ctx.now(),
      age: 0, // ms of flight, accumulated from dt
    };
    list.set(proj.id, proj);
    return proj;
  }

  // Cushion AoE: damage and/or knockback for alive players within AOE_RADIUS,
  // and a kill for chasers within AOE_RADIUS + the chaser's hit radius.
  function explode(x, z, ownerId) {
    const R = cfg.CUSHION.AOE_RADIUS;
    for (const p of ctx.alivePlayers()) {
      if (p.hidden) continue;
      const d = dist2D(x, z, p.x, p.z);
      if (d > R) continue;
      if (cfg.CUSHION.AOE_DAMAGE > 0) ctx.damage(p.id, cfg.CUSHION.AOE_DAMAGE, 'cushion');
      if (cfg.CUSHION.AOE_KNOCKBACK > 0) {
        const dirX = d > 1e-6 ? (p.x - x) / d : 0;
        const dirZ = d > 1e-6 ? (p.z - z) / d : 0;
        const mag = cfg.CUSHION.AOE_KNOCKBACK * (1 - d / R);
        ctx.emit({ e: EV.IMPULSE, vx: r2(dirX * mag), vz: r2(dirZ * mag) }, p.id);
      }
    }
    const reach = R + cfg.CHASER.HIT_RADIUS;
    for (const c of ctx.entsOfKind('chaser')) {
      if (c.s === 'leave') continue;
      if (dist2D(x, z, c.x, c.z) > reach) continue;
      ctx.killEntity(c.id, { cause: 'cushion', by: ownerId });
    }
  }

  function onHit(proj, hit, ox, oy, oz, dx, dy, dz) {
    if (proj.kind === 'pen') {
      const src = hit.player
        ? { x: hit.player.x, y: 0, z: hit.player.z, nx: 0, ny: 1, nz: 0 }
        : hit.wall;
      const decal = {
        id: ctx.newId('d'),
        x: r2(src.x),
        y: r2(src.y),
        z: r2(src.z),
        nx: src.nx,
        ny: src.ny,
        nz: src.nz,
      };
      ctx.addDecal(decal);
      ctx.emit({ e: EV.INK_SPLAT, ...decal });
      if (hit.player) {
        ctx.damage(hit.player.id, cfg.INK.DAMAGE, 'ink');
        ctx.emit({ e: EV.INK_HIT, pid: hit.player.id }, hit.player.id);
      }
    } else if (proj.kind === 'cushion') {
      const pt = hit.wall
        ? { x: hit.wall.x, y: hit.wall.y, z: hit.wall.z }
        : { x: ox + dx * hit.s, y: oy + dy * hit.s, z: oz + dz * hit.s };
      ctx.emit({ e: EV.EXPLOSION, x: r2(pt.x), y: r2(pt.y), z: r2(pt.z) });
      if (hit.chaser) ctx.killEntity(hit.chaser.id, { cause: 'cushion', by: proj.ownerId });
      explode(pt.x, pt.z, proj.ownerId);
    }
    // Other kinds are simply removed on impact.
  }

  // Tests one substep segment. Returns true when the projectile was consumed.
  function resolveSegment(proj, ox, oy, oz, dx, dy, dz, L) {
    const wall = ctx.world.raycast(ox, oy, oz, dx, dy, dz, L);
    let best = null;
    if (wall.hit) best = { t: wall.dist, player: null, chaser: null, s: 0, wall };
    for (const p of ctx.players.values()) {
      if (!p.alive) continue;
      if (p.id === proj.ownerId && proj.age < GRACE) continue;
      const s = segmentPlayerEntry(ox, oy, oz, dx, dy, dz, p.x, p.z, HIT_R, HIT_H);
      if (s === null) continue;
      const t = s * L;
      if (!best || t < best.t) best = { t, player: p, chaser: null, s, wall: null };
    }
    // Only cushions hit chasers; pens pass through them.
    if (proj.kind === 'cushion') {
      for (const c of ctx.entsOfKind('chaser')) {
        if (c.s === 'leave') continue;
        const s = segmentPlayerEntry(ox, oy, oz, dx, dy, dz, c.x, c.z, CHASER_R, CHASER_H);
        if (s === null) continue;
        const t = s * L;
        if (!best || t < best.t) best = { t, player: null, chaser: c, s, wall: null };
      }
    }
    if (!best) return false;
    onHit(proj, best, ox, oy, oz, dx, dy, dz);
    list.delete(proj.id);
    return true;
  }

  function step(dt) {
    if (!(dt > 0)) return;
    const dtMs = dt * 1000;
    for (const proj of [...list.values()]) {
      proj.age += dtMs;
      if (proj.age > LIFE) {
        list.delete(proj.id);
        continue;
      }
      const speed = Math.hypot(proj.vx, proj.vy, proj.vz);
      const n = Math.max(1, Math.ceil((speed * dt) / SUB));
      const h = dt / n;
      for (let i = 0; i < n; i++) {
        proj.vy -= G * h;
        const ox = proj.x;
        const oy = proj.y;
        const oz = proj.z;
        const dx = proj.vx * h;
        const dy = proj.vy * h;
        const dz = proj.vz * h;
        const L = Math.hypot(dx, dy, dz);
        if (L > 0 && resolveSegment(proj, ox, oy, oz, dx, dy, dz, L)) break;
        proj.x = ox + dx;
        proj.y = oy + dy;
        proj.z = oz + dz;
        if (proj.y < -1) break;
      }
      if (!list.has(proj.id)) continue;
      if (proj.y < -1) list.delete(proj.id);
    }
  }

  function toSnap() {
    return [...list.values()].map((p) => ({ id: p.id, k: p.kind, x: r2(p.x), y: r2(p.y), z: r2(p.z) }));
  }

  function clear() {
    list.clear();
  }

  return { spawn, step, toSnap, clear };
}
