import * as THREE from 'three';
import { CFG } from '../config.js';
import { loadImageTexture as defaultLoadImageTexture } from '../world/textures.js';
import {
  buildClockModel,
  buildBillboard,
  buildPlayerAvatar,
  buildPenMesh,
  buildCushionMesh,
  buildNameTag,
} from './models.js';

// Client-side views for enemies, the dog, remote players and projectiles.
// Units: 1 unit = 1 m, y up. Snapshot entities carry {id,k,x,y,z,ry,s}.

const IMG = {
  clock: `${import.meta.env.BASE_URL}assets/img/clock.webp`,
  ink: `${import.meta.env.BASE_URL}assets/img/ink-thrower.png`,
  chaser: `${import.meta.env.BASE_URL}assets/img/godzilla-chaser.webp`,
  dog: `${import.meta.env.BASE_URL}assets/img/dog.png`,
};
const BILLBOARD_H = { ink: 1.8, chaser: 2.8, dog: 0.7 };
const NAME_TAG_Y = 2.1;
const TAU = Math.PI * 2;
const CUSHION_SPIN = 6; // rad/s

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function toList(c) {
  if (!c) return [];
  if (Array.isArray(c)) return c;
  if (c instanceof Map) return Array.from(c.values());
  if (typeof c[Symbol.iterator] === 'function') return Array.from(c);
  return [];
}

// Frees GPU objects owned by this subtree. Shared textures (image cache) are
// kept unless disposeMaps is true, which is only used for per-object canvases.
function disposeTree(obj, disposeMaps) {
  obj.traverse((o) => {
    if (o.geometry && !o.isSprite) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (disposeMaps && m.map) m.map.dispose();
      m.dispose();
    }
  });
}

export function createEntityViews(scene, tex) {
  const loadImg = (url) => (tex?.loadImageTexture ?? defaultLoadImageTexture)(url);

  // id -> { kind, root, mesh, state, stateT, age, dm, ... }
  const ents = new Map();
  // id -> { key, root, avatar, tag, dm }
  const players = new Map();
  // id -> { kind, root, age, prev, dm }
  const projs = new Map();

  function destroy(map, id) {
    const e = map.get(id);
    if (!e) return;
    scene.remove(e.root);
    disposeTree(e.root, e.dm);
    map.delete(id);
  }

  function sweep(map, seen) {
    for (const id of Array.from(map.keys())) {
      if (!seen.has(id)) destroy(map, id);
    }
  }

  // ---- entities (clock / ink / chaser / dog) ----

  function createEnt(e) {
    const root = new THREE.Group();
    root.name = 'ent:' + e.k;
    if (e.k === 'clock') {
      root.add(buildClockModel(loadImg(IMG.clock)));
      return { kind: 'clock', root, mesh: null, state: null, stateT: 0, age: 0, dm: false };
    }
    const mesh = buildBillboard(loadImg(IMG[e.k]), BILLBOARD_H[e.k]);
    root.add(mesh);
    return { kind: e.k, root, mesh, state: null, stateT: 0, age: 0, dm: false };
  }

  function updateEnt(entry, e, camera, dt) {
    const state = e.s ?? 'idle';
    if (state !== entry.state) {
      entry.state = state;
      entry.stateT = 0;
    }
    entry.stateT += dt;
    entry.age += dt;
    const t = entry.stateT * 1000;
    const root = entry.root;
    root.position.set(e.x, e.y ?? 0, e.z);

    if (entry.kind === 'clock') {
      // Clock front is local +Z; ry is the sim's facing (same as dog: forward = (sin ry, cos ry)).
      root.rotation.y = e.ry ?? 0;
      return;
    }

    // Billboards: rotate around Y only, so they face the camera.
    root.rotation.y = Math.atan2(camera.position.x - e.x, camera.position.z - e.z);
    const mesh = entry.mesh;

    if (entry.kind === 'ink') {
      let sy = 1;
      let pulse = 1;
      if (state === 'appear') sy = clamp01(t / CFG.INK.APPEAR_MS);
      else if (state === 'leave') sy = 1 - clamp01(t / CFG.INK.LEAVE_MS);
      else if (state === 'aim') pulse = 1 + 0.08 * Math.sin(entry.age * TAU * 3);
      mesh.scale.set(pulse, sy * pulse, 1);
    } else if (entry.kind === 'chaser') {
      mesh.position.y = 0.04 * (0.5 + 0.5 * Math.sin(entry.age * TAU * 1.2));
      mesh.material.opacity = state === 'leave' ? 1 - clamp01(t / CFG.CHASER.LEAVE_MS) : 1;
    } else if (entry.kind === 'dog') {
      if (state === 'react') {
        const p = clamp01(t / CFG.DOG.REACT_MS);
        mesh.position.y = 0.3 * Math.sin(Math.PI * p);
      } else {
        const freq = state === 'walk' ? 3 : 1.5;
        mesh.position.y = 0.025 * (0.5 + 0.5 * Math.sin(entry.age * TAU * freq));
      }
    }
  }

  // ---- remote players ----

  function createPlayer(p) {
    const root = new THREE.Group();
    root.name = 'player:' + p.id;
    const avatar = buildPlayerAvatar(p.color ?? '#ffffff');
    const tag = buildNameTag(p.name ?? '', p.color ?? '#ffffff');
    tag.position.set(0, NAME_TAG_Y, 0);
    root.add(avatar, tag);
    return { key: playerKey(p), root, avatar, tag, dm: true };
  }

  function playerKey(p) {
    return (p.name ?? '') + '|' + (p.color ?? '#ffffff');
  }

  // ---- projectiles ----

  function createProj(pr) {
    if (pr.k === 'pen') {
      const root = buildPenMesh();
      return { kind: 'pen', root, age: 0, prev: null, dm: false };
    }
    if (pr.k === 'cushion') {
      const root = buildCushionMesh();
      return { kind: 'cushion', root, age: 0, prev: null, dm: false };
    }
    return null;
  }

  function updateProj(entry, pr, dt) {
    const root = entry.root;
    entry.age += dt;
    root.position.set(pr.x, pr.y, pr.z);
    if (entry.kind === 'pen') {
      const prev = entry.prev;
      if (prev) {
        const dx = pr.x - prev.x;
        const dy = pr.y - prev.y;
        const dz = pr.z - prev.z;
        if (dx * dx + dy * dy + dz * dz > 1e-8) {
          // Pen mesh is built along local +Z, so lookAt points it along the motion.
          root.lookAt(pr.x + dx, pr.y + dy, pr.z + dz);
        }
      }
      entry.prev = { x: pr.x, y: pr.y, z: pr.z };
    } else {
      root.rotation.y += dt * CUSHION_SPIN;
    }
  }

  // ---- public API ----

  function sync(view, camera, dt = 0) {
    if (!view) return;
    const step = Math.min(Math.max(dt || 0, 0), 0.1);
    const localId = view.localId;

    // entities
    const seenEnts = new Set();
    for (const e of toList(view.ents)) {
      if (!e || e.id == null) continue;
      let entry = ents.get(e.id);
      if (entry && entry.kind !== e.k) {
        destroy(ents, e.id);
        entry = null;
      }
      if (!entry) {
        const created = createEnt(e);
        if (!created) continue;
        entry = created;
        scene.add(entry.root);
        ents.set(e.id, entry);
      }
      seenEnts.add(e.id);
      updateEnt(entry, e, camera, step);
    }
    sweep(ents, seenEnts);

    // remote players (local and dead players are hidden)
    const seenPlayers = new Set();
    for (const p of toList(view.players)) {
      if (!p || p.id == null) continue;
      if (p.id === localId) {
        destroy(players, p.id);
        continue;
      }
      let entry = players.get(p.id);
      if (entry && entry.key !== playerKey(p)) {
        destroy(players, p.id);
        entry = null;
      }
      if (!entry) {
        entry = createPlayer(p);
        scene.add(entry.root);
        players.set(p.id, entry);
      }
      seenPlayers.add(p.id);
      entry.root.position.set(p.x, 0, p.z);
      entry.root.rotation.y = p.yaw ?? 0;
      entry.root.visible = p.alive !== false;
    }
    sweep(players, seenPlayers);

    // projectiles
    const seenProjs = new Set();
    for (const pr of toList(view.projs)) {
      if (!pr || pr.id == null) continue;
      let entry = projs.get(pr.id);
      if (entry && entry.kind !== pr.k) {
        destroy(projs, pr.id);
        entry = null;
      }
      if (!entry) {
        const created = createProj(pr);
        if (!created) continue;
        entry = created;
        scene.add(entry.root);
        projs.set(pr.id, entry);
      }
      seenProjs.add(pr.id);
      updateProj(entry, pr, step);
    }
    sweep(projs, seenProjs);
  }

  function clear() {
    for (const id of Array.from(ents.keys())) destroy(ents, id);
    for (const id of Array.from(players.keys())) destroy(players, id);
    for (const id of Array.from(projs.keys())) destroy(projs, id);
  }

  function dispose() {
    clear();
  }

  return { sync, clear, dispose };
}
