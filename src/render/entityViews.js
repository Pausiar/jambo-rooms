import * as THREE from 'three';
import { CFG } from '../config.js';
import { loadImageTexture as defaultLoadImageTexture } from '../world/textures.js';
import {
  buildClockModel,
  buildBillboard,
  buildFittedBillboard,
  setFittedTexture,
  buildPlayerAvatar,
  setBurka,
  animateAvatar,
  buildPenMesh,
  buildCushionMesh,
  buildNameTag,
  buildVendingMachine,
  buildBreadMesh,
  buildRadaMesh,
  buildMonsterCan,
  buildLocker,
  setDowned,
  FACE_COUNT,
} from './models.js';
import { getHaloTexture } from './effects.js';
import { createMobView, MOB_VIEW_KINDS } from './mobViews.js';
import { buildGtaCharacter, animateGtaCharacter, setGtaDowned } from './gtaCharacter.js';

// Client-side views for enemies, the dog, remote players, pickups and projectiles.
// Units: 1 unit = 1 m, y up. Snapshot entities carry {id,k,x,y,z,ry,s}.

const IMG = {
  clock: `${import.meta.env.BASE_URL}assets/img/clock.webp`,
  ink: `${import.meta.env.BASE_URL}assets/img/ink-thrower.png`,
  chaser: `${import.meta.env.BASE_URL}assets/img/godzilla-chaser.webp`,
  dog: `${import.meta.env.BASE_URL}assets/img/dog.png`,
  foot: `${import.meta.env.BASE_URL}assets/img/nutella-foot.webp`,
  preacher: `${import.meta.env.BASE_URL}assets/img/preacher.webp`,
  vale: `${import.meta.env.BASE_URL}assets/img/vale.webp`,
  wallchar: `${import.meta.env.BASE_URL}assets/img/wall-whatsapp.webp`,
  bond: `${import.meta.env.BASE_URL}assets/img/bond007.png`,
  rabbitIdle: `${import.meta.env.BASE_URL}assets/img/rabbit-masked.png`,
  rabbitActive: `${import.meta.env.BASE_URL}assets/img/rabbit-unmasked.webp`,
};
const PIECE_IMG = {};
for (const p of CFG.PIECES.LIST) {
  PIECE_IMG[p.key] = `${import.meta.env.BASE_URL}assets/img/${p.img}`;
}

const BILLBOARD_H = { ink: 1.8, chaser: 2.8, dog: 0.7 };
// Fitted billboards: [maxW, maxH] in metres.
const FITTED = {
  foot: [CFG.FOOT.HEIGHT, CFG.FOOT.HEIGHT],
  preacher: [CFG.PREACHER.HEIGHT, CFG.PREACHER.HEIGHT],
  vale: [CFG.VALE.HEIGHT, CFG.VALE.HEIGHT],
  wallchar: [2.8, CFG.WALLCHAR.HEIGHT],
  bond: [CFG.BOND.FIT_W, CFG.BOND.FIT_H],
  rabbit: [1.2, 1.2],
};
const RABBIT_BOUNCE_M = 0.08;
const NAME_TAG_Y = 2.1;
const TAU = Math.PI * 2;
const CUSHION_SPIN = 6; // rad/s
const PIECE_HALO_SIZE = 1.6;
const PIECE_HALO_OPACITY = 0.35;
const PIECE_SPIN = 1.2; // rad/s
const PIECE_BOB_M = 0.12;
const BREAD_EAT_MS = 350; // an eaten bread shrinks to nothing over this long

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;

// Stable 0..TAU phase from an entity id string.
function hashPhase(id) {
  let h = 0;
  const s = String(id);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return ((h >>> 0) % 1000) / 1000 * TAU;
}

// Face index for a player id: the same id gives the same face on every peer.
function faceIndexFor(id) {
  let h = 0;
  const s = String(id);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0) % FACE_COUNT;
}

function toList(c) {
  if (!c) return [];
  if (Array.isArray(c)) return c;
  if (c instanceof Map) return Array.from(c.values());
  if (typeof c[Symbol.iterator] === 'function') return Array.from(c);
  return [];
}

// Frees GPU objects owned by this subtree. Objects flagged userData.shared
// (module-level avatar geometry and materials, cached textures) are skipped.
// Shared textures (image cache) are kept unless disposeMaps is true, which is
// only used for per-object canvases.
function disposeTree(obj, disposeMaps) {
  obj.traverse((o) => {
    if (o.geometry && !o.isSprite && !o.geometry.userData?.shared) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.userData?.shared) continue;
      if (disposeMaps && m.map && !m.map.userData?.shared) m.map.dispose();
      m.dispose();
    }
  });
}

export function createEntityViews(scene, tex) {
  const loadImg = (url) => (tex?.loadImageTexture ?? defaultLoadImageTexture)(url);

  // id -> { kind, root, mesh, state, stateT, age, dm, ... }
  const ents = new Map();
  // id -> { key, root, avatar, tag, dm, prev, speed }
  const players = new Map();
  // id -> { kind, root, age, prev, dm }
  const projs = new Map();
  // id -> { kind:'piece', root, mesh, halo, idx, age, dm }
  const pieces = new Map();

  let timeSec = 0;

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

  // ---- entities (clock / ink / chaser / dog / foot / wallchar / bond / rabbit) ----

  function createEnt(e) {
    const root = new THREE.Group();
    root.name = 'ent:' + e.k;
    if (e.k === 'vending') {
      const model = buildVendingMachine();
      root.add(model);
      return { kind: 'vending', root, model, lit: null, dm: false };
    }
    if (e.k === 'bread') {
      root.add(buildBreadMesh());
      return { kind: 'bread', root, dm: false, age: 0, phase: hashPhase(e.id), spin: 0 };
    }
    if (e.k === 'clock') {
      const model = buildClockModel(loadImg(IMG.clock));
      root.add(model);
      return { kind: 'clock', root, model, mesh: null, state: null, stateT: 0, age: 0, dm: false, handA: 0, handV: 0 };
    }
    if (e.k === 'locker') {
      const model = buildLocker();
      root.add(model);
      return { kind: 'locker', root, model, dm: false, age: 0, phase: hashPhase(e.id) };
    }
    if (MOB_VIEW_KINDS.includes(e.k)) {
      const view = createMobView(e.k);
      root.add(view.root);
      return { kind: 'mob', mob: view, root, dm: false, age: 0, phase: hashPhase(e.id) };
    }
    if (e.k === 'torch') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 0.22, 10),
        new THREE.MeshLambertMaterial({ color: 0x2a2a2e }),
      );
      const head = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.04, 0.07, 10),
        new THREE.MeshLambertMaterial({ color: 0xb8b8c0 }),
      );
      head.position.y = 0.145;
      const lens = new THREE.Mesh(
        new THREE.CircleGeometry(0.052, 10),
        new THREE.MeshBasicMaterial({ color: 0xfff2b0, fog: false }),
      );
      lens.rotation.x = -Math.PI / 2;
      lens.position.y = 0.182;
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: getHaloTexture(), color: 0xfff2b0, transparent: true, opacity: 0.5,
          depthWrite: false, blending: THREE.AdditiveBlending, fog: true,
        }),
      );
      halo.scale.set(0.9, 0.9, 1);
      halo.position.y = 0.1;
      g.add(body, head, lens, halo);
      g.rotation.z = Math.PI / 2; // lying on its side, floating
      const holder = new THREE.Group();
      holder.add(g);
      root.add(holder);
      return { kind: 'torch', root, dm: false, age: 0, phase: hashPhase(e.id), spin: 0 };
    }
    if (e.k === 'monster') {
      const can = buildMonsterCan();
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: getHaloTexture(),
          color: 0x35d7ff,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: true,
        }),
      );
      halo.scale.set(1.3, 1.3, 1);
      halo.position.y = 0.25;
      can.add(halo);
      root.add(can);
      return { kind: 'monster', root, dm: false, age: 0, phase: hashPhase(e.id), spin: 0 };
    }
    if (e.k === 'rada') {
      root.add(buildRadaMesh(e.v));
      return { kind: 'rada', root, dm: false, age: 0, phase: hashPhase(e.id), spin: 0 };
    }
    if (e.k in FITTED) {
      const [maxW, maxH] = FITTED[e.k];
      const initialUrl = e.k === 'rabbit' ? IMG.rabbitIdle : IMG[e.k];
      const mesh = buildFittedBillboard(loadImg(initialUrl), maxW, maxH);
      if (e.k === 'wallchar') mesh.position.y = CFG.WALLCHAR.BOTTOM_Y;
      root.add(mesh);
      return {
        kind: e.k, root, mesh, state: null, stateT: 0, age: 0, dm: false,
        img: 'idle', // rabbit only: which texture is showing
      };
    }
    if (!(e.k in BILLBOARD_H)) return null;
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
      // Hand: ticks slowly when idle; spins up fast while the chime plays; rests when done.
      const hand = entry.model.userData.hand;
      if (hand) {
        const target = state === 'spin' ? 14 : state === 'done' ? 0 : 0.5;
        entry.handV += (target - entry.handV) * Math.min(1, dt * 3);
        entry.handA -= entry.handV * dt;
        hand.rotation.z = entry.handA;
      }
      return;
    }

    if (entry.kind === 'locker') {
      // Flat on the wall. Somebody inside makes it shiver, so others can tell it is occupied.
      root.rotation.y = e.ry ?? 0;
      const busy = state === 'busy';
      entry.model.position.x = busy ? 0.012 * Math.sin(entry.age * 38 + entry.phase) : 0;
      return;
    }

    if (entry.kind === 'mob') {
      entry.mob.update(e, dt, entry.age);
      return;
    }

    if (entry.kind === 'torch') {
      const taken = state === 'taken';
      const k = taken ? 1 - clamp01(t / BREAD_EAT_MS) : 1;
      root.visible = k > 0;
      root.scale.setScalar(Math.max(k, 0.0001));
      root.position.y = CFG.TORCH.BASE_Y + 0.05 * Math.sin(entry.age * 2 + entry.phase);
      entry.spin += dt * 1.4;
      root.rotation.y = entry.spin;
      return;
    }

    if (entry.kind === 'monster') {
      // The can floats and turns so the label is seen from every side; shrinks away when taken.
      const taken = state === 'taken';
      const k = taken ? 1 - clamp01(t / BREAD_EAT_MS) : 1;
      root.visible = k > 0;
      root.scale.setScalar(Math.max(k, 0.0001));
      root.position.y = CFG.MONSTER.BASE_Y + 0.07 * Math.sin(entry.age * 2.2 + entry.phase);
      entry.spin += dt * 1.1;
      root.rotation.y = entry.spin;
      return;
    }

    if (entry.kind === 'rada') {
      // Bob and spin like the bread; shrinks away when taken.
      const taken = state === 'taken';
      const k = taken ? 1 - clamp01(t / BREAD_EAT_MS) : 1;
      root.visible = k > 0;
      root.scale.setScalar(Math.max(k, 0.0001));
      root.position.y = CFG.RADA.BASE_Y + 0.07 * Math.sin(entry.age * 2.4 + entry.phase);
      entry.spin += dt * 1.4;
      root.rotation.y = entry.spin;
      return;
    }

    if (entry.kind === 'vending') {
      // Flat on the wall like wallchar. Lights dim during cooldown.
      root.rotation.y = e.ry ?? 0;
      const ready = state === 'ready';
      if (ready !== entry.lit) {
        entry.lit = ready;
        entry.model.userData.setLit(ready);
      }
      return;
    }

    if (entry.kind === 'bread') {
      // Bob (phase from the id so breads do not move in sync), slow spin.
      // Eaten: shrink away. The shared geometry means no per-instance fade.
      const cfg = CFG.BREAD;
      const eaten = state === 'eaten';
      const k = eaten ? 1 - clamp01(t / BREAD_EAT_MS) : 1;
      root.visible = k > 0;
      root.scale.setScalar(Math.max(k, 0.0001));
      root.position.y = cfg.BASE_Y + cfg.BOB_M * Math.sin(entry.age * 2 + entry.phase);
      entry.spin += dt * cfg.SPIN;
      root.rotation.y = entry.spin;
      return;
    }

    if (entry.kind === 'wallchar') {
      // Flat on the wall: no camera facing. ry makes local +Z the wall normal.
      root.rotation.y = e.ry ?? 0;
      entry.mesh.material.opacity =
        state === 'used' ? 1 - clamp01(t / CFG.WALLCHAR.USED_MS) : 1;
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
    } else if (entry.kind === 'foot') {
      // Waddle: tilt about the feet, plus a small vertical bob.
      mesh.rotation.z = 0.12 * Math.sin(entry.age * TAU * 2);
      mesh.position.y = 0.04 * (0.5 + 0.5 * Math.sin(entry.age * TAU * 2));
      mesh.material.opacity = state === 'leave' ? 1 - clamp01(t / CFG.FOOT.LEAVE_MS) : 1;
    } else if (entry.kind === 'vale') {
      mesh.rotation.z = 0.1 * Math.sin(entry.age * TAU * 2.5);
      mesh.position.y = 0.05 * (0.5 + 0.5 * Math.sin(entry.age * TAU * 2.5));
      mesh.material.opacity = state === 'leave' ? 1 - clamp01(t / CFG.VALE.LEAVE_MS) : 1;
    } else if (entry.kind === 'preacher') {
      mesh.rotation.z = 0.06 * Math.sin(entry.age * TAU * 1.2);
      mesh.position.y = 0.03 * (0.5 + 0.5 * Math.sin(entry.age * TAU * 1.2));
      mesh.material.opacity = state === 'leave' ? 1 - clamp01(t / CFG.PREACHER.LEAVE_MS) : 1;
    } else if (entry.kind === 'bond') {
      mesh.position.y = 0.04 * (0.5 + 0.5 * Math.sin(entry.age * TAU * 0.8));
      mesh.material.opacity = state === 'leave' ? 1 - clamp01(t / CFG.BOND.LEAVE_MS) : 1;
    } else if (entry.kind === 'rabbit') {
      // Active: the unmasked sprite, bouncing. Idle or done: the masked sprite.
      const want = state === 'active' ? 'active' : 'idle';
      if (want !== entry.img) {
        entry.img = want;
        setFittedTexture(mesh, loadImg(want === 'active' ? IMG.rabbitActive : IMG.rabbitIdle));
      }
      mesh.position.y =
        want === 'active' ? RABBIT_BOUNCE_M * Math.abs(Math.sin(entry.age * TAU * 1.5)) : 0;
    }
  }

  // ---- remote players ----

  function createPlayer(p) {
    const root = new THREE.Group();
    root.name = 'player:' + p.id;
    const faceIdx = Number.isInteger(p.fc) ? p.fc % FACE_COUNT : faceIndexFor(p.id);
    const gta = p.dm === 1;
    const avatar = gta ? buildGtaCharacter(p.color ?? '#ffffff', faceIdx) : buildPlayerAvatar(p.color ?? '#ffffff', faceIdx);
    const tag = buildNameTag(p.name ?? '', p.color ?? '#ffffff');
    tag.position.set(0, NAME_TAG_Y, 0);
    root.add(avatar, tag);
    // Flashlight beam (cheap additive cone; the real light is only on the local camera).
    const coneGeo = new THREE.ConeGeometry(2.2, 9, 14, 1, true);
    coneGeo.translate(0, -4.5, 0);
    coneGeo.rotateX(Math.PI / 2);
    const beam = new THREE.Mesh(
      coneGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfff0b0, transparent: true, opacity: 0.12, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true,
      }),
    );
    beam.position.set(0, 1.35, -0.2);
    beam.visible = false;
    root.add(beam);
    // RJ45 cable wrapped around the body (Jaume's catch).
    const wrap = new THREE.Group();
    const ringGeo = new THREE.TorusGeometry(0.34, 0.035, 6, 14);
    ringGeo.userData.shared = true;
    const ringMat = new THREE.MeshLambertMaterial({ color: 0x2a6fd6 });
    for (let i = 0; i < 7; i++) {
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2 + (i % 2 ? 0.25 : -0.25);
      ring.position.y = 0.35 + i * 0.22;
      wrap.add(ring);
    }
    wrap.visible = false;
    root.add(wrap);
    return { key: playerKey(p), root, avatar, tag, beam, wrap, gta, dm: true, prev: null, speed: 0 };
  }

  function playerKey(p) {
    return (p.name ?? '') + '|' + (p.color ?? '#ffffff') + '|' + (p.fc ?? '') + '|' + (p.dm === 1 ? 'g' : 'r');
  }

  // Smoothed horizontal speed from frame-to-frame movement. dt=0 keeps the last value.
  function trackPlayerSpeed(entry, x, z, dt) {
    if (entry.prev && dt > 0) {
      const dist = Math.hypot(x - entry.prev.x, z - entry.prev.z);
      entry.speed = lerp(entry.speed, dist / dt, 0.25);
    }
    entry.prev = { x, z };
  }

  // ---- pickups (hadoop pieces) ----

  function createPiece(p) {
    const url = PIECE_IMG[p.key];
    if (!url) return null;
    const root = new THREE.Group();
    root.name = 'piece:' + p.key;
    const [maxW, maxH] = [CFG.PIECES.FIT_W, CFG.PIECES.FIT_H];
    const mesh = buildFittedBillboard(loadImg(url), maxW, maxH);
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getHaloTexture(),
        color: 0xffe08a,
        transparent: true,
        opacity: PIECE_HALO_OPACITY,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: true,
      }),
    );
    halo.scale.set(PIECE_HALO_SIZE, PIECE_HALO_SIZE, 1);
    halo.position.y = maxH / 2;
    halo.name = 'halo';
    root.add(mesh, halo);
    return { kind: 'piece', root, mesh, halo, idx: p.idx ?? 0, age: 0, dm: false };
  }

  function updatePiece(entry, p, dt) {
    entry.age += dt;
    entry.root.position.set(
      p.x,
      CFG.PIECES.BASE_Y + PIECE_BOB_M * Math.sin(entry.age * 2 + entry.idx),
      p.z,
    );
    entry.root.rotation.y += dt * PIECE_SPIN;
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
    timeSec += step;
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
      // Dead players stay on the floor (so a teammate with a Monster can find and revive them).
      entry.root.visible = p.hd !== 1; // hidden inside a locker: not visible at all
      if (entry.gta) setGtaDowned(entry.avatar, p.alive === false);
      else setDowned(entry.avatar, p.alive === false);
      entry.root.rotation.y = p.alive === false ? (p.yaw ?? 0) : (p.yaw ?? 0);
      if (!entry.gta) setBurka(entry.avatar, p.alive !== false && p.vl === 1);
      entry.wrap.visible = p.wr === 1;
      entry.beam.visible = p.alive !== false && p.tl === 2;
      entry.beam.rotation.x = p.pitch ?? 0;
      trackPlayerSpeed(entry, p.x, p.z, step);
      if (entry.gta) animateGtaCharacter(entry.avatar, entry.speed, step, timeSec);
      else animateAvatar(entry.avatar, entry.speed, step, timeSec);
    }
    sweep(players, seenPlayers);

    // pieces (uncollected only; collected ones drop out of the list and are removed)
    const seenPieces = new Set();
    for (const p of toList(view.pieces)) {
      if (!p || p.id == null) continue;
      let entry = pieces.get(p.id);
      if (!entry) {
        const created = createPiece(p);
        if (!created) continue;
        entry = created;
        scene.add(entry.root);
        pieces.set(p.id, entry);
      }
      seenPieces.add(p.id);
      updatePiece(entry, p, step);
    }
    sweep(pieces, seenPieces);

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
    for (const id of Array.from(pieces.keys())) destroy(pieces, id);
    for (const id of Array.from(projs.keys())) destroy(projs, id);
  }

  function dispose() {
    clear();
  }

  return { sync, clear, dispose };
}
