// Rabbit "Se acabo el silencio" entity (docs/RABBIT.md). STUB: behaviour is not implemented yet.
// Snapshot kind 'rabbit', s: 'idle' (masked, waiting) | 'active' (unmasked, noises every 1-3 s
// for ACTIVE_MS, each noise is the existing sfx event {e:'sfx', name:'noises/noiseNN', x, y, z})
// | 'done' (masked again, leaving).
export const KIND = 'rabbit';

export function create(id, params = {}, ctx = null) {
  return {
    id,
    kind: KIND,
    x: params.x ?? 0,
    y: 0,
    z: params.z ?? 0,
    ry: params.ry ?? 0,
    s: 'idle',
    age: 0,
    activeT: 0,
    usedBy: new Set(),
  };
}

export function update(ent, dt, ctx) {
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

export function onInteract(ent, pid, ctx) {
  return false;
}
