// Three.js views for the PLAN4 mobs and pickups: jaume, gerard, moto, fuet, pepinillos.
// Each view is { root, update(e, dt, timeSec), dispose() }. The orchestrator places root at
// (e.x, 0, e.z), sets root.rotation.y = e.ry and calls update each frame with the snapshot entity e
// ({id,k,x,y,z,ry,s,...}). Units: 1 unit = 1 m, y up. Billboards are THREE.Sprites (they face the camera).
// Works without a DOM: textures and canvas-drawn sprites are skipped when `document` is missing.
import * as THREE from 'three';

const BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
const HAS_DOM = typeof document !== 'undefined';
const TAU = Math.PI * 2;

// ---- shared, reusable GPU objects (flagged so disposal skips them) ---------------------------
const shared = new Map();
function getShared(key, make) {
  let o = shared.get(key);
  if (!o) {
    o = make();
    o.userData.shared = true;
    shared.set(key, o);
  }
  return o;
}

// ---- textures ---------------------------------------------------------------------------------
function photoTexture(name) {
  if (!HAS_DOM) return null;
  return getShared('tex:' + name, () => {
    const tex = new THREE.TextureLoader().load(`${BASE}assets/img/${name}.webp`);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  });
}

// Soft round dot used for halos and dust puffs (white, tinted by SpriteMaterial.color).
function softDotTexture() {
  if (!HAS_DOM) return null;
  return getShared('tex:softdot', () => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const g = cv.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.5, 'rgba(255,255,255,0.6)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  });
}

// Music note glyph for Gerard's trumpet notes.
function noteTexture() {
  if (!HAS_DOM) return null;
  return getShared('tex:note', () => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const g = cv.getContext('2d');
    g.font = 'bold 52px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#ffe27a';
    g.fillText('♪', 32, 34);
    return new THREE.CanvasTexture(cv);
  });
}

// Radioactive trefoil on a bright green label.
function radiationTexture() {
  if (!HAS_DOM) return null;
  return getShared('tex:radiation', () => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const g = cv.getContext('2d');
    g.fillStyle = '#7dff4a';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#0d1a06';
    for (let i = 0; i < 3; i++) {
      const a0 = -Math.PI / 2 + (i * TAU) / 3;
      g.beginPath();
      g.moveTo(64, 64);
      g.arc(64, 64, 56, a0 - Math.PI / 6, a0 + Math.PI / 6);
      g.closePath();
      g.fill();
    }
    g.beginPath();
    g.arc(64, 64, 12, 0, TAU);
    g.fill();
    return new THREE.CanvasTexture(cv);
  });
}

// Sprite that keeps its bottom at the origin and is scaled to `h` metres high once its image is known.
// Returns a fitter: call it each frame; it returns true when the final size has been applied.
function bottomSprite(map, h, opts = {}) {
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map, transparent: true, alphaTest: 0.1, fog: true, ...opts }),
  );
  sprite.center.set(0.5, 0);
  sprite.scale.set(h, h, 1);
  const fit = () => {
    const img = map && map.image;
    if (!img || !img.width || !img.height) return false;
    sprite.scale.set((h * img.width) / img.height, h, 1);
    return true;
  };
  return { sprite, fit };
}

function haloSprite(color, opacity, size) {
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: softDotTexture(),
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: true,
    }),
  );
  sprite.scale.set(size, size, 1);
  return sprite;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Wraps a built root with the common { root, update, dispose } interface.
// `step(e, dt, t)` animates the view; `fits` are sprite fitters run until they report done.
function makeView(root, step, fits = []) {
  let pending = fits;
  return {
    root,
    update(e, dt, timeSec) {
      if (pending.length) pending = pending.filter((f) => !f());
      step(e, dt, timeSec);
    },
    dispose() {
      root.traverse((o) => {
        if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of mats) if (!m.userData?.shared) m.dispose();
      });
      if (root.parent) root.parent.remove(root);
    },
  };
}

// ---- jaume: the teacher. Photo face on top of a dark box torso; sways while waiting. -----------
function buildJaume() {
  const root = new THREE.Group();
  root.name = 'mob:jaume';
  const body = new THREE.Group();
  root.add(body);

  const torso = new THREE.Mesh(
    getShared('jaume:torso', () => new THREE.BoxGeometry(0.42, 0.85, 0.24)),
    getShared('jaume:torsoMat', () => new THREE.MeshLambertMaterial({ color: 0x1d1d22 })),
  );
  torso.position.y = 0.425;
  body.add(torso);

  const tex = photoTexture('jaume');
  const { sprite: face, fit } = bottomSprite(tex, 0.85);
  face.position.y = 0.85;
  body.add(face);

  return makeView(
    root,
    (e, dt, t) => {
      // Gentle sway while the 4 s head start runs; upright once it starts chasing.
      body.rotation.z = e.s === 'wait' ? Math.sin(t * 2.2) * 0.05 : 0;
    },
    [fit],
  );
}

// ---- gerard: trumpet player. Photo billboard bobbing, with music notes while playing. ----------
function buildGerard() {
  const root = new THREE.Group();
  root.name = 'mob:gerard';
  const bob = new THREE.Group();
  root.add(bob);

  const tex = photoTexture('gerard');
  const { sprite: body, fit } = bottomSprite(tex, 1.8);
  bob.add(body);

  const notes = [];
  const noteTex = noteTexture();
  for (let i = 0; i < 3; i++) {
    const mat = new THREE.SpriteMaterial({
      map: noteTex, transparent: true, depthWrite: false, fog: true, opacity: 0,
    });
    const s = new THREE.Sprite(mat);
    s.scale.set(0.28, 0.28, 1);
    s.visible = false;
    root.add(s);
    notes.push({ sprite: s, phase: i / 3 });
  }

  return makeView(
    root,
    (e, dt, t) => {
      bob.position.y = Math.sin(t * 2.4) * 0.04;
      const playing = e.s === 'play';
      for (const n of notes) {
        n.sprite.visible = playing;
        if (!playing) continue;
        const f = (t * 0.45 + n.phase) % 1; // each note rises and fades
        n.sprite.position.set(0.25 + Math.sin((t + n.phase * 6) * 1.7) * 0.08, 1.55 + f * 0.9, 0.05);
        n.sprite.material.opacity = 1 - f;
      }
    },
    [fit],
  );
}

// ---- moto: photo billboard, shakes when revving/charging, tilts when stalled, dust behind. ------
const DUST_N = 6;
const DUST_LIFE = 0.8; // s

function buildMoto() {
  const root = new THREE.Group();
  root.name = 'mob:moto';
  const tex = photoTexture('moto');
  const { sprite: bike, fit } = bottomSprite(tex, 2.2);
  bike.position.y = 0.0;
  root.add(bike);

  const dustTex = softDotTexture();
  const dust = [];
  for (let i = 0; i < DUST_N; i++) {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: dustTex, color: 0xbba98a, transparent: true, opacity: 0, depthWrite: false, fog: true,
      }),
    );
    s.visible = false;
    root.add(s);
    dust.push({ sprite: s, life: 1, seed: 0 }); // life >= 1 means dead
  }
  let spawnAcc = 0;
  let next = 0;

  return makeView(
    root,
    (e, dt, t) => {
      const moving = e.s === 'rev' || e.s === 'charge';
      bike.position.x = moving ? Math.sin(t * 45) * 0.03 : 0; // engine shake
      bike.material.rotation = e.s === 'stall' ? 0.18 : 0; // tilted over when stalled

      spawnAcc += dt;
      if (moving && spawnAcc > 0.09) {
        spawnAcc = 0;
        dust[next].life = 0;
        dust[next].seed = t;
        next = (next + 1) % DUST_N;
      }
      for (const d of dust) {
        if (d.life >= 1) {
          d.sprite.visible = false;
          continue;
        }
        d.life = Math.min(1, d.life + dt / DUST_LIFE);
        const a = d.life;
        d.sprite.visible = true;
        d.sprite.position.set(Math.sin(d.seed * 9) * 0.12, 0.25 + a * 0.3, 0.7 + a * 1.2);
        d.sprite.scale.setScalar(0.35 + a * 0.9);
        d.sprite.material.opacity = 0.6 * (1 - a);
      }
    },
    [fit],
  );
}

// ---- fuet: long thin cured sausage lying on the floor, spinning slowly, shrinks when eaten. -----
function buildFuet() {
  const root = new THREE.Group();
  root.name = 'mob:fuet';
  const spinner = new THREE.Group();
  spinner.position.y = 0.035;
  root.add(spinner);

  const sausageMat = getShared('fuet:mat', () => new THREE.MeshLambertMaterial({ color: 0xb9825a }));
  const endMat = getShared('fuet:end', () => new THREE.MeshLambertMaterial({ color: 0x5a3420 }));
  const body = new THREE.Mesh(
    getShared('fuet:body', () => new THREE.CylinderGeometry(0.035, 0.035, 0.5, 12, 1)),
    [sausageMat, endMat, endMat], // groups: side, top cap, bottom cap
  );
  body.rotation.z = Math.PI / 2; // lying along X
  spinner.add(body);

  const mouldGeo = getShared('fuet:mould', () => new THREE.SphereGeometry(0.008, 6, 4));
  const mouldMat = getShared('fuet:mouldMat', () => new THREE.MeshLambertMaterial({ color: 0xf2efe4 }));
  for (let k = 0; k < 7; k++) {
    const a = k * 2.3 + 0.4; // deterministic spread around the sausage
    const m = new THREE.Mesh(mouldGeo, mouldMat);
    m.position.set(Math.cos(a) * 0.0355, -0.2 + (k / 6) * 0.4, Math.sin(a) * 0.0355);
    body.add(m);
  }

  let eatT = 0;
  return makeView(root, (e, dt) => {
    if (e.s === 'eaten') {
      eatT += dt * 1000;
      spinner.scale.setScalar(Math.max(0.001, 1 - eatT / 350));
    }
    spinner.rotation.y += dt * 0.9;
  });
}

// ---- pepinillos: radioactive jar with green pickles, a trefoil label and a green glow. ---------
function buildPepinillos() {
  const root = new THREE.Group();
  root.name = 'mob:pepinillos';
  const bob = new THREE.Group();
  root.add(bob);
  const spinner = new THREE.Group();
  bob.add(spinner);

  const glass = new THREE.Mesh(
    getShared('jar:glass', () => new THREE.CylinderGeometry(0.12, 0.12, 0.3, 20, 1, true)),
    getShared('jar:glassMat', () => new THREE.MeshLambertMaterial({
      color: 0xbfe8c8, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide,
    })),
  );
  glass.position.y = 0.15;
  spinner.add(glass);

  const lid = new THREE.Mesh(
    getShared('jar:lid', () => new THREE.CylinderGeometry(0.125, 0.125, 0.04, 20)),
    getShared('jar:lidMat', () => new THREE.MeshLambertMaterial({ color: 0x2c3a2c })),
  );
  lid.position.y = 0.32;
  spinner.add(lid);

  const pickleGeo = getShared('jar:pickle', () => new THREE.CapsuleGeometry(0.02, 0.06, 4, 8));
  const pickleMat = getShared('jar:pickleMat', () => new THREE.MeshLambertMaterial({ color: 0x3f8f2a }));
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4;
    const p = new THREE.Mesh(pickleGeo, pickleMat);
    p.position.set(Math.cos(a) * 0.07, 0.05 + ((i * 37) % 21) / 21 * 0.2, Math.sin(a) * 0.07);
    p.rotation.set(0.6 * i, a, 0.9);
    spinner.add(p);
  }

  const labelMat = getShared('jar:labelMat', () => new THREE.MeshBasicMaterial({
    map: radiationTexture(), fog: true, side: THREE.DoubleSide,
  }));
  const labelGeo = getShared('jar:labelGeo', () => new THREE.PlaneGeometry(0.16, 0.16));
  for (const ry of [0, Math.PI]) {
    const label = new THREE.Mesh(labelGeo, labelMat);
    label.position.set(0, 0.15, 0.122);
    label.rotation.y = ry;
    spinner.add(label);
  }

  const core = new THREE.Mesh(
    getShared('jar:core', () => new THREE.SphereGeometry(0.035, 8, 6)),
    getShared('jar:coreMat', () => new THREE.MeshBasicMaterial({ color: 0x7dff5a, fog: false })),
  );
  core.position.y = 0.15;
  spinner.add(core);

  const halo = haloSprite(0x6dff4a, 0.5, 1.2);
  halo.position.y = 0.15;
  bob.add(halo);

  return makeView(root, (e, dt, t) => {
    bob.position.y = 0.32 + Math.sin(t * 2) * 0.05;
    spinner.rotation.y += dt * 1.2;
    halo.material.opacity = 0.45 + 0.15 * Math.sin(t * 3);
  });
}

const BUILDERS = {
  jaume: buildJaume,
  gerard: buildGerard,
  moto: buildMoto,
  fuet: buildFuet,
  pepinillos: buildPepinillos,
};

// Builds the view for a mob/pickup kind. Throws for unknown kinds.
export function createMobView(kind) {
  const build = BUILDERS[kind];
  if (!build) throw new Error(`createMobView: unknown kind "${kind}"`);
  return build();
}

export const MOB_VIEW_KINDS = Object.freeze(Object.keys(BUILDERS));
