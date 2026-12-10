// T2: per-entity audio for chasers (looping helicopter, periodic godzilla roars) and the ambient hum.
// sync(ents, listener, dt) is called once per frame; dt is in seconds. `ents` may be a Map or an array.
import { CFG } from '../config.js';

const ROAR_MIN_S = 6;
const ROAR_MAX_S = 12;

const rand = (a, b) => a + Math.random() * (b - a);

export function createEntityAudio(audio, cfg = CFG) {
  void cfg; // accepted per plan §3.6; the timing constants used here are fixed by the plan
  const chasers = new Map(); // id -> { loop: handle, roarIn: seconds }
  const preachers = new Map(); // id -> loop handle (voice follows the walking entity)
  let ambient = null;
  let ambientWanted = false;

  // Handles from audio.play() are no-ops until the buffer is loaded (handle.real === false),
  // so anything not yet real is retried on the next frame.
  function ensureAmbient() {
    if (!ambientWanted) return;
    if (!ambient || !ambient.real) ambient = audio.play('hum', { loop: true, volume: 0.15 });
  }

  return {
    sync(ents, listener, dt) {
      void listener; // listener is set on the audio manager by the caller
      const step = Number.isFinite(dt) ? dt : 0;
      const seen = new Set();
      const list = ents instanceof Map ? ents.values() : ents || [];

      for (const ent of list) {
        if (!ent || ent.k !== 'chaser') continue;
        seen.add(ent.id);
        const pos = { x: ent.x, y: ent.y, z: ent.z };
        let e = chasers.get(ent.id);
        if (!e) {
          e = { loop: null, roarIn: rand(ROAR_MIN_S, ROAR_MAX_S) };
          chasers.set(ent.id, e);
        }
        if (!e.loop || !e.loop.real) {
          e.loop = audio.play('helicopter', { pos, loop: true, refDistance: 6, maxDistance: 80 });
        } else {
          e.loop.setPosition(pos.x, pos.y, pos.z);
        }
        e.roarIn -= step;
        if (e.roarIn <= 0) {
          audio.play('godzilla', { pos, refDistance: 6, maxDistance: 80 });
          e.roarIn = rand(ROAR_MIN_S, ROAR_MAX_S);
        }
      }

      // Preacher: the khutba loops from the entity's current position while it walks.
      const seenP = new Set();
      const list2 = ents instanceof Map ? ents.values() : ents || [];
      for (const ent of list2) {
        if (!ent || ent.k !== 'preacher' || ent.s === 'leave') continue;
        seenP.add(ent.id);
        let h = preachers.get(ent.id);
        if (!h || !h.real) {
          h = audio.play('profeta', { pos: { x: ent.x, y: 1, z: ent.z }, loop: true, refDistance: 6, maxDistance: 80 });
          preachers.set(ent.id, h);
        } else {
          h.setPosition(ent.x, 1, ent.z);
        }
      }
      for (const [id, h] of preachers) {
        if (!seenP.has(id)) {
          if (h) h.stop();
          preachers.delete(id);
        }
      }

      // Chasers that left the list: stop their loops.
      for (const [id, e] of chasers) {
        if (!seen.has(id)) {
          if (e.loop) e.loop.stop();
          chasers.delete(id);
        }
      }

      ensureAmbient();
    },

    startAmbient() {
      ambientWanted = true;
      ensureAmbient();
    },

    stopAll() {
      ambientWanted = false;
      if (ambient) ambient.stop();
      ambient = null;
      for (const e of chasers.values()) {
        if (e.loop) e.loop.stop();
      }
      chasers.clear();
      for (const h of preachers.values()) if (h) h.stop();
      preachers.clear();
    },
  };
}
