import * as THREE from 'three';
import { CFG } from '../config.js';
import { buildPoopMesh } from './models.js';

const EXPLOSION_URL = `${import.meta.env.BASE_URL}assets/img/cushion-explosion.webp`;
const EXPLOSION_ASPECT_FALLBACK = 736 / 1419; // width / height of cushion-explosion.webp
const EXPLOSION_SCALE_MIN = 0.5;
const EXPLOSION_SCALE_MAX = 3.5;
const FEATHER_COUNT = 40;
const FEATHER_LIFE_S = 1.6;
const FEATHER_GRAVITY = 2.5; // feathers float, so much lower than real gravity
const FEATHER_DRAG = 1.5;
const FEATHER_COLORS = [0xffffff, 0xffd6e8, 0xffb3d1];
const INK_COLOR = 0x1a3cff;
const INK_VARIANTS = 8;
const INK_BURST_COUNT = 24;
const INK_BURST_LIFE_S = 0.6;
const INK_BURST_DRAG = 0.8;

const _up = new THREE.Vector3(0, 0, 1);

function hashId(value) {
  const str = String(value);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Disposes a mesh subtree's geometries and materials (textures are left alone).
function disposeTree(obj) {
  obj.traverse((c) => {
    if (c.geometry) c.geometry.dispose();
    const m = c.material;
    if (Array.isArray(m)) m.forEach((x) => x.dispose());
    else if (m) m.dispose();
  });
}

export function createEffects(scene, tex) {
  const root = new THREE.Group();
  const decalGroup = new THREE.Group();
  const poopGroup = new THREE.Group();
  const fxGroup = new THREE.Group();
  root.add(decalGroup, poopGroup, fxGroup);
  scene.add(root);

  // Shared quad for every ink decal (decals own only their materials).
  const decalGeo = new THREE.PlaneGeometry(1, 1);
  let inkTextures = null;

  function inkTexture(variant) {
    if (!inkTextures) inkTextures = new Array(INK_VARIANTS).fill(undefined);
    if (inkTextures[variant] === undefined) {
      inkTextures[variant] = tex?.makeInkSplatTexture?.(variant) ?? null;
    }
    return inkTextures[variant];
  }

  let explosionTex = null;
  function getExplosionTex() {
    if (!explosionTex) explosionTex = tex?.loadImageTexture?.(EXPLOSION_URL) ?? null;
    return explosionTex;
  }

  // ---- Ink decals ---------------------------------------------------------

  const decals = []; // {id, mesh}, oldest first
  const decalIndex = new Map();

  function makeDecal(d) {
    const h = hashId(d.id);
    const map = inkTexture(h % INK_VARIANTS);
    const mat = new THREE.MeshBasicMaterial({
      map,
      color: map ? 0xffffff : INK_COLOR,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(decalGeo, mat);

    let nx = d.nx ?? 0;
    let ny = d.ny ?? 1;
    let nz = d.nz ?? 0;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const n = new THREE.Vector3(nx, ny, nz);

    // Plane normal is +Z locally; align it with the surface normal, then spin
    // around that normal by a deterministic per-id angle.
    mesh.quaternion.setFromUnitVectors(_up, n);
    mesh.rotateZ((h / 4294967296) * Math.PI * 2);
    mesh.position.set(d.x + nx * 0.01, d.y + ny * 0.01, d.z + nz * 0.01);
    return mesh;
  }

  function disposeDecal(entry) {
    decalGroup.remove(entry.mesh);
    entry.mesh.material.dispose();
  }

  function clearDecals() {
    for (const e of decals) disposeDecal(e);
    decals.length = 0;
    decalIndex.clear();
  }

  function addInkDecal(d) {
    if (!d || decalIndex.has(d.id)) return;
    const entry = { id: d.id, mesh: makeDecal(d) };
    decalGroup.add(entry.mesh);
    decals.push(entry);
    decalIndex.set(d.id, entry);
    while (decals.length > CFG.INK.MAX_DECALS) {
      const old = decals.shift();
      decalIndex.delete(old.id);
      disposeDecal(old);
    }
  }

  function setDecals(list) {
    clearDecals();
    for (const d of list ?? []) addInkDecal(d);
  }

  // ---- Poops --------------------------------------------------------------

  const poops = []; // {id, obj}, oldest first
  const poopIndex = new Map();

  function makePoop(p) {
    let obj = buildPoopMesh();
    if (!obj) {
      obj = new THREE.Mesh(
        new THREE.SphereGeometry(0.1, 8, 6),
        new THREE.MeshLambertMaterial({ color: 0x5a3a1a }),
      );
    }
    obj.position.set(p.x, 0, p.z);
    obj.rotation.y = (hashId(p.id) / 4294967296) * Math.PI * 2;
    return obj;
  }

  function removePoopEntry(entry) {
    poopGroup.remove(entry.obj);
    disposeTree(entry.obj);
  }

  function clearPoops() {
    for (const e of poops) removePoopEntry(e);
    poops.length = 0;
    poopIndex.clear();
  }

  function addPoop(p) {
    if (!p || poopIndex.has(p.id)) return;
    const entry = { id: p.id, obj: makePoop(p) };
    poopGroup.add(entry.obj);
    poops.push(entry);
    poopIndex.set(p.id, entry);
    while (poops.length > CFG.DOG.POOP_MAX) {
      const old = poops.shift();
      poopIndex.delete(old.id);
      removePoopEntry(old);
    }
  }

  function setPoops(list) {
    clearPoops();
    for (const p of list ?? []) addPoop(p);
  }

  // ---- Particles ----------------------------------------------------------

  // Short-lived Points cloud. Entries live in `bursts` until their life ends.
  const bursts = [];

  function spawnBurst(o) {
    const n = o.count;
    const pos = new Float32Array(n * 3);
    const vel = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = lerp(o.speedMin, o.speedMax, Math.random());
      const up = lerp(o.upMin, o.upMax, Math.random());
      vel[i * 3] = Math.cos(ang) * sp;
      vel[i * 3 + 1] = up;
      vel[i * 3 + 2] = Math.sin(ang) * sp;
      pos[i * 3] = o.x;
      pos[i * 3 + 1] = o.y;
      pos[i * 3 + 2] = o.z;
      const c = new THREE.Color(o.colors[i % o.colors.length]);
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: o.size,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(geo, mat);
    fxGroup.add(points);
    bursts.push({ points, geo, mat, pos, vel, age: 0, life: o.life, gravity: o.gravity, drag: o.drag });
  }

  function removeBurst(b) {
    fxGroup.remove(b.points);
    b.geo.dispose();
    b.mat.dispose();
  }

  // ---- Explosions ---------------------------------------------------------

  const sprites = []; // {sprite, mat, age, ttl, x, y, z}

  function explosion(x, y, z) {
    const mat = new THREE.SpriteMaterial({
      map: getExplosionTex(),
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    const sprite = new THREE.Sprite(mat);
    fxGroup.add(sprite);
    sprites.push({
      sprite,
      mat,
      age: 0,
      ttl: CFG.CUSHION.FX_MS / 1000,
      x,
      y,
      z,
    });

    spawnBurst({
      count: FEATHER_COUNT,
      x,
      y,
      z,
      colors: FEATHER_COLORS,
      size: 0.14,
      speedMin: 0.8,
      speedMax: 2.6,
      upMin: 1.5,
      upMax: 3.5,
      gravity: FEATHER_GRAVITY,
      drag: FEATHER_DRAG,
      life: FEATHER_LIFE_S,
    });
  }

  function inkBurst(x, y, z) {
    spawnBurst({
      count: INK_BURST_COUNT,
      x,
      y,
      z,
      colors: [INK_COLOR],
      size: 0.08,
      speedMin: 1,
      speedMax: 2.5,
      upMin: 1,
      upMax: 3,
      gravity: CFG.GRAVITY,
      drag: INK_BURST_DRAG,
      life: INK_BURST_LIFE_S,
    });
  }

  // ---- Frame update -------------------------------------------------------

  function update(dt = 0, _camera) {
    for (let i = sprites.length - 1; i >= 0; i--) {
      const s = sprites[i];
      s.age += dt;
      const t = Math.min(1, s.age / s.ttl);
      if (t >= 1) {
        fxGroup.remove(s.sprite);
        s.mat.dispose();
        sprites.splice(i, 1);
        continue;
      }
      // ease-out growth, linear fade
      const grow = 1 - (1 - t) * (1 - t);
      const h = lerp(EXPLOSION_SCALE_MIN, EXPLOSION_SCALE_MAX, grow);
      const aspect = s.mat.map?.userData?.aspect ?? EXPLOSION_ASPECT_FALLBACK;
      s.sprite.scale.set(h * aspect, h, 1);
      s.sprite.position.set(s.x, s.y + h / 2, s.z);
      s.mat.opacity = 1 - t;
    }

    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.age += dt;
      if (b.age >= b.life) {
        removeBurst(b);
        bursts.splice(i, 1);
        continue;
      }
      const damp = Math.exp(-b.drag * dt);
      const { pos, vel } = b;
      for (let k = 0; k < pos.length; k += 3) {
        vel[k] *= damp;
        vel[k + 1] = vel[k + 1] * damp - b.gravity * dt;
        vel[k + 2] *= damp;
        pos[k] += vel[k] * dt;
        pos[k + 1] += vel[k + 1] * dt;
        pos[k + 2] += vel[k + 2] * dt;
        if (pos[k + 1] < 0) {
          pos[k + 1] = 0;
          vel[k] *= 0.3;
          vel[k + 1] = 0;
          vel[k + 2] *= 0.3;
        }
      }
      b.geo.attributes.position.needsUpdate = true;
      // fade over the last 30% of the lifetime
      b.mat.opacity = Math.min(1, (b.life - b.age) / (b.life * 0.3));
    }
  }

  // ---- Reset / teardown ---------------------------------------------------

  function clearAll() {
    clearDecals();
    clearPoops();
    for (const s of sprites) {
      fxGroup.remove(s.sprite);
      s.mat.dispose();
    }
    sprites.length = 0;
    for (const b of bursts) removeBurst(b);
    bursts.length = 0;
  }

  function dispose() {
    clearAll();
    decalGeo.dispose();
    scene.remove(root);
  }

  return {
    setDecals,
    addInkDecal,
    setPoops,
    addPoop,
    explosion,
    inkBurst,
    clearAll,
    update,
    dispose,
  };
}
