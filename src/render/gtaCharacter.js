import * as THREE from 'three';
import { CFG } from '../config.js';
import { FACE_COUNT, loadFaceTexture } from './models.js';

// GTA 3 (2001) style low-poly pedestrian. Flat-shaded, about 1.83 m tall.
// Origin at the feet, facing local -Z (the figure's right hand is on +X).
// Hierarchy: root group -> rig (lifted and tipped when downed) -> body parts.

const SKIN_HEX = 0xf1c9a5;
const JEANS_HEX = 0x1f2a44;
const SHOE_HEX = 0x1a1412;
const HAIR_HEX = 0x1b1410;
const HEAD = 0.21;
const ARM_SWING = 0.8;
const LIMB_EASE_PER_S = 12;
const RIG_DOWN_LIFT = 0.2; // clears the toes and the front of the body when tipped on the floor

const HIP_Y = 0.9;
const HIP_X = 0.1;
const SHOULDER_Y = 1.46;
const SHOULDER_X = 0.27;
const HEAD_Y = 1.72;

let shared = null;
const faceMaterials = new Array(FACE_COUNT).fill(null);

function flag(obj) {
  obj.userData.shared = true;
  return obj;
}

function getShared() {
  if (shared) return shared;
  const jacketMats = new Map();
  const torsoGeo = new THREE.BoxGeometry(0.36, 0.52, 0.22);
  // Taper: wider at the shoulders (top), narrower at the waist.
  const pos = torsoGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y > 0) {
      pos.setX(i, pos.getX(i) * 1.18);
      pos.setZ(i, pos.getZ(i) * 1.12);
    }
  }
  pos.needsUpdate = true;

  // Limb geometries are pivoted at their top end (the joint).
  const thighGeo = new THREE.BoxGeometry(0.17, 0.42, 0.18).translate(0, -0.21, 0);
  const shinGeo = new THREE.BoxGeometry(0.15, 0.4, 0.16).translate(0, -0.2, 0);
  const upperArmGeo = new THREE.BoxGeometry(0.12, 0.3, 0.13).translate(0, -0.15, 0);
  const forearmGeo = new THREE.BoxGeometry(0.1, 0.26, 0.11).translate(0, -0.13, 0);

  shared = {
    torsoGeo: flag(torsoGeo),
    pelvisGeo: flag(new THREE.BoxGeometry(0.38, 0.16, 0.22)),
    thighGeo: flag(thighGeo),
    shinGeo: flag(shinGeo),
    shoeGeo: flag(new THREE.BoxGeometry(0.15, 0.08, 0.26)),
    upperArmGeo: flag(upperArmGeo),
    forearmGeo: flag(forearmGeo),
    handGeo: flag(new THREE.BoxGeometry(0.09, 0.1, 0.08)),
    neckGeo: flag(new THREE.BoxGeometry(0.09, 0.1, 0.09)),
    headGeo: flag(new THREE.BoxGeometry(HEAD, HEAD, HEAD)),
    hairGeo: flag(new THREE.BoxGeometry(HEAD * 1.06, HEAD * 0.3, HEAD * 1.06)),
    faceGeo: flag(new THREE.PlaneGeometry(HEAD, HEAD)),
    skinMat: flag(new THREE.MeshLambertMaterial({ color: SKIN_HEX, flatShading: true })),
    jeansMat: flag(new THREE.MeshLambertMaterial({ color: JEANS_HEX, flatShading: true })),
    shoeMat: flag(new THREE.MeshLambertMaterial({ color: SHOE_HEX, flatShading: true })),
    hairMat: flag(new THREE.MeshLambertMaterial({ color: HAIR_HEX, flatShading: true })),
    faceMaterial(index) {
      const i = ((Math.floor(index) % FACE_COUNT) + FACE_COUNT) % FACE_COUNT;
      if (!faceMaterials[i]) {
        faceMaterials[i] = flag(
          new THREE.MeshBasicMaterial({ map: loadFaceTexture(i), transparent: true, alphaTest: 0.5 }),
        );
      }
      return faceMaterials[i];
    },
    jacketMat(colorHex) {
      const key = new THREE.Color(colorHex ?? '#ffffff').getHex();
      let m = jacketMats.get(key);
      if (!m) {
        m = flag(new THREE.MeshLambertMaterial({ color: key, flatShading: true }));
        jacketMats.set(key, m);
      }
      return m;
    },
  };
  return shared;
}

function mesh(geo, mat, x, y, z, name) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (name) m.name = name;
  return m;
}

// Pedestrian with a jacket in colorHex and photo face index faceIndex (0..FACE_COUNT-1).
// Shared geometry and materials are flagged userData.shared (disposeTree keeps them).
export function buildGtaCharacter(colorHex, faceIndex = 0) {
  const s = getShared();
  const jacket = s.jacketMat(colorHex);
  const root = new THREE.Group();
  root.name = 'gtaCharacter';
  const rig = new THREE.Group();
  rig.name = 'rig';
  root.add(rig);

  // Legs: thigh pivots at the hip, shin pivots at the knee, shoe hangs off the shin.
  const legs = {};
  for (const [side, sx] of [['L', -HIP_X], ['R', HIP_X]]) {
    const thigh = mesh(s.thighGeo, s.jeansMat, sx, HIP_Y, 0, `thigh${side}`);
    const shin = mesh(s.shinGeo, s.jeansMat, 0, -0.42, 0, `shin${side}`);
    const shoe = mesh(s.shoeGeo, s.shoeMat, 0, -0.44, -0.05, `shoe${side}`);
    shin.add(shoe);
    thigh.add(shin);
    rig.add(thigh);
    legs[side] = { thigh, shin };
  }

  // Pelvis and torso.
  const pelvis = mesh(s.pelvisGeo, s.jeansMat, 0, 0.92, 0, 'pelvis');
  const torso = mesh(s.torsoGeo, jacket, 0, 1.24, 0, 'torso');
  rig.add(pelvis, torso);

  // Neck and head. The hair cap sits on the top of the head, over the face plane.
  const neck = mesh(s.neckGeo, s.skinMat, 0, 1.56, 0, 'neck');
  const head = mesh(s.headGeo, s.skinMat, 0, HEAD_Y, 0, 'head');
  const hair = mesh(s.hairGeo, s.hairMat, 0, HEAD * 0.35, 0, 'hair');
  const face = mesh(s.faceGeo, s.faceMaterial(faceIndex), 0, 0, -(HEAD / 2 + 0.001), 'face');
  face.rotation.y = Math.PI; // visible from -Z
  head.add(hair, face);
  rig.add(neck, head);

  // Arms: upper arm and forearm in the jacket colour, hand in skin.
  const arms = {};
  for (const [side, sx] of [['L', -SHOULDER_X], ['R', SHOULDER_X]]) {
    const upper = mesh(s.upperArmGeo, jacket, sx, SHOULDER_Y, 0, `armUpper${side}`);
    const fore = mesh(s.forearmGeo, jacket, 0, -0.3, 0, `armLower${side}`);
    const hand = mesh(s.handGeo, s.skinMat, 0, -0.31, 0, `hand${side}`);
    fore.add(hand);
    upper.add(fore);
    rig.add(upper);
    arms[side] = { upper, fore };
  }

  root.userData.parts = {
    torso,
    head,
    neck,
    pelvis,
    armL: arms.L.upper,
    armR: arms.R.upper,
    foreL: arms.L.fore,
    foreR: arms.R.fore,
    legL: legs.L.thigh,
    legR: legs.R.thigh,
    shinL: legs.L.shin,
    shinR: legs.R.shin,
  };
  root.userData.rig = rig;
  root.userData.phase = 0;
  root.userData.idleW = 0;
  root.userData.downed = false;
  return root;
}

// Walk cycle with elbow and knee bend, plus idle breathing. speed in m/s; dt in s;
// timeSec is a running clock. Limbs ease toward their targets, so starts and stops blend.
export function animateGtaCharacter(group, speed, dt, timeSec) {
  const u = group.userData;
  const p = u.parts;
  if (!p) return;
  const step = Math.max(0, dt || 0);
  const sp = Math.max(0, speed || 0);
  const amp = Math.min(1, sp / CFG.RUN_SPEED) * 0.7;
  const moving = sp >= 0.3 && !u.downed;
  u.phase = (u.phase ?? 0) + step * (moving ? sp : 0) * 2.4;
  const swing = Math.sin(u.phase);
  const k = Math.min(1, step * LIMB_EASE_PER_S);

  // Thigh swings forward on the positive side of the cycle; the knee bends on the way back.
  const legL = moving ? swing * amp : 0;
  const legR = moving ? -swing * amp : 0;
  const targets = {
    legL,
    legR,
    armL: moving ? -swing * ARM_SWING * amp : 0,
    armR: moving ? swing * ARM_SWING * amp : 0,
    shinL: moving ? -Math.max(0, -legL) * 0.9 - 0.05 * amp : 0,
    shinR: moving ? -Math.max(0, -legR) * 0.9 - 0.05 * amp : 0,
    foreL: moving ? -(0.25 + 0.35 * amp) : -0.12,
    foreR: moving ? -(0.25 + 0.35 * amp) : -0.12,
  };
  // Elbows stay slightly bent when idle and bend more the faster the walk.
  const pairs = {
    legL: p.legL, legR: p.legR, armL: p.armL, armR: p.armR,
    shinL: p.shinL, shinR: p.shinR, foreL: p.foreL, foreR: p.foreR,
  };
  for (const name of Object.keys(pairs)) {
    const limb = pairs[name];
    limb.rotation.x += (targets[name] - limb.rotation.x) * k;
  }

  // Breathing fades in when idle and out when moving.
  const idleTarget = moving || u.downed ? 0 : 1;
  u.idleW = (u.idleW ?? 0) + (idleTarget - (u.idleW ?? 0)) * Math.min(1, step * 6);
  const breath = 0.02 * Math.sin(timeSec * 2.2) * u.idleW;
  p.torso.scale.y = 1 + breath;
  p.neck.position.y = 1.56 + breath * 0.5;
  p.head.position.y = HEAD_Y + breath * 0.5;
}

// Lays the body flat (face down, feet at the origin, head towards -Z) or stands it up.
// Only the rig is tipped, so the root group keeps its own position and heading.
export function setGtaDowned(group, on) {
  const u = group.userData;
  const down = !!on;
  if (u.downed === down) return;
  u.downed = down;
  const rig = u.rig;
  if (!rig) return;
  rig.rotation.x = down ? -Math.PI / 2 : 0;
  rig.position.y = down ? RIG_DOWN_LIFT : 0;
  if (!down) return;
  // Relax the limbs so the tipped body does not keep its walk pose.
  for (const name of ['legL', 'legR', 'armL', 'armR', 'shinL', 'shinR', 'foreL', 'foreR']) {
    u.parts[name].rotation.x = 0;
  }
}
