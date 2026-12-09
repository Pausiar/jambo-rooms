// Authoritative host simulation (plan §3.5). Pure JS: no DOM, no three.
//
// Session contract: buildSnapshot() and buildWelcome(pid) return the raw
// message fields (the session wraps them). Sim events are {e, ...fields}
// objects passed to onEvent callbacks as (ev, toPid|null).
import { CFG } from '../config.js';
import { createWorld } from '../world/mapgen.js';
import { mulberry32 } from '../util/rng.js';
import { clamp, dist2D, normalize, forwardFromYawPitch } from '../util/math.js';
import { EV, MSG, r2 } from '../net/protocol.js';
import { createDirector } from './director.js';
import { createProjectileSystem } from './projectiles.js';
import * as clockMod from './entities/clock.js';
import * as chaserMod from './entities/chaser.js';
import * as inkMod from './entities/inkThrower.js';
import * as dogMod from './entities/dog.js';

const keyOf = (pt) => `${pt.x},${pt.z}`;

export class HostSim {
  // entityModules: optional partial registry {clock, chaser, ink, dog} that
  // overrides the real entity modules (used by tests).
  constructor({
    seed = 0,
    cfg = CFG,
    now = () => performance.now(),
    rng = null,
    entityModules = null,
  } = {}) {
    this.cfg = cfg;
    this.now = now;
    this.seed = seed >>> 0;
    this.rng = rng ?? mulberry32((this.seed ^ 0x9e37) >>> 0);
    this.modules = { clock: clockMod, chaser: chaserMod, ink: inkMod, dog: dogMod, ...(entityModules ?? {}) };

    this.world = createWorld(this.seed, cfg);
    this._spawnPts = this.world.spawnPointsAroundOrigin(cfg.MAX_PLAYERS);

    this.state = 'lobby';
    this.players = new Map();
    this.ents = new Map();
    this.decals = [];
    this.poops = [];
    this.hostPid = null;
    this.startedAt = 0;
    this.tick = 0;

    this._idSeq = 0;
    this._listeners = [];
    this._inkByCable = new Map(); // cableId -> ink ent id
    this._cableCool = new Map(); // cableId -> untilMs

    const sim = this;
    this.ctx = {
      cfg,
      rng: this.rng,
      get world() {
        return sim.world;
      },
      now: () => sim.now(),
      get players() {
        return sim.players;
      },
      alivePlayers: () => [...sim.players.values()].filter((p) => p.alive),
      nearestAlive(x, z) {
        let best = null;
        for (const p of sim.players.values()) {
          if (!p.alive) continue;
          const d = dist2D(x, z, p.x, p.z);
          if (!best || d < best.dist) best = { p, dist: d };
        }
        return best;
      },
      emit: (ev, toPid = null) => sim.emit(ev, toPid),
      damage: (pid, amount, cause) => sim.damage(pid, amount, cause),
      kill: (pid, cause) => sim.kill(pid, cause),
      spawnEntity: (kind, params) => sim.spawnEntity(kind, params),
      newId: (prefix) => sim.newId(prefix),
      spawnProjectile: (p) => sim.proj.spawn(p),
      addDecal: (d) => sim.addDecal(d),
      addPoop: (x, z) => sim.addPoop(x, z),
      entsOfKind: (kind) => [...sim.ents.values()].filter((e) => e.kind === kind),
    };

    this.proj = createProjectileSystem(this.ctx);
    this.director = createDirector(this.ctx);
  }

  // ---- ids / events ----------------------------------------------------

  newId(prefix) {
    this._idSeq += 1;
    return `${prefix}${this._idSeq}`;
  }

  emit(ev, toPid = null) {
    for (const cb of [...this._listeners]) cb(ev, toPid);
  }

  onEvent(cb) {
    this._listeners.push(cb);
    return () => {
      this._listeners = this._listeners.filter((x) => x !== cb);
    };
  }

  // ---- players ---------------------------------------------------------

  _pickSpawn(taken) {
    for (const pt of this._spawnPts) if (!taken.has(keyOf(pt))) return { x: pt.x, z: pt.z };
    const pt = this._spawnPts[taken.size % this._spawnPts.length];
    return { x: pt.x, z: pt.z };
  }

  _pickColor() {
    const used = new Set([...this.players.values()].map((p) => p.color));
    const cols = this.cfg.PLAYER_COLORS;
    return cols.find((c) => !used.has(c)) ?? cols[this.players.size % cols.length];
  }

  addPlayer(id, name) {
    id = String(id);
    const existing = this.players.get(id);
    if (existing) return existing;
    if (this.players.size >= this.cfg.MAX_PLAYERS) return null;
    const taken = new Set([...this.players.values()].map((p) => keyOf(p.spawn)));
    const spawn = this._pickSpawn(taken);
    const now = this.now();
    const p = {
      id,
      name: String(name ?? 'Jugador').slice(0, 16),
      color: this._pickColor(),
      x: spawn.x,
      z: spawn.z,
      yaw: 0,
      pitch: 0,
      hp: this.cfg.MAX_HP,
      alive: this.state === 'playing',
      item: null,
      spawn,
      lastPos: { x: spawn.x, z: spawn.z, t: now },
      combo: { target: null, count: 0 },
      lastInteractAt: -Infinity,
      deathAt: 0,
      cause: null,
    };
    this.players.set(id, p);
    if (this.hostPid === null) this.hostPid = id;
    if (this.state === 'lobby') this._emitLobby();
    return p;
  }

  removePlayer(id) {
    id = String(id);
    if (!this.players.delete(id)) return;
    if (id === this.hostPid) this.hostPid = this.players.keys().next().value ?? null;
    if (this.state === 'lobby') this._emitLobby();
  }

  // Lobby roster broadcast (plan §4): sent on join/leave while in the lobby.
  _emitLobby() {
    this.emit({
      e: EV.LOBBY,
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color })),
    });
  }

  // ---- round control ---------------------------------------------------

  _setSeed(newSeed) {
    const seed = newSeed >>> 0;
    if (seed === this.seed) return;
    this.seed = seed;
    this.world = createWorld(seed, this.cfg);
    this._spawnPts = this.world.spawnPointsAroundOrigin(this.cfg.MAX_PLAYERS);
  }

  startRound(newSeed) {
    if (newSeed !== undefined && newSeed !== null) this._setSeed(newSeed);

    this.ents.clear();
    this._inkByCable.clear();
    this._cableCool.clear();
    this.proj.clear();
    this.decals = [];
    this.poops = [];
    this.director.reset();

    this.startedAt = this.now();
    this.state = 'playing';

    const spawns = {};
    const taken = new Set();
    for (const p of this.players.values()) {
      const s = this._pickSpawn(taken);
      taken.add(keyOf(s));
      p.spawn = s;
      p.x = s.x;
      p.z = s.z;
      p.yaw = 0;
      p.pitch = 0;
      p.hp = this.cfg.MAX_HP;
      p.alive = true;
      p.item = null;
      p.lastPos = { x: s.x, z: s.z, t: this.startedAt };
      p.combo = { target: null, count: 0 };
      p.lastInteractAt = -Infinity;
      p.deathAt = 0;
      p.cause = null;
      spawns[p.id] = { x: s.x, z: s.z };
    }

    this.emit({ e: EV.ROUND_START, seed: this.seed, startedAt: this.startedAt, spawns });
  }

  _newSeed() {
    return Math.floor(this.rng() * 4294967296) >>> 0;
  }

  // ---- messages from clients -------------------------------------------

  handleMessage(pid, msg) {
    pid = String(pid);
    const p = this.players.get(pid);
    if (!p || !msg) return;
    switch (msg.t) {
      case MSG.INPUT:
        this._onInput(p, msg);
        return;
      case MSG.INTERACT:
        this._onInteract(p, msg.target);
        return;
      case MSG.THROW:
        this._onThrow(p, msg);
        return;
      case MSG.START:
        if (pid === this.hostPid && this.state === 'lobby') this.startRound();
        return;
      case MSG.RESTART:
        if (pid === this.hostPid && this.state === 'over') this.startRound(this._newSeed());
        return;
      default:
        return;
    }
  }

  _onInput(p, msg) {
    if (this.state !== 'playing' || !p.alive) return;
    const now = this.now();
    p.yaw = msg.yaw;
    p.pitch = clamp(msg.pitch, -this.cfg.PITCH_LIMIT, this.cfg.PITCH_LIMIT);

    const dtMs = now - p.lastPos.t;
    const maxD = (this.cfg.RUN_SPEED * dtMs) / 1000 * 1.5 + 0.5;
    const moved = dist2D(p.x, p.z, msg.x, msg.z);
    if (moved > maxD || this.world.isSolidAt(msg.x, msg.z)) {
      // Rejected: keep the last accepted position and tell the client.
      this.emit({ e: EV.SET_POS, x: r2(p.x), z: r2(p.z) }, p.id);
      return;
    }
    p.x = msg.x;
    p.z = msg.z;
    p.lastPos = { x: p.x, z: p.z, t: now };
  }

  _onInteract(p, target) {
    if (this.state !== 'playing' || !p.alive || typeof target !== 'string') return;
    if (target.startsWith('cb_')) {
      this._onCable(p, target);
      return;
    }
    const ent = this.ents.get(target);
    if (!ent || ent.kind !== 'dog') return;
    const cfg = this.cfg;
    const now = this.now();
    if (dist2D(p.x, p.z, ent.x, ent.z) > cfg.INTERACT_RANGE + 1) return;
    if (now - p.lastInteractAt < cfg.DOG.INTERACT_COOLDOWN_MS) return;
    p.lastInteractAt = now;

    this.modules.dog?.onInteract?.(ent, p.id, this.ctx);

    if (p.combo.target === ent.id) p.combo.count += 1;
    else p.combo = { target: ent.id, count: 1 };
    if (p.combo.count >= cfg.DOG.COMBO) {
      p.combo.count = 0;
      if (!p.item) {
        p.item = 'cushion';
        this.emit({ e: EV.ITEM_GIVEN, pid: p.id, item: 'cushion' });
      }
    }
  }

  _onCable(p, id) {
    const cfg = this.cfg;
    const cable = this.world.getCableById(id);
    if (!cable) return;
    const now = this.now();
    if (dist2D(p.x, p.z, cable.x, cable.z) > cfg.INTERACT_RANGE + 1) return;
    if (now < (this._cableCool.get(id) ?? -Infinity)) return;
    this._cableCool.set(id, now + cfg.CABLE.COOLDOWN_MS);

    this.emit({ e: EV.CABLE_PULLED, cableId: id });
    p.combo = { target: id, count: 1 };

    const existing = this._inkByCable.get(id);
    const hasInk = existing !== undefined && this.ents.has(existing);
    if (this.rng() < cfg.INK.SPAWN_CHANCE && !hasInk) {
      const spot = this.world.findSpawnPoint(this.rng, cable.x, cable.z, cfg.INK.SPAWN_MIN, cfg.INK.SPAWN_MAX, {
        requireLOSFrom: cable,
      });
      if (spot) this.spawnEntity('ink', { x: spot.x, z: spot.z, cableId: id, targetPid: p.id });
    }
  }

  _onThrow(p, msg) {
    if (this.state !== 'playing' || !p.alive || p.item !== 'cushion') return;
    const eyeY = this.cfg.EYE_H;
    let ox = msg.o.x;
    let oy = msg.o.y;
    let oz = msg.o.z;
    const ex = ox - p.x;
    const ey = oy - eyeY;
    const ez = oz - p.z;
    const len = Math.hypot(ex, ey, ez);
    if (len > 1) {
      ox = p.x + ex / len;
      oy = eyeY + ey / len;
      oz = p.z + ez / len;
    }
    let d = normalize(msg.d);
    if (d.x === 0 && d.y === 0 && d.z === 0) d = forwardFromYawPitch(p.yaw, p.pitch);

    const S = this.cfg.CUSHION.SPEED;
    p.item = null;
    this.proj.spawn({
      kind: 'cushion',
      x: ox,
      y: oy,
      z: oz,
      vx: d.x * S,
      vy: d.y * S + 1,
      vz: d.z * S,
      ownerId: p.id,
    });
  }

  // ---- damage / death -------------------------------------------------

  damage(pid, amount, cause) {
    const p = this.players.get(pid);
    if (!p || !p.alive || !(amount > 0)) return;
    p.hp = Math.max(0, p.hp - amount);
    this.emit({ e: EV.DAMAGE, pid: p.id, hp: p.hp, amount, cause });
    if (p.hp <= 0) this.kill(p.id, cause);
  }

  kill(pid, cause) {
    const p = this.players.get(pid);
    if (!p || !p.alive) return;
    p.alive = false;
    p.hp = 0;
    p.deathAt = this.now();
    p.cause = cause;
    this.emit({ e: EV.DEATH, pid: p.id, cause });
  }

  // ---- entities / decals / poops --------------------------------------

  spawnEntity(kind, params = {}) {
    const mod = this.modules[kind];
    if (!mod || typeof mod.create !== 'function') return null;
    const id = this.newId('e');
    const ent = mod.create(id, params, this.ctx);
    if (!ent) return null;
    ent.id = id;
    if (!ent.kind) ent.kind = kind;
    this.ents.set(id, ent);
    if (kind === 'ink' && params.cableId) this._inkByCable.set(params.cableId, id);
    return ent;
  }

  _removeEnt(id) {
    if (!this.ents.delete(id)) return;
    for (const [cableId, entId] of this._inkByCable) {
      if (entId === id) this._inkByCable.delete(cableId);
    }
  }

  _snapEnt(e) {
    const mod = this.modules[e.kind];
    const s = mod?.toSnap
      ? mod.toSnap(e)
      : { id: e.id, k: e.kind, x: e.x, y: e.y, z: e.z, ry: e.ry, s: e.s };
    return { ...s, x: r2(s.x), y: r2(s.y ?? 0), z: r2(s.z), ry: r2(s.ry ?? 0) };
  }

  addDecal(d) {
    this.decals.push(d);
    while (this.decals.length > this.cfg.INK.MAX_DECALS) this.decals.shift();
  }

  addPoop(x, z) {
    const poop = { id: this.newId('o'), x: r2(x), z: r2(z) };
    this.poops.push(poop);
    while (this.poops.length > this.cfg.DOG.POOP_MAX) this.poops.shift();
    this.emit({ e: EV.POOP, id: poop.id, x: poop.x, z: poop.z });
  }

  // ---- tick -----------------------------------------------------------

  step(dt) {
    if (this.state !== 'playing') return;
    this.tick += 1;
    this.director.update(dt);

    for (const ent of [...this.ents.values()]) {
      const mod = this.modules[ent.kind];
      const keep = mod?.update ? mod.update(ent, dt, this.ctx) !== false : true;
      if (!keep) this._removeEnt(ent.id);
    }

    this.proj.step(dt);

    const list = [...this.players.values()];
    if (list.length > 0 && list.every((p) => !p.alive)) {
      this.state = 'over';
      this.emit({ e: EV.GAME_OVER, survivalMs: Math.round(this.now() - this.startedAt) });
    }
  }

  // ---- snapshots ------------------------------------------------------

  buildSnapshot() {
    const now = this.now();
    return {
      tick: this.tick,
      time: r2(now),
      elapsed: this.state === 'playing' ? Math.round(now - this.startedAt) : 0,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        x: r2(p.x),
        z: r2(p.z),
        yaw: r2(p.yaw),
        pitch: r2(p.pitch),
        hp: p.hp,
        alive: p.alive,
        item: p.item,
      })),
      ents: [...this.ents.values()].map((e) => this._snapEnt(e)),
      projs: this.proj.toSnap(),
    };
  }

  buildWelcome(pid) {
    const p = this.players.get(String(pid));
    return {
      you: String(pid),
      hostPlayerId: this.hostPid,
      seed: this.seed,
      state: this.state,
      startedAt: this.startedAt,
      hostNow: r2(this.now()),
      spawn: p ? { x: r2(p.spawn.x), z: r2(p.spawn.z) } : { x: 0, z: 0 },
      players: [...this.players.values()].map((q) => ({
        id: q.id,
        name: q.name,
        color: q.color,
        hp: q.hp,
        alive: q.alive,
        item: q.item,
      })),
      decals: this.decals.map((d) => ({ ...d })),
      poops: this.poops.map((q) => ({ ...q })),
    };
  }

  // ---- debug hooks (solo/test) ----------------------------------------

  debugSpawn(kind, x, z) {
    return this.spawnEntity(kind, { x, z, ry: 0 });
  }

  debugGiveItem(pid, item) {
    const p = this.players.get(String(pid));
    if (!p) return;
    p.item = item ?? null;
    if (item) this.emit({ e: EV.ITEM_GIVEN, pid: p.id, item });
  }

  debugDamage(pid, n) {
    this.damage(String(pid), n, 'debug');
  }
}
