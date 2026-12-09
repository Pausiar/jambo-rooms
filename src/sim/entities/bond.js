// Bond (007) entity (PLAN2 B.4). STUB in P0: W2 replaces the body.

export const KIND = 'bond';

export function create(id, params = {}, ctx = null) {
  return {
    id,
    kind: KIND,
    x: params.x ?? 0,
    y: 0,
    z: params.z ?? 0,
    ry: params.ry ?? 0,
    owner: params.ownerPid ?? null,
    s: 'follow',
    age: 0,
    leaveT: 0,
    aim: null,
  };
}

export function update(ent, dt, ctx) {
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s, o: ent.owner };
}

export function onInteract(ent, pid, ctx) {
  return false;
}

export function dismiss(ent) {}
