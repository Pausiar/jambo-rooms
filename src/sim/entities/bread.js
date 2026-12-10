// Bread (bocata) entity (PLAN3 A.3 stub). Bodies are filled in by PLAN3 W1 (B.2).
export const KIND = 'bread';

export function create(id, params = {}, ctx = null) {
  return { id, kind: KIND, x: 0, y: 0, z: 0, ry: 0, s: 'idle', age: 0 };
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
