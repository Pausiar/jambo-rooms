import * as THREE from 'three';
import { CFG } from '../config.js';
import { makeNameTagTexture } from '../world/textures.js';

// 3D model builders. Units: 1 unit = 1 m, y up.

function box(w, h, d, mat, x, y, z, name) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  if (name) m.name = name;
  return m;
}

// Wall clock 2.2m tall, origin at floor center, front faces +Z.
export function buildClockModel(faceTex) {
  const g = new THREE.Group();
  g.name = 'clock';
  const wood = new THREE.MeshLambertMaterial({ color: 0x4a2e18 });
  const dark = new THREE.MeshLambertMaterial({ color: 0x2a180b });
  const brass = new THREE.MeshLambertMaterial({ color: 0xc9a24a });
  const glass = new THREE.MeshLambertMaterial({ color: 0x111008 });

  g.add(box(0.8, 0.12, 0.5, dark, 0, 0.06, 0, 'plinth'));       // y 0..0.12
  g.add(box(0.6, 1.78, 0.35, wood, 0, 1.01, 0, 'case'));        // y 0.12..1.9
  g.add(box(0.7, 0.3, 0.4, dark, 0, 2.05, 0, 'hood'));          // y 1.9..2.2
  g.add(box(0.3, 0.5, 0.02, glass, 0, 0.6, 0.18, 'window'));    // pendulum window

  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.45, 6), brass);
  rod.position.set(0, 0.8, 0.195);
  rod.name = 'pendulumRod';
  const bob = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), brass);
  bob.position.set(0, 0.56, 0.195);
  bob.name = 'pendulumBob';
  g.add(rod, bob);

  const faceMat = new THREE.MeshBasicMaterial({
    map: faceTex ?? null,
    color: faceTex ? 0xffffff : 0xe8dcb0,
    fog: true,
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), faceMat);
  face.position.set(0, 1.6, 0.185);
  face.name = 'face';
  g.add(face);
  return g;
}

// Hanging cable, origin at the ceiling. Child 'cable' hangs along -Y,
// child 'plug' (with gold stripes) sits at its bottom end.
export function buildCableModel() {
  const L = CFG.CABLE.LENGTH;
  const g = new THREE.Group();
  g.name = 'cableGroup';

  const cableMat = new THREE.MeshLambertMaterial({ color: 0x111111 });
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, L, 6), cableMat);
  cable.name = 'cable';
  cable.position.y = -L / 2;

  const plug = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.025, 0.05),
    new THREE.MeshLambertMaterial({ color: 0x333333, transparent: true, opacity: 0.5 }),
  );
  plug.name = 'plug';
  plug.position.y = -L - 0.0125;

  const gold = new THREE.MeshLambertMaterial({ color: 0xd4af37 });
  for (const y of [-0.006, -0.0115]) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.003, 0.054), gold);
    stripe.position.set(0, y, 0);
    stripe.name = 'plugStripe';
    plug.add(stripe);
  }

  g.add(cable, plug);
  return g;
}

function billboardGeometry(w, h) {
  const geo = new THREE.PlaneGeometry(w, h);
  geo.translate(0, h / 2, 0); // bottom-centered
  return geo;
}

// Camera-facing (Y-only) billboard, bottom-centered at the origin.
// If the texture is still loading, width is fixed when its aspect arrives.
export function buildBillboard(tex, heightM) {
  const loaded = !tex || tex.userData?.loaded;
  const aspect = tex?.userData?.aspect ?? 1;
  const mat = new THREE.MeshBasicMaterial({
    map: tex ?? null,
    transparent: true,
    alphaTest: 0.1,
    fog: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(billboardGeometry(heightM * aspect, heightM), mat);
  mesh.name = 'billboard';
  mesh.userData.heightM = heightM;

  if (!loaded) {
    const onAspect = () => {
      tex.removeEventListener('aspect', onAspect);
      const a = tex.userData.aspect ?? 1;
      const old = mesh.geometry;
      mesh.geometry = billboardGeometry(heightM * a, heightM);
      old.dispose();
    };
    tex.addEventListener('aspect', onAspect);
  }
  return mesh;
}

// Fitted billboard: the image is scaled to fit a maxW x maxH box, keeping its
// aspect. Bottom-centred at the origin, double-sided, no camera facing.
function fittedGeometry(aspect, maxW, maxH) {
  const h = Math.min(maxH, maxW / aspect);
  const w = h * aspect;
  const geo = new THREE.PlaneGeometry(w, h);
  geo.translate(0, h / 2, 0);
  return geo;
}

function applyFit(mesh, aspect) {
  const { maxW, maxH } = mesh.userData.fit;
  const old = mesh.geometry;
  mesh.geometry = fittedGeometry(aspect, maxW, maxH);
  old.dispose();
}

// Re-fits the geometry once the texture's real aspect is known. The listener
// does nothing if the mesh has since switched to another texture.
function listenAspect(mesh, tex) {
  if (!tex || tex.userData?.loaded) return;
  const onAspect = () => {
    tex.removeEventListener('aspect', onAspect);
    if (mesh.material.map === tex) applyFit(mesh, tex.userData.aspect ?? 1);
  };
  tex.addEventListener('aspect', onAspect);
}

export function buildFittedBillboard(tex, maxW, maxH) {
  const aspect = tex?.userData?.aspect ?? 1;
  const mat = new THREE.MeshBasicMaterial({
    map: tex ?? null,
    transparent: true,
    alphaTest: 0.1,
    fog: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(fittedGeometry(aspect, maxW, maxH), mat);
  mesh.name = 'billboard';
  mesh.userData.fit = { maxW, maxH };
  listenAspect(mesh, tex);
  return mesh;
}

// Swaps the texture of a fitted billboard, refitting it to the new aspect.
export function setFittedTexture(mesh, tex) {
  mesh.material.map = tex ?? null;
  mesh.material.needsUpdate = true;
  applyFit(mesh, tex?.userData?.aspect ?? 1);
  listenAspect(mesh, tex);
}

// ---- Player avatar ----------------------------------------------------------
// Built lazily (no DOM work at import time, so Node tests can load this module).
// Geometries and the skin, leg and face materials are module singletons; the
// colour materials are cached per colour. All are flagged userData.shared so
// entityViews.disposeTree leaves them alone.

const SKIN_HEX = 0xf1c9a5;
const LEG_HEX = 0x2b2b3a;
const ARM_SWING = 0.8;
const LIMB_EASE_PER_S = 12;

let avatarShared = null;
let faceTex = null;

function faceTexture() {
  if (faceTex) return faceTex;
  const cv = document.createElement('canvas');
  cv.width = 64;
  cv.height = 64;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, 64, 64);
  g.fillStyle = '#2a1a10';
  g.fillRect(16, 24, 10, 10); // left eye
  g.fillRect(38, 24, 10, 10); // right eye
  g.fillRect(22, 42, 20, 3); // mouth
  g.fillRect(21, 39, 3, 3); // mouth corners
  g.fillRect(40, 39, 3, 3);
  faceTex = new THREE.CanvasTexture(cv);
  faceTex.magFilter = THREE.NearestFilter;
  faceTex.minFilter = THREE.NearestFilter;
  faceTex.generateMipmaps = false;
  faceTex.colorSpace = THREE.SRGBColorSpace;
  faceTex.userData.shared = true;
  return faceTex;
}

function flag(obj) {
  obj.userData.shared = true;
  return obj;
}

function getAvatarShared() {
  if (avatarShared) return avatarShared;
  const colorMats = new Map();
  avatarShared = {
    legGeo: flag(new THREE.BoxGeometry(0.16, 0.85, 0.18)),
    torsoGeo: flag(new THREE.BoxGeometry(0.46, 0.62, 0.26)),
    armGeo: flag(new THREE.BoxGeometry(0.12, 0.62, 0.14)),
    headGeo: flag(new THREE.BoxGeometry(0.3, 0.3, 0.3)),
    faceGeo: flag(new THREE.PlaneGeometry(0.26, 0.26)),
    legMat: flag(new THREE.MeshLambertMaterial({ color: LEG_HEX })),
    skinMat: flag(new THREE.MeshLambertMaterial({ color: SKIN_HEX })),
    faceMat: flag(new THREE.MeshBasicMaterial({ map: faceTexture(), transparent: true, alphaTest: 0.5 })),
    colorMat(colorHex) {
      const key = new THREE.Color(colorHex).getHex();
      let m = colorMats.get(key);
      if (!m) {
        m = flag(new THREE.MeshLambertMaterial({ color: key }));
        colorMats.set(key, m);
      }
      return m;
    },
  };
  // Legs pivot at the hip: shift the box down by half its height so the
  // pivot sits at local y=0 and the feet reach the floor at y=0 of the group.
  avatarShared.legGeo.translate(0, -0.425, 0);
  // Arms pivot at the shoulder.
  avatarShared.armGeo.translate(0, -0.31, 0);
  return avatarShared;
}

// Humanoid remote player, origin at the feet, facing local -Z.
// 7 meshes: legs x2, torso, arms x2, head, face (child of head).
export function buildPlayerAvatar(colorHex) {
  const s = getAvatarShared();
  const colorMat = s.colorMat(colorHex ?? '#ffffff');
  const g = new THREE.Group();
  g.name = 'avatar';

  const mesh = (geo, mat, x, y, name) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, 0);
    m.name = name;
    return m;
  };

  // Local -Z is forward, so the figure's right hand is on +X.
  const legL = mesh(s.legGeo, s.legMat, -0.11, 0.85, 'legL');
  const legR = mesh(s.legGeo, s.legMat, 0.11, 0.85, 'legR');
  const torso = mesh(s.torsoGeo, colorMat, 0, 1.16, 'torso');
  const armL = mesh(s.armGeo, colorMat, -0.3, 1.45, 'armL');
  const armR = mesh(s.armGeo, colorMat, 0.3, 1.45, 'armR');
  const head = mesh(s.headGeo, s.skinMat, 0, 1.65, 'head');
  const face = new THREE.Mesh(s.faceGeo, s.faceMat);
  face.position.set(0, 0, -0.151);
  face.rotation.y = Math.PI; // visible from -Z
  face.name = 'face';
  head.add(face);

  g.add(legL, legR, torso, armL, armR, head);
  g.userData.parts = { torso, head, armL, armR, legL, legR };
  g.userData.phase = 0;
  g.userData.idleW = 0;
  return g;
}

// Walk cycle and idle breathing. speed in m/s; dt in s; timeSec is a running clock.
export function animateAvatar(avatar, speed, dt, timeSec) {
  const u = avatar.userData;
  const p = u.parts;
  if (!p) return;
  const step = Math.max(0, dt || 0);
  const sp = Math.max(0, speed || 0);
  const amp = Math.min(1, sp / CFG.RUN_SPEED) * 0.7;
  u.phase = (u.phase ?? 0) + step * sp * 2.4;
  const swing = Math.sin(u.phase);
  const moving = sp >= 0.3;

  // Target angles are 0 when standing still; limbs ease toward their target.
  const k = Math.min(1, step * LIMB_EASE_PER_S);
  const targets = moving
    ? { legL: swing * amp, legR: -swing * amp, armL: -swing * ARM_SWING * amp, armR: swing * ARM_SWING * amp }
    : { legL: 0, legR: 0, armL: 0, armR: 0 };
  for (const name of ['legL', 'legR', 'armL', 'armR']) {
    const limb = p[name];
    limb.rotation.x += (targets[name] - limb.rotation.x) * k;
  }

  // Breathing fades in when idle and out when moving.
  const idleTarget = moving ? 0 : 1;
  u.idleW = (u.idleW ?? 0) + (idleTarget - (u.idleW ?? 0)) * Math.min(1, step * 6);
  const breath = 0.02 * Math.sin(timeSec * 2.2) * u.idleW;
  p.torso.scale.y = 1 + breath;
  p.head.position.y = 1.65 + (p.torso.scale.y - 1) * 0.31;
}

// Three stacked brown spheres, about 0.22m tall, origin at the floor.
export function buildPoopMesh() {
  const g = new THREE.Group();
  g.name = 'poop';
  const mat = new THREE.MeshLambertMaterial({ color: 0x5a3a1a });
  const parts = [
    [0.06, 0.06],
    [0.045, 0.14],
    [0.03, 0.19],
  ];
  for (const [r, y] of parts) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), mat);
    s.position.y = y;
    g.add(s);
  }
  return g;
}

// Thin blue pen, 0.15m long. Built along local +Z so object.lookAt(target)
// points it at the target.
export function buildPenMesh() {
  const geo = new THREE.CylinderGeometry(0.008, 0.008, 0.15, 6);
  geo.rotateX(Math.PI / 2);
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x1a3cff }));
  mesh.name = 'pen';
  return mesh;
}

// Flattened maroon cushion 0.4x0.12x0.4 with gold tassel cubes; origin at center.
export function buildCushionMesh() {
  const g = new THREE.Group();
  g.name = 'cushion';
  const maroon = new THREE.MeshLambertMaterial({ color: 0x7a1f2b });
  const gold = new THREE.MeshLambertMaterial({ color: 0xd4a017 });
  g.add(box(0.4, 0.12, 0.4, maroon, 0, 0, 0, 'body'));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(box(0.03, 0.03, 0.03, gold, sx * 0.2, -0.075, sz * 0.2, 'tassel'));
  }
  return g;
}

// Name tag sprite, 0.25m tall (width follows the label aspect), centered on its origin.
export function buildNameTag(name, color) {
  const { texture, aspect } = makeNameTagTexture(name, color);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
  sprite.scale.set(0.25 * aspect, 0.25, 1);
  sprite.name = 'nameTag';
  return sprite;
}
