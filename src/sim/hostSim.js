// STUB (P0): replaced by T7. Member names follow plan §3.5.
import { CFG } from '../config.js';

export class HostSim {
  constructor({ seed = 0, cfg = CFG, now = () => performance.now(), rng = null } = {}) {
    this.seed = seed;
    this.cfg = cfg;
    this.now = now;
    this.rng = rng;
    this.state = 'lobby';
    this.world = null;
    this.players = new Map();
    this.ents = new Map();
    this.proj = null;
    this.decals = [];
    this.poops = [];
    this._listeners = [];
  }

  addPlayer(id, name) {
    return null;
  }

  removePlayer(id) {}

  handleMessage(pid, msg) {}

  startRound(newSeed) {}

  step(dt) {}

  buildSnapshot() {
    return { tick: 0, time: 0, elapsed: 0, players: [], ents: [], projs: [] };
  }

  buildWelcome(pid) {
    return null;
  }

  onEvent(cb) {
    this._listeners.push(cb);
    return () => {};
  }

  debugSpawn(kind, x, z) {}

  debugGiveItem(pid, item) {}

  debugDamage(pid, n) {}
}
