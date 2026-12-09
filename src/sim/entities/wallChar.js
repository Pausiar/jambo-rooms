// Wall WhatsApp character entity (PLAN2 B.4). STUB in P0: W2 replaces the body.

export const KIND = 'wallchar';

export function create(id, params = {}, ctx = null) {
  const nx = params.nx ?? 0;
  const nz = params.nz ?? 1;
  return {
    id,
    kind: KIND,
    x: params.x ?? 0,
    y: 0,
    z: params.z ?? 0,
    nx,
    nz,
    ry: Math.atan2(nx, nz),
    s: 'idle',
    usedT: 0,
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
