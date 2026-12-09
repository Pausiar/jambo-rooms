// Spawn/despawn scheduling for clocks, dogs and chasers (plan §3.5). Pure JS.
// The director only decides *when* and *where* to spawn; the entity modules
// own their own lifetime (they return false from update to despawn).
import { forwardFromYawPitch, dist2D } from '../util/math.js';

const CLOCK_AVOID_R = 15;   // plan: other clocks are avoided within 15 m
const DOG_NEAR_M = 40;      // plan: no new dog if one is within 40 m of a player
const DOG_CHECK_MS = 2000;  // plan: dog check every 2 s

// ctx: SimContext (see hostSim.js). Everything is read through ctx at call time.
export function createDirector(ctx) {
  const cfg = ctx.cfg;
  let elapsedMs = 0;
  let clockAcc = 0;
  let dogAcc = 0;
  let nextChaserAt = 0;

  function reset() {
    elapsedMs = 0;
    clockAcc = 0;
    dogAcc = 0;
    nextChaserAt = cfg.CHASER.FIRST_SPAWN_MS;
  }

  const randBetween = (a, b) => a + ctx.rng() * (b - a);
  const pickIndex = (n) => Math.min(n - 1, Math.floor(ctx.rng() * n));
  // Yaw such that (sin ry, cos ry) points from (fx,fz) toward (tx,tz).
  const faceYaw = (fx, fz, tx, tz) => Math.atan2(tx - fx, tz - fz);

  function spawnClock() {
    const clocks = ctx.entsOfKind('clock');
    if (clocks.length >= cfg.CLOCK.MAX) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const f = forwardFromYawPitch(p.yaw, p.pitch);
    const avoid = clocks.map((c) => ({ x: c.x, z: c.z, r: CLOCK_AVOID_R }));
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, cfg.CLOCK.SPAWN_MIN, cfg.CLOCK.SPAWN_MAX, {
      behindDir: { x: f.x, z: f.z },
      avoid,
    });
    if (!spot) return;
    ctx.spawnEntity('clock', { x: spot.x, z: spot.z, ry: faceYaw(spot.x, spot.z, p.x, p.z) });
  }

  function spawnDog() {
    const dogs = ctx.entsOfKind('dog');
    if (dogs.length >= cfg.DOG.MAX) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    // Start at a random alive player and take the first one with no dog nearby.
    const start = pickIndex(alive.length);
    for (let i = 0; i < alive.length; i++) {
      const p = alive[(start + i) % alive.length];
      if (dogs.some((d) => dist2D(d.x, d.z, p.x, p.z) <= DOG_NEAR_M)) continue;
      const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, cfg.DOG.SPAWN_MIN, cfg.DOG.SPAWN_MAX);
      if (spot) ctx.spawnEntity('dog', { x: spot.x, z: spot.z, ry: ctx.rng() * Math.PI * 2 });
      return;
    }
  }

  function spawnChaser() {
    if (ctx.entsOfKind('chaser').length >= cfg.CHASER.MAX) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, cfg.CHASER.SPAWN_MIN, cfg.CHASER.SPAWN_MAX);
    if (spot) ctx.spawnEntity('chaser', { x: spot.x, z: spot.z, ry: faceYaw(spot.x, spot.z, p.x, p.z) });
  }

  function update(dt) {
    const dtMs = dt * 1000;
    elapsedMs += dtMs;
    clockAcc += dtMs;
    dogAcc += dtMs;

    if (clockAcc >= cfg.CLOCK.SPAWN_INTERVAL_MS) {
      clockAcc -= cfg.CLOCK.SPAWN_INTERVAL_MS;
      spawnClock();
    }
    if (dogAcc >= DOG_CHECK_MS) {
      dogAcc -= DOG_CHECK_MS;
      spawnDog();
    }
    if (elapsedMs >= nextChaserAt) {
      // The schedule keeps rolling even when the count is at MAX.
      nextChaserAt = elapsedMs + randBetween(cfg.CHASER.INTERVAL_MIN_MS, cfg.CHASER.INTERVAL_MAX_MS);
      spawnChaser();
    }
  }

  reset();
  return { update, reset };
}
