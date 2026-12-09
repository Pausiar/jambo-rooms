export class Emitter {
  constructor() {
    this._handlers = new Map();
  }

  on(type, cb) {
    let set = this._handlers.get(type);
    if (!set) {
      set = new Set();
      this._handlers.set(type, set);
    }
    set.add(cb);
    return () => this.off(type, cb);
  }

  off(type, cb) {
    const set = this._handlers.get(type);
    if (set) set.delete(cb);
  }

  emit(type, data) {
    const set = this._handlers.get(type);
    if (!set) return;
    for (const cb of [...set]) cb(data);
  }
}
