// Spawn/despawn scheduling for clocks, dogs, chasers, feet, wall characters and
// rabbits (plan §3.5, PLAN2 B.6, RABBIT.md). Pure JS.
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
  let footNextAt = 0;
  let footActive = false;
  let wallAcc = 0;
  let rabbitAcc = 0;

  function reset() {
    elapsedMs = 0;
    clockAcc = 0;
    dogAcc = 0;
    nextChaserAt = cfg.CHASER.FIRST_SPAWN_MS;
    footNextAt = cfg.FOOT.FIRST_MS;
    footActive = false;
    wallAcc = 0;
    rabbitAcc = 0;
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

  // Returns true when a foot was spawned.
  function spawnFoot() {
    const F = cfg.FOOT;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return false;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, F.SPAWN_MIN, F.SPAWN_MAX);
    if (!spot) return false;
    const ent = ctx.spawnEntity('foot', {
      x: spot.x,
      z: spot.z,
      ry: faceYaw(spot.x, spot.z, p.x, p.z),
      targetPid: p.id,
    });
    return ent !== null;
  }

  // At most one foot at a time. The next one comes INTERVAL_MS after the last
  // one is gone; with no spawn point it retries every RETRY_MS.
  function updateFoot() {
    const F = cfg.FOOT;
    if (ctx.entsOfKind('foot').length > 0) {
      footActive = true;
      return;
    }
    if (footActive) {
      footActive = false;
      footNextAt = elapsedMs + F.INTERVAL_MS;
    }
    if (elapsedMs >= footNextAt) {
      if (spawnFoot()) footActive = true;
      else footNextAt = elapsedMs + F.RETRY_MS;
    }
  }

  function spawnWallchar() {
    const W = cfg.WALLCHAR;
    const wallchars = ctx.entsOfKind('wallchar');
    if (wallchars.length >= W.MAX) return;
    if (ctx.rng() >= W.SPAWN_CHANCE) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const avoid = wallchars.map((w) => ({ x: w.x, z: w.z, r: W.AVOID_R }));
    const spot = ctx.world.findWallSpot?.(ctx.rng, p.x, p.z, W.SPAWN_MIN, W.SPAWN_MAX, { avoid });
    if (!spot) return;
    ctx.spawnEntity('wallchar', { x: spot.x, z: spot.z, nx: spot.nx, nz: spot.nz });
  }

  function spawnRabbit() {
    const R = cfg.RABBIT;
    if (ctx.entsOfKind('rabbit').length >= R.MAX) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, R.SPAWN_MIN, R.SPAWN_MAX);
    if (spot) ctx.spawnEntity('rabbit', { x: spot.x, z: spot.z, ry: faceYaw(spot.x, spot.z, p.x, p.z) });
  }

  function update(dt) {
    const dtMs = dt * 1000;
    elapsedMs += dtMs;
    clockAcc += dtMs;
    dogAcc += dtMs;
    wallAcc += dtMs;
    rabbitAcc += dtMs;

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
    updateFoot();
    if (wallAcc >= cfg.WALLCHAR.CHECK_MS) {
      wallAcc -= cfg.WALLCHAR.CHECK_MS;
      spawnWallchar();
    }
    if (rabbitAcc >= cfg.RABBIT.SPAWN_INTERVAL_MS) {
      rabbitAcc -= cfg.RABBIT.SPAWN_INTERVAL_MS;
      spawnRabbit();
    }
  }

  reset();
  return { update, reset };
}
