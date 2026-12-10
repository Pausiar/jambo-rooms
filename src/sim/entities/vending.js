// Vending machine entity (PLAN3 A.3 stub). Bodies are filled in by PLAN3 W1 (B.1).
export const KIND = 'vending';

export function create(id, params = {}, ctx = null) {
  return { id, kind: KIND, x: 0, y: 0, z: 0, nx: 0, nz: 1, ry: 0, s: 'ready', coolT: 0 };
}

export function update(ent, dt, ctx) {
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: KIND, x: ent.x, y: 0, z: ent.z, ry: ent.ry, s: ent.s, c: 0 };
}

export function onInteract(ent, pid, ctx) {
  return false;
}
