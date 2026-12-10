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

  // Single clock hand: pivot at the face centre, rotated about Z by entityViews while spinning.
  const handPivot = new THREE.Group();
  handPivot.position.set(0, 1.6, 0.2);
  handPivot.name = 'handPivot';
  const hand = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.26, 0.012), brass);
  hand.position.set(0, 0.11, 0);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 10), brass);
  hub.rotation.x = Math.PI / 2;
  handPivot.add(hand, hub);
  g.add(handPivot);
  g.userData.hand = handPivot;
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
const HEAD_SIZE = 0.32;
// Photo faces: 256x256 squares, drawn through an ellipse covering the central
// ~86% so the photo backgrounds (checkerboard, white) never show square edges.
export const FACE_COUNT = 8;
const FACE_PX = 256;
const FACE_ELLIPSE_SCALE = 0.86;

let avatarShared = null;
const faceTextures = new Array(FACE_COUNT).fill(null);
const faceMaterials = new Array(FACE_COUNT).fill(null);

// Paints the face canvas: skin-coloured ellipse until the photo is ready, then
// the photo clipped to the same ellipse.
function paintFace(cv, img) {
  const g = cv.getContext('2d');
  const c = FACE_PX / 2;
  const r = (FACE_PX * FACE_ELLIPSE_SCALE) / 2;
  g.clearRect(0, 0, FACE_PX, FACE_PX);
  g.save();
  g.beginPath();
  g.ellipse(c, c, r, r, 0, 0, Math.PI * 2);
  g.closePath();
  if (img) {
    g.clip();
    g.drawImage(img, 0, 0, FACE_PX, FACE_PX);
  } else {
    g.fillStyle = '#' + SKIN_HEX.toString(16).padStart(6, '0');
    g.fill();
  }
  g.restore();
}

// Photo face texture for index 0..FACE_COUNT-1, cached per index (shared
// singleton, userData.shared). Shows the skin placeholder until the image loads.
export function loadFaceTexture(index) {
  const i = ((Math.floor(index) % FACE_COUNT) + FACE_COUNT) % FACE_COUNT;
  if (faceTextures[i]) return faceTextures[i];
  const cv = document.createElement('canvas');
  cv.width = FACE_PX;
  cv.height = FACE_PX;
  paintFace(cv, null);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.shared = true;
  faceTextures[i] = tex;

  const img = new Image();
  img.onload = () => {
    paintFace(cv, img);
    tex.needsUpdate = true;
  };
  img.onerror = () => {
    console.warn(`face texture ${i + 1} failed to load`);
  };
  img.src = `${import.meta.env.BASE_URL}assets/img/faces/face${i + 1}.webp`;
  return tex;
}

function faceMaterial(index) {
  const i = ((Math.floor(index) % FACE_COUNT) + FACE_COUNT) % FACE_COUNT;
  if (!faceMaterials[i]) {
    faceMaterials[i] = flag(
      new THREE.MeshBasicMaterial({ map: loadFaceTexture(i), transparent: true, alphaTest: 0.5 }),
    );
  }
  return faceMaterials[i];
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
    headGeo: flag(new THREE.BoxGeometry(HEAD_SIZE, HEAD_SIZE, HEAD_SIZE)),
    faceGeo: flag(new THREE.PlaneGeometry(HEAD_SIZE, HEAD_SIZE)),
    legMat: flag(new THREE.MeshLambertMaterial({ color: LEG_HEX })),
    skinMat: flag(new THREE.MeshLambertMaterial({ color: SKIN_HEX })),
    faceMaterial,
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
// 7 meshes: legs x2, torso, arms x2, head, face (child of head, photo face
// index faceIndex on the front of the head).
export function buildPlayerAvatar(colorHex, faceIndex = 0) {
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
  const face = new THREE.Mesh(s.faceGeo, s.faceMaterial(faceIndex));
  // Just outside the head's front (-Z) face, which sits at -HEAD_SIZE/2.
  face.position.set(0, 0, -(HEAD_SIZE / 2 + 0.001));
  face.rotation.y = Math.PI; // visible from -Z
  face.name = 'face';
  head.add(face);

  g.add(legL, legR, torso, armL, armR, head);
  g.userData.parts = { torso, head, armL, armR, legL, legR };
  g.userData.phase = 0;
  g.userData.idleW = 0;
  return g;
}

// Black burka: a long dress over body and limbs, a hood over the head and a thin eye slit
// showing skin and eyes on the front (-Z). Shared geometry/material, so disposeTree skips them.
let burkaShared = null;
function getBurkaShared() {
  if (burkaShared) return burkaShared;
  const black = flag(new THREE.MeshLambertMaterial({ color: 0x0a0a0a }));
  const skin = flag(new THREE.MeshBasicMaterial({ color: 0xd9a37a }));
  const eye = flag(new THREE.MeshBasicMaterial({ color: 0x1a0f08 }));
  burkaShared = {
    black, skin, eye,
    dressGeo: flag(new THREE.CylinderGeometry(0.38, 0.44, 1.6, 12)),
    hoodGeo: flag(new THREE.BoxGeometry(HEAD_SIZE * 1.18, HEAD_SIZE * 1.22, HEAD_SIZE * 1.18)),
    slitGeo: flag(new THREE.PlaneGeometry(HEAD_SIZE * 0.82, HEAD_SIZE * 0.14)),
    eyeGeo: flag(new THREE.PlaneGeometry(HEAD_SIZE * 0.14, HEAD_SIZE * 0.07)),
  };
  return burkaShared;
}

// Shows or hides the burka on an avatar built by buildPlayerAvatar. Idempotent.
export function setBurka(avatar, on) {
  const u = avatar.userData;
  if (!!u.burka === !!on) return;
  if (!on) {
    avatar.remove(u.burka);
    u.burka = null;
    return;
  }
  const s = getBurkaShared();
  const g = new THREE.Group();
  g.name = 'burka';
  const dress = new THREE.Mesh(s.dressGeo, s.black);
  dress.position.set(0, 0.85, 0);
  const hood = new THREE.Mesh(s.hoodGeo, s.black);
  hood.position.set(0, 1.65, 0);
  const frontZ = -(HEAD_SIZE * 0.59 + 0.002); // just outside the hood's front face
  const slit = new THREE.Mesh(s.slitGeo, s.skin);
  slit.position.set(0, 1.67, frontZ);
  slit.rotation.y = Math.PI;
  const eyeL = new THREE.Mesh(s.eyeGeo, s.eye);
  eyeL.position.set(-HEAD_SIZE * 0.17, 1.67, frontZ - 0.001);
  eyeL.rotation.y = Math.PI;
  const eyeR = eyeL.clone();
  eyeR.position.x = HEAD_SIZE * 0.17;
  g.add(dress, hood, slit, eyeL, eyeR);
  avatar.add(g);
  u.burka = g;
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

// ---- Vending machine and bread (plan 3, W4) ---------------------------------
// Canvas textures are built lazily (no DOM work at import time) and cached as
// module singletons flagged userData.shared, so disposeTree leaves them alone.

let fantaTex = null;
let fantaLabelTex = null;

function makeCanvasTexture(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.userData.shared = true;
  return tex;
}

// Front glass art: orange gradient, a blue FANTA logo, and 3 shelves of 4 cans.
function fantaTexture() {
  if (fantaTex) return fantaTex;
  fantaTex = makeCanvasTexture(256, 512, (g, W, H) => {
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#ff8c00');
    grad.addColorStop(1, '#ffb000');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);

    // Logo plate.
    g.fillStyle = '#1438a0';
    g.fillRect(14, 14, W - 28, 96);
    g.fillStyle = '#ffffff';
    g.font = 'bold 56px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('FANTA', W / 2, 62);

    // Shelves: each has 4 cans standing on a dark shelf line.
    const cellW = (W - 40) / 4;
    for (let shelf = 0; shelf < 3; shelf++) {
      const top = 150 + shelf * 115;
      for (let c = 0; c < 4; c++) {
        const x = 20 + c * cellW + 4;
        const cw = cellW - 8;
        const cy = top + 8;
        const ch = 88;
        g.fillStyle = '#ff6a00';
        g.fillRect(x, cy + 6, cw, ch - 12);
        g.fillStyle = '#ffd27a';
        g.beginPath();
        g.ellipse(x + cw / 2, cy + 6, cw / 2, 6, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#ff6a00';
        g.beginPath();
        g.ellipse(x + cw / 2, cy + ch - 6, cw / 2, 6, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#1e3fb0';
        g.fillRect(x, cy + 32, cw, 20);
        g.fillStyle = '#ffffff';
        g.fillRect(x, cy + 30, cw, 3);
        g.fillRect(x, cy + 52, cw, 3);
      }
      g.fillStyle = '#3a2008';
      g.fillRect(14, top + 104, W - 28, 6);
    }
  });
  return fantaTex;
}

// Label band: white FANTA with a blue outline on orange.
function fantaLabelTexture() {
  if (fantaLabelTex) return fantaLabelTex;
  fantaLabelTex = makeCanvasTexture(512, 128, (g, W, H) => {
    g.fillStyle = '#ff8c00';
    g.fillRect(0, 0, W, H);
    g.font = 'bold 96px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.strokeStyle = '#1438a0';
    g.lineWidth = 12;
    g.strokeText('FANTA', W / 2, H / 2 + 4);
    g.fillStyle = '#ffffff';
    g.fillText('FANTA', W / 2, H / 2 + 4);
  });
  return fantaLabelTex;
}

// Orange vending machine, origin on the floor at the wall: back face z=0,
// front z=DEPTH, +Z is the wall normal (same convention as wallchar).
export function buildVendingMachine() {
  const { WIDTH: W, HEIGHT: H, DEPTH: D } = CFG.VENDING;
  const PLINTH_H = 0.12;
  const g = new THREE.Group();
  g.name = 'vending';

  // Per-instance materials, so dimming one machine leaves the others alone.
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xd4431a });
  const plinthMat = new THREE.MeshLambertMaterial({ color: 0x2a1a10 });
  const panelMat = new THREE.MeshLambertMaterial({ color: 0x3a3a40 });
  const chromeMat = new THREE.MeshLambertMaterial({ color: 0xb8b8c0 });
  const blackMat = new THREE.MeshLambertMaterial({ color: 0x080808 });
  const btnMat = new THREE.MeshLambertMaterial({ color: 0x303030, emissive: 0x000000 });
  const glassMat = new THREE.MeshBasicMaterial({ map: fantaTexture(), color: 0xffffff, fog: true });
  const labelMat = new THREE.MeshBasicMaterial({ map: fantaLabelTexture(), color: 0xffffff, fog: true });

  g.add(box(W, PLINTH_H, D, plinthMat, 0, PLINTH_H / 2, D / 2, 'plinth'));
  g.add(box(W, H - PLINTH_H, D, bodyMat, 0, PLINTH_H + (H - PLINTH_H) / 2, D / 2, 'body'));

  // Glass front, upper-left.
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 1.25), glassMat);
  glass.position.set(-0.13, 1.04, D + 0.005);
  glass.name = 'glass';
  g.add(glass);

  // Top label band.
  const label = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.22), labelMat);
  label.position.set(0, 1.79, D + 0.004);
  label.name = 'label';
  g.add(label);

  // Right column: payment panel with coin slot and two buttons.
  const panel = box(0.26, 1.25, 0.012, panelMat, 0.35, 1.04, D + 0.006, 'panel');
  g.add(panel);
  g.add(box(0.08, 0.06, 0.01, chromeMat, 0.35, 1.45, D + 0.016, 'coinBezel'));
  g.add(box(0.04, 0.012, 0.012, blackMat, 0.35, 1.45, D + 0.021, 'coinSlot'));
  const buttons = [];
  for (const bx of [0.3, 0.4]) {
    const b = box(0.05, 0.05, 0.02, btnMat, bx, 1.2, D + 0.014, 'button');
    buttons.push(b);
    g.add(b);
  }

  // Dispenser flap at the bottom, a black recessed slot with a hinge bar.
  g.add(box(0.6, 0.22, 0.02, blackMat, 0, 0.26, D + 0.006, 'flap'));
  g.add(box(0.6, 0.015, 0.03, chromeMat, 0, 0.375, D + 0.02, 'hinge'));

  // lit=true: glass and label full brightness, buttons glow green.
  // lit=false (cooldown): glass and label dimmed, buttons dark.
  g.userData.setLit = (on) => {
    const v = on ? 0xffffff : 0x4a4a4a;
    glassMat.color.setHex(v);
    labelMat.color.setHex(v);
    btnMat.emissive.setHex(on ? 0x14c850 : 0x000000);
    btnMat.emissiveIntensity = on ? 1 : 0;
  };
  g.userData.setLit(true);
  return g;
}

// Baguette: shared geometry and materials (userData.shared), so disposeTree
// leaves them alone and up to 6 instances reuse one set.
let breadShared = null;

function getBreadShared() {
  if (breadShared) return breadShared;
  const { LENGTH } = CFG.BREAD;
  const r = 0.075;
  const straight = LENGTH - 2 * r;
  // Capsule along local Y, rotated to lie along X, then squashed in Y.
  const loafGeo = new THREE.CapsuleGeometry(r, straight, 4, 10);
  loafGeo.rotateZ(Math.PI / 2);
  loafGeo.scale(1, 0.85, 1);
  const markGeo = new THREE.BoxGeometry(0.035, 0.01, 0.1);
  breadShared = {
    loafGeo: flag(loafGeo),
    markGeo: flag(markGeo),
    loafMat: flag(new THREE.MeshLambertMaterial({ color: 0xd99a4e })),
    markMat: flag(new THREE.MeshLambertMaterial({ color: 0xf2d6a0 })),
  };
  return breadShared;
}

// Baguette, about LENGTH (0.9 m) along local X, centred at the origin.
export function buildBreadMesh() {
  const s = getBreadShared();
  const g = new THREE.Group();
  g.name = 'bread';
  const loaf = new THREE.Mesh(s.loafGeo, s.loafMat);
  loaf.name = 'loaf';
  g.add(loaf);
  const top = 0.075 * 0.85;
  [-0.27, -0.09, 0.09, 0.27].forEach((x, i) => {
    const mark = new THREE.Mesh(s.markGeo, s.markMat);
    mark.position.set(x, top, 0);
    mark.rotation.y = 0.5; // diagonal score
    mark.name = 'score' + i;
    g.add(mark);
  });
  return g;
}

// Alias kept for the name used in the W4 brief.
export const buildBreadBar = buildBreadMesh;

// ---- Rada (radar pickup) ----------------------------------------------------
// Small handheld device: dark body, green screen and a short antenna. Shared geometry/material.
let radaShared = null;
function getRadaShared() {
  if (radaShared) return radaShared;
  radaShared = {
    bodyGeo: flag(new THREE.BoxGeometry(0.34, 0.22, 0.1)),
    screenGeo: flag(new THREE.PlaneGeometry(0.26, 0.13)),
    antGeo: flag(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 6)),
    bodyMat: flag(new THREE.MeshLambertMaterial({ color: 0x2a2f2a })),
    screenMat: flag(new THREE.MeshBasicMaterial({ color: 0x35ff6a })),
    screenMatP: flag(new THREE.MeshBasicMaterial({ color: 0xffffff })),
    antMat: flag(new THREE.MeshLambertMaterial({ color: 0x9aa09a })),
  };
  return radaShared;
}

export function buildRadaMesh(variant = 'players') {
  const s = getRadaShared();
  const screenMat = variant === 'pieces' ? s.screenMatP : s.screenMat;
  const g = new THREE.Group();
  g.name = 'rada';
  const body = new THREE.Mesh(s.bodyGeo, s.bodyMat);
  const front = new THREE.Mesh(s.screenGeo, screenMat);
  front.position.set(0, 0, 0.052);
  const back = front.clone();
  back.position.z = -0.052;
  back.rotation.y = Math.PI;
  const ant = new THREE.Mesh(s.antGeo, s.antMat);
  ant.position.set(0.12, 0.2, 0);
  g.add(body, front, back, ant);
  return g;
}

// ---- Monster Mango Loco (can) ---------------------------------------------------------------
// Surface of revolution whose silhouette comes from the product photo (profile: [radius fraction
// of the can's max width, height fraction]). The photo itself is the label: UVs are projected the
// way the photo was taken (u = 0.5 + x / width, v = y / height), so the front matches the photo and
// the back shows it mirrored. Silver lid, rim and pull tab are separate meshes. Shared singletons.

export const CAN_HEIGHT = 0.5;
const CAN_ASPECT = 179 / 436; // photo crop: width / height
const CAN_PROFILE = [
  [0.62, 0.0], [0.70, 0.025], [0.83, 0.055], [0.91, 0.085], [0.925, 0.14], [0.93, 0.25], [0.94, 0.36],
  [0.95, 0.47], [0.96, 0.6], [0.972, 0.75], [0.983, 0.80], [0.983, 0.89], [0.95, 0.917], [0.86, 0.945],
  [0.83, 0.972], [0.80, 1.0],
];

let canShared = null;
function getCanShared() {
  if (canShared) return canShared;
  const H = CAN_HEIGHT;
  const Wm = CAN_ASPECT * H; // model width of the photo crop
  const pts = [new THREE.Vector2(0, 0)];
  for (const [f, y] of CAN_PROFILE) pts.push(new THREE.Vector2((f * Wm) / 2, y * H));
  pts.push(new THREE.Vector2(0, H));
  const bodyGeo = new THREE.LatheGeometry(pts, 56);
  const pos = bodyGeo.attributes.position;
  const uv = bodyGeo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, 0.5 + pos.getX(i) / Wm, pos.getY(i) / H);
  }
  uv.needsUpdate = true;
  bodyGeo.computeVertexNormals();

  const tex = new THREE.Texture();
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData.shared = true;
  const img = new Image();
  img.onload = () => {
    tex.image = img;
    tex.needsUpdate = true;
  };
  img.onerror = () => console.warn('monster can texture failed to load');
  img.src = `${import.meta.env.BASE_URL}assets/img/monster-can.webp`;

  const topR = 0.8 * Wm / 2;
  canShared = {
    bodyGeo: flag(bodyGeo),
    lidGeo: flag(new THREE.CylinderGeometry(topR * 0.93, topR * 0.93, 0.004, 40)),
    rimGeo: flag(new THREE.TorusGeometry(topR, 0.0045, 8, 40)),
    tabGeo: flag(new THREE.BoxGeometry(topR * 0.55, 0.003, topR * 0.9)),
    ringGeo: flag(new THREE.TorusGeometry(topR * 0.22, 0.0025, 6, 14)),
    bodyMat: flag(new THREE.MeshPhongMaterial({ map: tex, shininess: 70, specular: 0x666666 })),
    silverMat: flag(new THREE.MeshPhongMaterial({ color: 0xc9ced6, shininess: 90, specular: 0xffffff })),
    topR,
  };
  return canShared;
}

export function buildMonsterCan() {
  const s = getCanShared();
  const g = new THREE.Group();
  g.name = 'monster';
  const body = new THREE.Mesh(s.bodyGeo, s.bodyMat);
  body.name = 'canBody';
  const lid = new THREE.Mesh(s.lidGeo, s.silverMat);
  lid.position.y = CAN_HEIGHT - 0.002;
  const rim = new THREE.Mesh(s.rimGeo, s.silverMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = CAN_HEIGHT;
  const tab = new THREE.Mesh(s.tabGeo, s.silverMat);
  tab.position.set(0, CAN_HEIGHT + 0.002, -s.topR * 0.1);
  const ring = new THREE.Mesh(s.ringGeo, s.silverMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0, CAN_HEIGHT + 0.003, s.topR * 0.25);
  g.add(body, lid, rim, tab, ring);
  return g;
}

// Downed player: the avatar lies on the floor (head toward -Z of its own frame).
export function setDowned(avatar, on) {
  const u = avatar.userData;
  if (!!u.downed === !!on) return;
  u.downed = !!on;
  avatar.rotation.x = on ? -Math.PI / 2 : 0;
  avatar.position.y = on ? 0.16 : 0;
  avatar.position.z = on ? 0.9 : 0;
}

// ---- Locker (escondite) ---------------------------------------------------------------------
// Grey-green metal locker, origin on the floor at the wall: back z=0, front z=DEPTH (+Z is the wall
// normal, like the vending machine). Door with vent slots, handle and a number plate.
let lockerShared = null;
function getLockerShared() {
  if (lockerShared) return lockerShared;
  lockerShared = {
    body: flag(new THREE.MeshLambertMaterial({ color: 0x56655a })),
    door: flag(new THREE.MeshLambertMaterial({ color: 0x647466 })),
    dark: flag(new THREE.MeshLambertMaterial({ color: 0x0b0e0c })),
    metal: flag(new THREE.MeshLambertMaterial({ color: 0xb9bdb9 })),
    plate: flag(new THREE.MeshLambertMaterial({ color: 0xd8c25a })),
  };
  return lockerShared;
}

export function buildLocker() {
  const { WIDTH: W, HEIGHT: H, DEPTH: D } = CFG.LOCKER;
  const s = getLockerShared();
  const g = new THREE.Group();
  g.name = 'locker';
  const add = (w, h, d, mat, x, y, z, name) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.name = name;
    g.add(m);
    return m;
  };
  add(W, H, D, s.body, 0, H / 2, D / 2, 'body');
  add(W - 0.08, H - 0.16, 0.03, s.door, 0, H / 2, D + 0.015, 'door');
  for (let i = 0; i < 5; i++) add(W - 0.3, 0.025, 0.035, s.dark, 0, H - 0.3 - i * 0.07, D + 0.02, 'vent' + i);
  add(0.04, 0.2, 0.05, s.metal, W / 2 - 0.15, H * 0.5, D + 0.05, 'handle');
  add(0.12, 0.07, 0.035, s.plate, 0, H - 0.12, D + 0.02, 'plate');
  add(W + 0.02, 0.06, D + 0.02, s.dark, 0, 0.03, D / 2, 'base');
  return g;
}
