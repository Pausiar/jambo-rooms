// STUB (P0): replaced by T9. Entity module contract from plan §3.5.
export const KIND = 'dog';

export function create(id, params = {}, ctx = null) {
  return { id, kind: KIND, x: params.x ?? 0, y: 0, z: params.z ?? 0, ry: params.ry ?? 0, s: 'idle' };
}

export function update(ent, dt, ctx) {
  return true;
}

export function toSnap(ent) {
  return { id: ent.id, k: ent.kind, x: ent.x, y: ent.y, z: ent.z, ry: ent.ry, s: ent.s };
}

export function onInteract(ent, pid, ctx) {}
