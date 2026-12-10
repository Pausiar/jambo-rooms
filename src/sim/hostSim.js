// Authoritative host simulation (plan §3.5). Pure JS: no DOM, no three.
//
// Session contract: buildSnapshot() and buildWelcome(pid) return the raw
// message fields (the session wraps them). Sim events are {e, ...fields}
// objects passed to onEvent callbacks as (ev, toPid|null).
import { CFG } from '../config.js';
import { createWorld } from '../world/mapgen.js';
import { computePieces, piecesNear } from '../world/pieces.js';
import { mulberry32 } from '../util/rng.js';
import { clamp, dist2D, normalize, forwardFromYawPitch } from '../util/math.js';
import { EV, MSG, r2, sanitizeChat } from '../net/protocol.js';
import { createDirector } from './director.js';
import * as levels from './levels.js';
import { createLlosaWorld } from '../world/llosaWorld.js';
import { createProjectileSystem } from './projectiles.js';
import * as clockMod from './entities/clock.js';
import * as chaserMod from './entities/chaser.js';
import * as inkMod from './entities/inkThrower.js';
import * as dogMod from './entities/dog.js';
import * as footMod from './entities/nutellaFoot.js';
import * as preacherMod from './entities/preacher.js';
import * as valeMod from './entities/vale.js';
import * as radaMod from './entities/rada.js';
import * as monsterMod from './entities/monster.js';
import * as torchMod from './entities/torch.js';
import * as jaumeMod from './entities/jaume.js';
import * as gerardMod from './entities/gerard.js';
import * as motoMod from './entities/moto.js';
import * as fuetMod from './entities/fuet.js';
import * as pepinillosMod from './entities/pepinillos.js';
import * as lockerMod from './entities/locker.js';
import * as wallMod from './entities/wallChar.js';
import * as bondMod from './entities/bond.js';
import * as rabbitMod from './entities/rabbit.js';
import * as vendingMod from './entities/vending.js';
import * as breadMod from './entities/bread.js';

const keyOf = (pt) => `${pt.x},${pt.z}`;

export class HostSim {
  // entityModules: optional partial registry (keyed by kind) that overrides the
  // real entity modules (used by tests).
  constructor({
    seed = 0,
    cfg = CFG,
    now = () => performance.now(),
    rng = null,
    entityModules = null,
    llosaFactory = (c) => createLlosaWorld(c),
  } = {}) {
    this.cfg = cfg;
    this.now = now;
    this.seed = seed >>> 0;
    this.rng = rng ?? mulberry32((this.seed ^ 0x9e37) >>> 0);
    this.modules = {
      clock: clockMod,
      chaser: chaserMod,
      ink: inkMod,
      dog: dogMod,
      foot: footMod,
      preacher: preacherMod,
      vale: valeMod,
      rada: radaMod,
      monster: monsterMod,
      torch: torchMod,
      jaume: jaumeMod,
      gerard: gerardMod,
      moto: motoMod,
      fuet: fuetMod,
      pepinillos: pepinillosMod,
      locker: lockerMod,
      wallchar: wallMod,
      bond: bondMod,
      rabbit: rabbitMod,
      vending: vendingMod,
      bread: breadMod,
      ...(entityModules ?? {}),
    };

    this._llosaFactory = llosaFactory;
    this._llosa = null;
    this._ctxDim = 'rooms';
    this._leverPulled = false;
    this._certTaken = false;
    this._jaumeReadyAt = 0;
    this._lastLaughChat = -Infinity;
    this.world = createWorld(this.seed, cfg);
    this._spawnPts = this.world.spawnPointsAroundOrigin(cfg.MAX_PLAYERS);
    this.pieces = computePieces(this.world, cfg);

    this.state = 'lobby';
    this.players = new Map();
    this.ents = new Map();
    this.decals = [];
    this.poops = [];
    this.collected = new Map(); // piece idx -> {pid, name, at}; team-shared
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
        return sim.worldOf(sim._ctxDim);
      },
      get dim() {
        return sim._ctxDim;
      },
      get state() {
        return sim.state;
      },
      now: () => sim.now(),
      get players() {
        return sim.players;
      },
      alivePlayers: () => [...sim.players.values()].filter((p) => p.alive && p.dim === sim._ctxDim),
      nearestAlive(x, z) {
        let best = null;
        for (const p of sim.players.values()) {
          if (!p.alive || p.hidden || p.dim !== sim._ctxDim) continue; // hidden players cannot be targeted
          const d = dist2D(x, z, p.x, p.z);
          if (!best || d < best.dist) best = { p, dist: d };
        }
        return best;
      },
      emit: (ev, toPid = null) => sim.emit(ev, toPid),
      damage: (pid, amount, cause) => sim.damage(pid, amount, cause),
      kill: (pid, cause) => sim.kill(pid, cause),
      applyBuff: (pid, kind, ms, mult) => sim.applyBuff(pid, kind, ms, mult),
      heal: (pid, amount, cause) => sim.heal(pid, amount, cause),
      giveRada: (pid, ms, v) => sim.giveRada(pid, ms, v),
      hide: (pid, lockerId, x, z) => sim.hidePlayer(pid, lockerId, x, z),
      unhide: (pid) => sim.unhidePlayer(pid),
      collectPiece: (pid) => sim.collectRandomPiece(pid),
      killEntity: (id, opts) => sim.killEntity(id, opts),
      getEnt: (id) => sim.ents.get(id) ?? null,
      spawnEntity: (kind, params) => sim.spawnEntity(kind, params),
      newId: (prefix) => sim.newId(prefix),
      spawnProjectile: (p) => sim.proj.spawn(p),
      addDecal: (d) => sim.addDecal(d),
      addPoop: (x, z) => sim.addPoop(x, z),
      entsOfKind: (kind) => [...sim.ents.values()].filter((e) => e.kind === kind && (e.dim ?? 'rooms') === sim._ctxDim),
      hasModule: (k) => !!sim.modules[k],
      sendToLlosa: (pid) => levels.wrapPlayer(sim, pid),
      startPickle: (pid) => levels.startPickle(sim, pid),
    };

    this.proj = createProjectileSystem(this.ctx);
    this.director = createDirector(this.ctx);
  }

  // ---- dimensions --------------------------------------------------------

  get llosaWorld() {
    if (!this._llosa && this._llosaFactory) this._llosa = this._llosaFactory(this.cfg);
    return this._llosa;
  }

  worldOf(dim) {
    return dim === 'llosa' && this.llosaWorld ? this.llosaWorld : this.world;
  }

  // Runs fn with the sim context pointed at a dimension (entities see only that dimension).
  _withDim(dim, fn) {
    const prev = this._ctxDim;
    this._ctxDim = dim;
    try {
      return fn();
    } finally {
      this._ctxDim = prev;
    }
  }

  // ---- ids / events ----------------------------------------------------

  newId(prefix) {
    this._idSeq += 1;
    return `${prefix}${this._idSeq}`;
  }

  emit(ev, toPid = null) {
    if (ev.e === EV.VEIL_HIT) {
      const q = this.players.get(String(ev.pid));
      if (q) q.veilUntil = this.now() + this.cfg.PREACHER.OVERLAY_MS;
    }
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

  _pickFace() {
    const n = this.cfg.FACE_COUNT ?? 8;
    const used = new Map();
    for (const p of this.players.values()) used.set(p.face, (used.get(p.face) ?? 0) + 1);
    let best = 0;
    let bestN = Infinity;
    for (let i = 0; i < n; i++) {
      const c = used.get(i) ?? 0;
      if (c < bestN) { best = i; bestN = c; }
    }
    return best;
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
      face: this._pickFace(),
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
      lastChatAt: -Infinity,
      deathAt: 0,
      cause: null,
      buff: null, // {kind, until, mult} or null
      veilUntil: 0, // black veil on the player until this time (ms)
      radaUntil: 0, // carrying a player radar until this time (ms)
      radapUntil: 0, // carrying a piece radar until this time (ms)
      hidden: null, // locker id while hidden inside a locker
      hideReadyAt: 0,
      points: 0, // earned by pulling cables, spent on vending-machine fanta
      torch: false, // owns a flashlight
      torchOn: false,
      monster: false, // carrying a Monster Mango Loco (revives a fallen teammate)
      stats: { pieces: 0, revives: 0, deaths: 0, firstDeathMs: null, hides: 0 },
    };
    levels.initPlayerLevels(p);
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
    this.pieces = computePieces(this.world, this.cfg);
  }

  startRound(newSeed) {
    if (newSeed !== undefined && newSeed !== null) this._setSeed(newSeed);

    this.ents.clear();
    this._leverPulled = false;
    this._certTaken = false;
    this._jaumeReadyAt = 0;
    this._inkByCable.clear();
    this._cableCool.clear();
    this.proj.clear();
    this.decals = [];
    this.poops = [];
    this.collected = new Map();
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
      p.buff = null;
      p.veilUntil = 0;
      p.radaUntil = 0;
      p.radapUntil = 0;
      p.hidden = null;
      p.hideReadyAt = 0;
      p.monster = false;
      levels.initPlayerLevels(p);
      p.points = 0;
      p.torch = false;
      p.torchOn = false;
      p.stats = { pieces: 0, revives: 0, deaths: 0, firstDeathMs: null, hides: 0 };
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
      case MSG.CHAT:
        this._onChat(p, msg.text);
        return;
      case MSG.LAUGH:
        levels.onLaugh(this, p);
        return;
      case MSG.START:
        if (pid === this.hostPid && this.state === 'lobby') this.startRound();
        return;
      case MSG.RESTART:
        if (pid === this.hostPid && (this.state === 'over' || this.state === 'won')) {
          this.startRound(this._newSeed());
        }
        return;
      default:
        return;
    }
  }

  _onInput(p, msg) {
    if (this.state !== 'playing' || !p.alive) return;
    p.torchOn = !!p.torch && msg.tl === 1;
    if (p.wrapUntil) {
      p.yaw = msg.yaw; // wrapped in a cable: frozen
      return;
    }
    if (p.hidden) {
      // Hidden in a locker: frozen. Only the view direction updates.
      p.yaw = msg.yaw;
      return;
    }
    const now = this.now();
    p.yaw = msg.yaw;
    p.pitch = clamp(msg.pitch, -this.cfg.PITCH_LIMIT, this.cfg.PITCH_LIMIT);

    const dtMs = now - p.lastPos.t;
    const maxD = (this.cfg.RUN_SPEED * this._speedMult(p, now) * dtMs) / 1000 * 1.5 + 0.5;
    const moved = dist2D(p.x, p.z, msg.x, msg.z);
    if (moved > maxD || this.worldOf(p.dim).isSolidAt(msg.x, msg.z)) {
      // Rejected: keep the last accepted position and tell the client.
      this.emit({ e: EV.SET_POS, x: r2(p.x), z: r2(p.z) }, p.id);
      return;
    }
    p.x = msg.x;
    p.z = msg.z;
    p.lastPos = { x: p.x, z: p.z, t: now };
  }

  // Chat: any state, dead players included. Sanitized on both ends; at most one
  // accepted message per MIN_INTERVAL_MS per player (dropped ones do not reset it).
  _onChat(p, text) {
    const t = sanitizeChat(text, this.cfg.CHAT.MAX_LEN);
    if (!t) return;
    const now = this.now();
    if (now - p.lastChatAt < this.cfg.CHAT.MIN_INTERVAL_MS) return;
    p.lastChatAt = now;
    if (t.trim() === '67' && now - this._lastLaughChat >= 2000) {
      this._lastLaughChat = now;
      this.emit({ e: 'sfx', name: '67', x: r2(p.x), y: 1.5, z: r2(p.z) }, null);
    }
    this.emit({ e: EV.CHAT, pid: p.id, name: p.name, color: p.color, text: t });
  }

  _onInteract(p, target) {
    if (this.state !== 'playing' || !p.alive || typeof target !== 'string') return;
    if (target === 'lever') {
      levels.pullLever(this, p);
      return;
    }
    if (target === 'cert') {
      levels.takeCertificate(this, p);
      return;
    }
    if (p.wrapUntil) return;
    if (target.startsWith('cb_')) {
      if (p.dim === 'rooms') this._onCable(p, target);
      return;
    }
    if (target.startsWith('rv_')) {
      this._onRevive(p, target.slice(3));
      return;
    }
    if (target.startsWith('pc_')) {
      this._onPiece(p, target);
      return;
    }
    const ent = this.ents.get(target);
    if (!ent) return;
    if ((ent.dim ?? 'rooms') !== p.dim) return;
    switch (ent.kind) {
      case 'dog':
        this._onDog(p, ent);
        return;
      case 'wallchar':
        this._onWallchar(p, ent);
        return;
      case 'rabbit':
        this._onRabbit(p, ent);
        return;
      case 'vending':
        this._onVending(p, ent);
        return;
      case 'bread':
        this._onBread(p, ent);
        return;
      case 'locker':
        if (dist2D(p.x, p.z, ent.x + ent.nx * 0.5, ent.z + ent.nz * 0.5) <= this.cfg.INTERACT_RANGE + this.cfg.LOCKER.INTERACT_SLACK) {
          this.modules.locker?.onInteract?.(ent, p.id, this.ctx);
        }
        return;
      case 'fuet':
      case 'pepinillos':
        if (dist2D(p.x, p.z, ent.x, ent.z) <= this.cfg.INTERACT_RANGE + 1.5) {
          this.modules[ent.kind]?.onInteract?.(ent, p.id, this.ctx);
        }
        return;
      case 'torch':
        if (dist2D(p.x, p.z, ent.x, ent.z) <= this.cfg.INTERACT_RANGE + this.cfg.TORCH.INTERACT_SLACK + 0.5) {
          this.modules.torch?.onInteract?.(ent, p.id, this.ctx);
        }
        return;
      case 'monster':
        if (dist2D(p.x, p.z, ent.x, ent.z) <= this.cfg.INTERACT_RANGE + this.cfg.MONSTER.INTERACT_SLACK + 0.5) {
          this.modules.monster?.onInteract?.(ent, p.id, this.ctx);
        }
        return;
      case 'rada':
        if (dist2D(p.x, p.z, ent.x, ent.z) <= this.cfg.INTERACT_RANGE + this.cfg.RADA.INTERACT_SLACK + 0.5) {
          this.modules.rada?.onInteract?.(ent, p.id, this.ctx);
        }
        return;
      case 'clock':
        if (dist2D(p.x, p.z, ent.x, ent.z) <= this.cfg.INTERACT_RANGE + this.cfg.CLOCK.INTERACT_SLACK) {
          this.modules.clock?.onInteract?.(ent, p.id, this.ctx);
        }
        return;
      default:
        return;
    }
  }

  // Vending shares the dog interact cooldown; the module enforces its own cooldown.
  _onVending(p, ent) {
    const cfg = this.cfg;
    const now = this.now();
    if (dist2D(p.x, p.z, ent.x, ent.z) > cfg.INTERACT_RANGE + cfg.VENDING.INTERACT_SLACK) return;
    if (now - p.lastInteractAt < cfg.DOG.INTERACT_COOLDOWN_MS) return;
    p.lastInteractAt = now;
    this.modules.vending?.onInteract?.(ent, p.id, this.ctx);
  }

  // Bread has no host-side cooldown; the module decides (hp check, one eat).
  _onBread(p, ent) {
    const cfg = this.cfg;
    if (dist2D(p.x, p.z, ent.x, ent.z) > cfg.INTERACT_RANGE + cfg.BREAD.INTERACT_SLACK) return;
    this.modules.bread?.onInteract?.(ent, p.id, this.ctx);
  }

  // ---- buffs / healing (ctx.applyBuff, ctx.heal) -----------------------

  // Refreshes (does not stack) a timed speed buff. Broadcast to every peer;
  // only the owner's client applies the multiplier to its controller.
  applyBuff(pid, kind, ms, mult) {
    const p = this.players.get(String(pid));
    if (!p || !p.alive) return;
    p.buff = { kind, until: this.now() + ms, mult };
    this.emit({ e: EV.BUFF, pid: p.id, name: p.name, kind, ms, mult }, null);
  }

  heal(pid, amount, cause) {
    const p = this.players.get(String(pid));
    if (!p || !p.alive || !(amount > 0)) return;
    const before = p.hp;
    p.hp = Math.min(this.cfg.MAX_HP, p.hp + amount);
    const gained = p.hp - before;
    // At full HP nothing was healed: no event, so no false "se ha comido" feed line.
    if (gained <= 0) return;
    this.emit({ e: EV.HEAL, pid: p.id, name: p.name, hp: p.hp, amount: gained, cause }, null);
  }

  _speedMult(p, now) {
    return p.buff && now < p.buff.until + this.cfg.VENDING.BUFF_GRACE_MS ? p.buff.mult : 1;
  }

  // Debug (solo/test): the same buff a fanta gives.
  debugBuff(pid) {
    this.applyBuff(pid, 'fanta', this.cfg.VENDING.BUFF_MS, this.cfg.VENDING.SPEED_MULT);
  }

  _onPiece(p, target) {
    // 'pc_<idx>' is a first-ring piece; 'pc_<idx>_<rx>_<rz>' is a frontier copy.
    const idx = Number(target.split('_')[1]);
    let piece = Number.isInteger(idx) && target === 'pc_' + idx ? this.pieces[idx] : undefined;
    if (!piece && Number.isInteger(idx)) piece = piecesNear(this.world, p.x, p.z, this.cfg).find((q) => q.id === target);
    if (!piece) return;
    if (dist2D(p.x, p.z, piece.x, piece.z) > this.cfg.INTERACT_RANGE + 1) return;
    this._collectPiece(p, idx);
  }

  _onDog(p, ent) {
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

  _onWallchar(p, ent) {
    const cfg = this.cfg;
    const now = this.now();
    if (dist2D(p.x, p.z, ent.x, ent.z) > cfg.INTERACT_RANGE + cfg.WALLCHAR.INTERACT_SLACK) return;
    if (now - p.lastInteractAt < cfg.DOG.INTERACT_COOLDOWN_MS) return;
    p.lastInteractAt = now;

    this.modules.wallchar?.onInteract?.(ent, p.id, this.ctx);
    p.combo = { target: ent.id, count: 1 };
  }

  // The rabbit allows one activation per player; the entity module enforces that.
  _onRabbit(p, ent) {
    const cfg = this.cfg;
    if (dist2D(p.x, p.z, ent.x, ent.z) > cfg.INTERACT_RANGE + cfg.RABBIT.INTERACT_RANGE_BONUS) return;
    this.modules.rabbit?.onInteract?.(ent, p.id, this.ctx);
  }

  _onCable(p, id) {
    const cfg = this.cfg;
    const cable = this.world.getCableById(id);
    if (!cable) return;
    const now = this.now();
    if (dist2D(p.x, p.z, cable.x, cable.z) > cfg.INTERACT_RANGE + 1) return;
    if (now < (this._cableCool.get(id) ?? -Infinity)) return;
    this._cableCool.set(id, now + cfg.CABLE.COOLDOWN_MS);

    p.points = (p.points ?? 0) + cfg.POINTS.CABLE;
    this.emit({ e: EV.CABLE_PULLED, cableId: id });
    this.emit({ e: 'points', n: cfg.POINTS.CABLE, total: p.points }, p.id);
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

  // ---- hiding (lockers) -----------------------------------------------

  hidePlayer(pid, lockerId, x, z) {
    const p = this.players.get(String(pid));
    if (!p || !p.alive) return;
    p.hidden = lockerId;
    p.x = x;
    p.z = z;
    p.lastPos = { x, z, t: this.now() };
    p.stats.hides += 1;
    this.emit({ e: EV.HIDE, pid: p.id, locker: lockerId, x: r2(x), z: r2(z) });
  }

  unhidePlayer(pid) {
    const p = this.players.get(String(pid));
    if (!p || !p.hidden) return;
    p.hidden = null;
    p.hideReadyAt = this.now() + this.cfg.LOCKER.PLAYER_COOLDOWN_MS;
    p.lastPos = { x: p.x, z: p.z, t: this.now() };
    this.emit({ e: EV.UNHIDE, pid: p.id });
  }

  // ---- revive ---------------------------------------------------------

  // The carrier of a Monster revives a dead teammate lying within REVIVE_RANGE of them. The revived
  // player stands up where they fell with REVIVE_HP; the can is consumed.
  _onRevive(p, victimId) {
    if (this.state !== 'playing' || !p.alive || !p.monster) return;
    const v = this.players.get(String(victimId));
    if (!v || v.alive || v.id === p.id) return;
    const M = this.cfg.MONSTER;
    if (dist2D(p.x, p.z, v.x, v.z) > this.cfg.INTERACT_RANGE + M.REVIVE_RANGE) return;
    this._revive(p, v, false);
  }

  // Revives v with p's Monster. beside=true puts the revived player next to p.
  _revive(p, v, beside) {
    const M = this.cfg.MONSTER;
    const now = this.now();
    p.monster = false;
    p.stats.revives += 1;
    if (beside) {
      let spot = { x: p.x, z: p.z };
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + p.yaw;
        const x = p.x + Math.cos(a) * 1.2;
        const z = p.z + Math.sin(a) * 1.2;
        if (!this.world.isSolidAt(x, z)) { spot = { x, z }; break; }
      }
      v.x = spot.x;
      v.z = spot.z;
    }
    v.alive = true;
    v.hp = M.REVIVE_HP;
    v.deathAt = 0;
    v.cause = null;
    v.buff = null;
    v.veilUntil = 0;
    v.radaUntil = 0;
    v.radapUntil = 0;
    v.lastPos = { x: v.x, z: v.z, t: now };
    this.emit({ e: EV.REVIVE, pid: v.id, by: p.id, name: v.name, byName: p.name, x: r2(v.x), z: r2(v.z), hp: v.hp });
    this.emit({ e: 'sfx', name: 'monster', x: r2(v.x), y: 1, z: r2(v.z) }, null);
  }

  // A player holding a Monster drinks it as soon as a teammate is dead: a random
  // dead player reappears next to them.
  _autoDrinkMonster() {
    for (const p of this.players.values()) {
      if (!p.alive || !p.monster) continue;
      const dead = [...this.players.values()].filter((q) => !q.alive && q.id !== p.id);
      if (dead.length === 0) continue;
      const v = dead[Math.min(dead.length - 1, Math.floor(this.rng() * dead.length))];
      this._revive(p, v, true);
    }
  }

  // ---- radar ----------------------------------------------------------

  giveRada(pid, ms, v = 'players') {
    const p = this.players.get(String(pid));
    if (!p || !p.alive) return;
    if (v === 'pieces') p.radapUntil = this.now() + ms;
    else p.radaUntil = this.now() + ms;
    this.emit({ e: EV.RADA_TAKEN, pid: p.id, name: p.name, ms, v: v === 'pieces' ? 'pieces' : 'players' });
  }

  // ---- pieces ----------------------------------------------------------

  // Team piece for the clock: a random piece nobody has yet. Returns its idx or null.
  collectRandomPiece(pid) {
    const p = this.players.get(String(pid));
    if (!p) return null;
    const missing = [];
    for (let i = 0; i < this.pieces.length; i++) if (!this.collected.has(i)) missing.push(i);
    if (missing.length === 0) return null;
    const idx = missing[Math.min(missing.length - 1, Math.floor(this.rng() * missing.length))];
    return this._collectPiece(p, idx) ? idx : null;
  }

  // Team-shared collection. Idempotent per index; emits pieceCollected once.
  _collectPiece(p, idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.pieces.length) return false;
    if (this.collected.has(idx)) return false;
    this.collected.set(idx, { pid: p.id, name: p.name, at: this.now() });
    p.stats.pieces += 1;
    this.emit({
      e: EV.PIECE_COLLECTED,
      idx,
      pid: p.id,
      name: p.name,
      got: this.collected.size,
      total: this.pieces.length,
    });
    return true;
  }

  _autoPickup() {
    const R = this.cfg.PIECES.PICKUP_RADIUS;
    for (const p of this.players.values()) {
      if (!p.alive || p.dim !== 'rooms' || p.wrapUntil) continue;
      for (let idx = 0; idx < this.pieces.length; idx++) {
        const piece = this.pieces[idx];
        if (this.collected.has(idx)) continue;
        if (dist2D(p.x, p.z, piece.x, piece.z) <= R) this._collectPiece(p, idx);
      }
      for (const q of piecesNear(this.world, p.x, p.z, this.cfg)) {
        if (this.collected.has(q.idx)) continue;
        if (dist2D(p.x, p.z, q.x, q.z) <= R) this._collectPiece(p, q.idx);
      }
    }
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
    p.buff = null;
    p.veilUntil = 0;
    p.radaUntil = 0;
    p.radapUntil = 0;
    p.monster = false;
    p.torch = false;
    p.torchOn = false;
    p.hidden = null;
    levels.pickleFailed(this, p);
    p.stats.deaths += 1;
    if (p.stats.firstDeathMs === null) p.stats.firstDeathMs = Math.max(0, Math.round(p.deathAt - this.startedAt));
    this.emit({ e: EV.DEATH, pid: p.id, cause });
  }

  // Removes an entity and announces it. A dead chaser dismisses every 007 bond.
  // Returns false when the id is not (or no longer) an entity.
  killEntity(id, { cause, by = null } = {}) {
    const ent = this.ents.get(id);
    if (!ent) return false;
    this._removeEnt(id);
    this.emit({
      e: EV.ENT_DEATH,
      id,
      k: ent.kind,
      x: r2(ent.x),
      y: 0,
      z: r2(ent.z),
      cause,
      by,
      byName: by !== null ? (this.players.get(by)?.name ?? null) : null,
    });
    if (ent.kind === 'chaser') {
      for (const b of [...this.ents.values()]) {
        if (b.kind === 'bond') this.modules.bond?.dismiss?.(b);
      }
    }
    return true;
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
    ent.dim = params.dim ?? this._ctxDim;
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
    const out = { ...s, x: r2(s.x), y: r2(s.y ?? 0), z: r2(s.z), ry: r2(s.ry ?? 0) };
    if (e.dim === 'llosa') out.d = 1;
    return out;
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
    this._ctxDim = 'rooms';
    this.director.update(dt);
    this._withDim('llosa', () => this.director.updateLlosa?.(dt));
    levels.updateLevels(this, dt * 1000);

    for (const ent of [...this.ents.values()]) {
      // An entity may have been killed earlier in this loop (e.g. by a bond).
      if (!this.ents.has(ent.id)) continue;
      const mod = this.modules[ent.kind];
      this._ctxDim = ent.dim ?? 'rooms';
      const keep = mod?.update ? mod.update(ent, dt, this.ctx) !== false : true;
      this._ctxDim = 'rooms';
      if (!keep) this._removeEnt(ent.id);
    }

    this.proj.step(dt);
    this._autoPickup();
    this._autoDrinkMonster();

    if (this.pieces.length > 0 && this.collected.size >= this.pieces.length) {
      this.state = 'won';
      this.emit({
        e: EV.WIN,
        timeMs: Math.round(this.now() - this.startedAt),
        collected: [...this.collected.entries()].map(([idx, c]) => ({ idx, pid: c.pid, name: c.name })),
        scores: this.buildScores(),
      });
      return;
    }

    const list = [...this.players.values()];
    if (list.length > 0 && list.every((p) => !p.alive)) {
      this.state = 'over';
      this.emit({
        e: EV.GAME_OVER,
        survivalMs: Math.round(this.now() - this.startedAt),
        got: this.collected.size,
        scores: this.buildScores(),
      });
    }
  }

  // Final scoreboard, sorted by pieces, then revives, then fewer deaths.
  buildScores() {
    return [...this.players.values()]
      .map((q) => ({
        pid: q.id,
        name: q.name,
        color: q.color,
        pieces: q.stats.pieces,
        revives: q.stats.revives,
        deaths: q.stats.deaths,
        diedAtMs: q.stats.firstDeathMs,
        hides: q.stats.hides,
      }))
      .sort((a, b) => b.pieces - a.pieces || b.revives - a.revives || a.deaths - b.deaths);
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
        vl: now < p.veilUntil ? 1 : 0,
        mn: p.monster ? 1 : 0,
        tl: p.torch ? (p.torchOn ? 2 : 1) : 0,
        hd: p.hidden ? 1 : 0,
        pt: p.points,
        dm: p.dim === 'llosa' ? 1 : 0,
        wr: p.wrapUntil ? 1 : 0,
        lq: p.laughDue ? Math.max(0, Math.ceil((p.laughDue - now) / 1000)) : -1,
        pk: p.pickleUntil ? Math.max(0, Math.ceil((p.pickleUntil - now) / 1000)) : 0,
        fc: p.face,
      })),
      ents: [...this.ents.values()].map((e) => this._snapEnt(e)),
      projs: this.proj.toSnap(),
      rada: [...this.players.values()].filter((q) => q.alive && now < q.radaUntil).map((q) => q.id),
      radap: [...this.players.values()].filter((q) => q.alive && now < q.radapUntil).map((q) => q.id),
      got: [...this.collected.keys()],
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
      got: [...this.collected.keys()],
    };
  }

  // ---- debug hooks (solo/test) ----------------------------------------

  debugSpawn(kind, x, z, extra = {}) {
    return this.spawnEntity(kind, { x, z, ry: 0, ...extra });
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

  debugCollectAll(pid) {
    const p = this.players.get(String(pid));
    if (!p) return;
    for (let idx = 0; idx < this.pieces.length; idx++) this._collectPiece(p, idx);
  }

  debugVeil(pid) {
    const p = this.players.get(String(pid));
    if (p) this.emit({ e: EV.VEIL_HIT, pid: p.id }, p.id);
  }

  debugNutella(pid) {
    const p = this.players.get(String(pid));
    if (p) this.emit({ e: EV.NUTELLA_HIT, pid: p.id }, p.id);
  }
}
