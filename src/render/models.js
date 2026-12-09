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

// Remote player avatar: 1.4m cylinder body plus head box, origin at the feet.
export function buildPlayerAvatar(colorHex) {
  const g = new THREE.Group();
  g.name = 'avatar';
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.3, 0.3, 1.4, 10),
    new THREE.MeshLambertMaterial({ color: colorHex }),
  );
  body.position.y = 0.7;
  body.name = 'body';
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.28, 0.28),
    new THREE.MeshLambertMaterial({ color: 0xf1c9a5 }),
  );
  head.position.y = 1.65;
  head.name = 'head';
  g.add(body, head);
  return g;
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
