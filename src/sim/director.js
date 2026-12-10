// Spawn/despawn scheduling for clocks, dogs, chasers, feet, wall characters,
// rabbits, vending machines and bread (plan §3.5, PLAN2 B.6, RABBIT.md, PLAN3 B.4). Pure JS.
// The director only decides *when* and *where* to spawn; the entity modules
// own their own lifetime (they return false from update to despawn).
import { forwardFromYawPitch, dist2D } from '../util/math.js';

const CLOCK_AVOID_R = 15;   // plan: other clocks are avoided within 15 m
const DOG_NEAR_M = 40;      // plan: no new dog if one is within 40 m of a player
const DOG_CHECK_MS = 2000;  // plan: dog check every 2 s
const VEND_WALLCHAR_AVOID_R = 4; // PLAN3 B.4: vendings keep 4 m from wall characters, and vice versa

// ctx: SimContext (see hostSim.js). Everything is read through ctx at call time.
export function createDirector(ctx) {
  const cfg = ctx.cfg;
  let elapsedMs = 0;
  let clockAcc = 0;
  let dogAcc = 0;
  let nextChaserAt = 0;
  let footNextAt = 0;
  let footActive = false;
  let preacherNextAt = 0;
  let preacherActive = false;
  let valeNextAt = 0;
  let valeActive = false;
  let wallAcc = 0;
  let rabbitAcc = 0;
  let vendAcc = 0;
  let breadAcc = 0;
  let radaAcc = 0;
  let monsterAcc = 0;
  let torchAcc = 0;
  let pickleAcc = 0;
  let gerardNextAt = 0;
  let gerardActive = false;
  // La Llosa accumulators.
  let lDogAcc = 0;
  let lRabbitAcc = 0;
  let motoAcc = 0;
  let fuetAcc = 0;
  let lockerAcc = 0;

  function reset() {
    elapsedMs = 0;
    clockAcc = 0;
    dogAcc = 0;
    nextChaserAt = cfg.CHASER.FIRST_SPAWN_MS;
    footNextAt = cfg.FOOT.FIRST_MS;
    footActive = false;
    preacherNextAt = cfg.PREACHER.FIRST_MS;
    preacherActive = false;
    valeNextAt = cfg.VALE.FIRST_MS;
    valeActive = false;
    wallAcc = 0;
    rabbitAcc = 0;
    vendAcc = 0;
    breadAcc = 0;
    radaAcc = 0;
    monsterAcc = 0;
    torchAcc = 0;
    pickleAcc = 0;
    gerardNextAt = cfg.GERARD?.FIRST_MS ?? 50000;
    gerardActive = false;
    lDogAcc = 0;
    lRabbitAcc = 0;
    motoAcc = 0;
    fuetAcc = 0;
    lockerAcc = 0;
    anchors.clear();
    travelCoolMs = 0;
  }

  // Only entities near a living player count against the caps, so walking far
  // away from old spawns lets new things appear around you.
  const NEAR_M = cfg.SPAWN_NEAR_M ?? 70;
  function nearOf(kind) {
    const list = ctx.entsOfKind(kind);
    if (list.length === 0) return list;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return list;
    return list.filter((e) => alive.some((p) => dist2D(e.x, e.z, p.x, p.z) <= NEAR_M));
  }

  // Travel trigger: when a living player gets TRAVEL_M away from their anchor, run
  // one extra round of the cheap spawn checks (each still honours caps/chances).
  const anchors = new Map();
  let travelCoolMs = 0;
  function travelRound(dtMs) {
    travelCoolMs = Math.max(0, travelCoolMs - dtMs);
    const TRAVEL_M = cfg.SPAWN_TRAVEL_M ?? 35;
    let moved = false;
    for (const p of ctx.alivePlayers()) {
      const a = anchors.get(p.id);
      if (!a) { anchors.set(p.id, { x: p.x, z: p.z }); continue; }
      if (dist2D(a.x, a.z, p.x, p.z) >= TRAVEL_M) { a.x = p.x; a.z = p.z; moved = true; }
    }
    if (!moved || travelCoolMs > 0) return;
    travelCoolMs = 4000;
    spawnClock();
    spawnDog();
    spawnWallchar();
    spawnVending();
    spawnBread();
    spawnLocker();
    spawnRada();
    spawnMonster();
    spawnTorch();
    spawnRabbit();
  }

  const randBetween = (a, b) => a + ctx.rng() * (b - a);
  const pickIndex = (n) => Math.min(n - 1, Math.floor(ctx.rng() * n));
  // Yaw such that (sin ry, cos ry) points from (fx,fz) toward (tx,tz).
  const faceYaw = (fx, fz, tx, tz) => Math.atan2(tx - fx, tz - fz);

  function spawnClock() {
    const clocks = nearOf('clock');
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
    const dogs = nearOf('dog');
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

  // The preacher follows the same one-at-a-time schedule as the foot.
  function spawnPreacher() {
    const P = cfg.PREACHER;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return false;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, P.SPAWN_MIN, P.SPAWN_MAX);
    if (!spot) return false;
    const ent = ctx.spawnEntity('preacher', {
      x: spot.x,
      z: spot.z,
      ry: faceYaw(spot.x, spot.z, p.x, p.z),
      targetPid: p.id,
    });
    return ent !== null;
  }

  function updatePreacher() {
    const P = cfg.PREACHER;
    if (ctx.entsOfKind('preacher').length > 0) {
      preacherActive = true;
      return;
    }
    if (preacherActive) {
      preacherActive = false;
      preacherNextAt = elapsedMs + P.INTERVAL_MS;
    }
    if (elapsedMs >= preacherNextAt) {
      if (spawnPreacher()) preacherActive = true;
      else preacherNextAt = elapsedMs + P.RETRY_MS;
    }
  }

  function spawnVale() {
    const V = cfg.VALE;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return false;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, V.SPAWN_MIN, V.SPAWN_MAX);
    if (!spot) return false;
    const ent = ctx.spawnEntity('vale', {
      x: spot.x,
      z: spot.z,
      ry: faceYaw(spot.x, spot.z, p.x, p.z),
      targetPid: p.id,
    });
    return ent !== null;
  }

  function updateVale() {
    const V = cfg.VALE;
    if (ctx.entsOfKind('vale').length > 0) {
      valeActive = true;
      return;
    }
    if (valeActive) {
      valeActive = false;
      valeNextAt = elapsedMs + V.INTERVAL_MS;
    }
    if (elapsedMs >= valeNextAt) {
      if (spawnVale()) valeActive = true;
      else valeNextAt = elapsedMs + V.RETRY_MS;
    }
  }

  function spawnWallchar() {
    const W = cfg.WALLCHAR;
    const wallchars = nearOf('wallchar');
    if (wallchars.length >= W.MAX) return;
    if (ctx.rng() >= W.SPAWN_CHANCE) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const avoid = [
      ...wallchars.map((w) => ({ x: w.x, z: w.z, r: W.AVOID_R })),
      ...ctx.entsOfKind('vending').map((v) => ({ x: v.x, z: v.z, r: VEND_WALLCHAR_AVOID_R })),
    ];
    const spot = ctx.world.findWallSpot?.(ctx.rng, p.x, p.z, W.SPAWN_MIN, W.SPAWN_MAX, { avoid });
    if (!spot) return;
    ctx.spawnEntity('wallchar', { x: spot.x, z: spot.z, nx: spot.nx, nz: spot.nz });
  }

  // Vending machine on a wall. Cap and chance checks come before any other rng
  // draw, so a full level draws nothing (PLAN3 B.4).
  function spawnVending() {
    const V = cfg.VENDING;
    const vendings = nearOf('vending');
    if (vendings.length >= V.MAX) return;
    if (ctx.rng() >= V.SPAWN_CHANCE) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const avoid = [
      ...vendings.map((v) => ({ x: v.x, z: v.z, r: V.AVOID_R })),
      ...ctx.entsOfKind('wallchar').map((w) => ({ x: w.x, z: w.z, r: VEND_WALLCHAR_AVOID_R })),
    ];
    const spot = ctx.world.findWallSpot(ctx.rng, p.x, p.z, V.SPAWN_MIN, V.SPAWN_MAX, { avoid });
    if (!spot) return;
    ctx.spawnEntity('vending', { x: spot.x, z: spot.z, nx: spot.nx, nz: spot.nz });
  }

  // Bread on the floor, at most one per check. Cap check before any rng draw.
  function spawnBread() {
    const B = cfg.BREAD;
    const breads = nearOf('bread');
    if (breads.length >= B.MAX) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const avoid = breads.map((b) => ({ x: b.x, z: b.z, r: B.AVOID_R }));
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, B.SPAWN_MIN, B.SPAWN_MAX, { avoid });
    if (!spot) return;
    ctx.spawnEntity('bread', { x: spot.x, z: spot.z, ry: ctx.rng() * Math.PI * 2 });
  }

  // Radar pickup: at most MAX at once, cap check before any rng draw.
  function spawnRada() {
    const R = cfg.RADA;
    if (nearOf('rada').length >= R.MAX) return;
    if (ctx.rng() >= R.SPAWN_CHANCE) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, R.SPAWN_MIN, R.SPAWN_MAX);
    if (spot) ctx.spawnEntity('rada', { x: spot.x, z: spot.z, ry: ctx.rng() * Math.PI * 2, v: ctx.rng() < 0.5 ? 'players' : 'pieces' });
  }

  // Flashlight pickup: common. Cap check before any rng draw.
  function spawnTorch() {
    const T = cfg.TORCH;
    if (nearOf('torch').length >= T.MAX) return;
    if (ctx.rng() >= T.SPAWN_CHANCE) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, T.SPAWN_MIN, T.SPAWN_MAX);
    if (spot) ctx.spawnEntity('torch', { x: spot.x, z: spot.z, ry: ctx.rng() * Math.PI * 2 });
  }

  // Radioactive pickle jar: rare, one at a time. Cap check before any rng draw.
  function spawnPickle() {
    const K = cfg.PEPINILLOS;
    if (!K || !ctx.hasModule?.('pepinillos')) return;
    if (nearOf('pepinillos').length >= K.MAX) return;
    if (ctx.rng() >= K.SPAWN_CHANCE) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, K.SPAWN_MIN, K.SPAWN_MAX);
    if (spot) ctx.spawnEntity('pepinillos', { x: spot.x, z: spot.z, ry: ctx.rng() * Math.PI * 2 });
  }

  // Gerard the trumpet player: one at a time, 15 s on stage, COOLDOWN_MS between appearances.
  function updateGerard() {
    const G = cfg.GERARD;
    if (!G || !ctx.hasModule?.('gerard')) return;
    if (ctx.entsOfKind('gerard').length > 0) {
      gerardActive = true;
      return;
    }
    if (gerardActive) {
      gerardActive = false;
      gerardNextAt = elapsedMs + G.COOLDOWN_MS;
    }
    if (elapsedMs < gerardNextAt) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, G.SPAWN_MIN, G.SPAWN_MAX);
    if (!spot) {
      gerardNextAt = elapsedMs + 2000;
      return;
    }
    ctx.spawnEntity('gerard', { x: spot.x, z: spot.z, ry: faceYaw(spot.x, spot.z, p.x, p.z), targetPid: p.id });
  }

  // ---- La Llosa (runs with ctx.dim === 'llosa') ----
  function spawnMoto() {
    const M = cfg.MOTO;
    if (!M || !ctx.hasModule?.('moto')) return;
    if (nearOf('moto').length >= M.MAX) return;
    if (ctx.rng() >= M.SPAWN_CHANCE) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, M.SPAWN_MIN, M.SPAWN_MAX);
    if (spot) ctx.spawnEntity('moto', { x: spot.x, z: spot.z, ry: faceYaw(spot.x, spot.z, p.x, p.z), targetPid: p.id });
  }

  function spawnFuet() {
    const B = cfg.FUET;
    if (!B || !ctx.hasModule?.('fuet')) return;
    const fuets = nearOf('fuet');
    if (fuets.length >= B.MAX) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const avoid = fuets.map((b) => ({ x: b.x, z: b.z, r: B.AVOID_R }));
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, B.SPAWN_MIN, B.SPAWN_MAX, { avoid });
    if (spot) ctx.spawnEntity('fuet', { x: spot.x, z: spot.z, ry: ctx.rng() * Math.PI * 2 });
  }

  function updateLlosa(dt) {
    if (ctx.alivePlayers().length === 0) return;
    const dtMs = dt * 1000;
    lDogAcc += dtMs;
    lRabbitAcc += dtMs;
    motoAcc += dtMs;
    fuetAcc += dtMs;
    if (lDogAcc >= DOG_CHECK_MS) {
      lDogAcc -= DOG_CHECK_MS;
      spawnDog();
    }
    if (lRabbitAcc >= cfg.RABBIT.SPAWN_INTERVAL_MS) {
      lRabbitAcc -= cfg.RABBIT.SPAWN_INTERVAL_MS;
      spawnRabbit();
    }
    if (cfg.MOTO && motoAcc >= cfg.MOTO.CHECK_MS) {
      motoAcc -= cfg.MOTO.CHECK_MS;
      spawnMoto();
    }
    if (cfg.FUET && fuetAcc >= cfg.FUET.CHECK_MS) {
      fuetAcc -= cfg.FUET.CHECK_MS;
      spawnFuet();
    }
    pickleAcc += dtMs;
    if (cfg.PEPINILLOS && pickleAcc >= cfg.PEPINILLOS.CHECK_MS) {
      pickleAcc -= cfg.PEPINILLOS.CHECK_MS;
      spawnPickle();
    }
  }

  // Monster Mango Loco pickup. Likelier while somebody is down. Cap check before any rng draw.
  function spawnMonster() {
    const M = cfg.MONSTER;
    if (nearOf('monster').length >= M.MAX) return;
    const anyDead = [...ctx.players.values()].some((q) => !q.alive);
    if (ctx.rng() >= (anyDead ? M.SPAWN_CHANCE_DEAD : M.SPAWN_CHANCE)) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const spot = ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, M.SPAWN_MIN, M.SPAWN_MAX);
    if (spot) ctx.spawnEntity('monster', { x: spot.x, z: spot.z, ry: ctx.rng() * Math.PI * 2 });
  }

  // Locker (hiding spot) on a wall. Cap and chance first, like vending.
  function spawnLocker() {
    const L = cfg.LOCKER;
    const lockers = nearOf('locker');
    if (lockers.length >= L.MAX) return;
    if (ctx.rng() >= L.SPAWN_CHANCE) return;
    const alive = ctx.alivePlayers();
    if (alive.length === 0) return;
    const p = alive[pickIndex(alive.length)];
    const avoid = [
      ...lockers.map((l) => ({ x: l.x, z: l.z, r: L.AVOID_R })),
      ...ctx.entsOfKind('vending').map((v) => ({ x: v.x, z: v.z, r: VEND_WALLCHAR_AVOID_R })),
      ...ctx.entsOfKind('wallchar').map((w) => ({ x: w.x, z: w.z, r: VEND_WALLCHAR_AVOID_R })),
    ];
    const spot = ctx.world.findWallSpot(ctx.rng, p.x, p.z, L.SPAWN_MIN, L.SPAWN_MAX, { avoid });
    if (spot) ctx.spawnEntity('locker', { x: spot.x, z: spot.z, nx: spot.nx, nz: spot.nz });
  }

  function spawnRabbit() {
    const R = cfg.RABBIT;
    if (nearOf('rabbit').length >= R.MAX) return;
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
    vendAcc += dtMs;
    breadAcc += dtMs;
    radaAcc += dtMs;
    monsterAcc += dtMs;
    torchAcc += dtMs;
    lockerAcc += dtMs;
    travelRound(dtMs);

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
    updatePreacher();
    updateGerard();
    updateVale();
    if (wallAcc >= cfg.WALLCHAR.CHECK_MS) {
      wallAcc -= cfg.WALLCHAR.CHECK_MS;
      spawnWallchar();
    }
    if (rabbitAcc >= cfg.RABBIT.SPAWN_INTERVAL_MS) {
      rabbitAcc -= cfg.RABBIT.SPAWN_INTERVAL_MS;
      spawnRabbit();
    }
    if (vendAcc >= cfg.VENDING.CHECK_MS) {
      vendAcc -= cfg.VENDING.CHECK_MS;
      spawnVending();
    }
    if (lockerAcc >= cfg.LOCKER.CHECK_MS) {
      lockerAcc -= cfg.LOCKER.CHECK_MS;
      spawnLocker();
    }
    if (cfg.PEPINILLOS) {
      pickleAcc += dtMs;
      if (pickleAcc >= cfg.PEPINILLOS.CHECK_MS) {
        pickleAcc -= cfg.PEPINILLOS.CHECK_MS;
        spawnPickle();
      }
    }
    if (torchAcc >= cfg.TORCH.CHECK_MS) {
      torchAcc -= cfg.TORCH.CHECK_MS;
      spawnTorch();
    }
    if (monsterAcc >= cfg.MONSTER.CHECK_MS) {
      monsterAcc -= cfg.MONSTER.CHECK_MS;
      spawnMonster();
    }
    if (radaAcc >= cfg.RADA.CHECK_MS) {
      radaAcc -= cfg.RADA.CHECK_MS;
      spawnRada();
    }
    if (breadAcc >= cfg.BREAD.CHECK_MS) {
      breadAcc -= cfg.BREAD.CHECK_MS;
      spawnBread();
    }
  }

  reset();
  return { update, updateLlosa, reset };
}
