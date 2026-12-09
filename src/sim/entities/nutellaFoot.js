// Nutella foot entity (PLAN2 B.4). STUB in P0: W2 replaces the body.

export const KIND = 'foot';

export function create(id, params = {}, ctx = null) {
  return {
    id,
    kind: KIND,
    x: params.x ?? 0,
    y: 0,
    z: params.z ?? 0,
    ry: params.ry ?? 0,
    s: 'walk',
    age: 0,
    leaveT: 0,
    hit: false,
    targetPid: params.targetPid ?? null,
  };
}

export function update(ent, dt, ctx) {
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s };
}

export function onInteract() {
  return false;
}
