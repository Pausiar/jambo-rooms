import * as THREE from 'three';
import { CFG } from '../config.js';
import { buildCableModel } from '../render/models.js';
import { lightZone } from './zones.js';
import { makeWallpaperTexture, makeCarpetTexture, makeCeilingTexture } from './textures.js';
import { createSchoolKit, buildSchoolProps } from '../render/schoolMaterials.js';

// Client-side chunk renderer: walls (instanced boxes), floor and ceiling planes,
// ceiling light panels (instanced), hanging cables, and a small pool of
// PointLights that follow the nearest working lights to the camera.
//
// tex (optional): { wallpaper, carpet, ceiling } THREE.Texture objects.
// Missing entries are generated here and disposed with the renderer.

const CELL = CFG.CELL;
const CHUNK_W = CFG.CHUNK_CELLS * CFG.CELL; // metres per chunk side
const WALL_H = CFG.WALL_H;
const PANEL_Y = WALL_H - 0.025;
const UV_REPEAT = 16;                       // 32 m plane / 16 = one texture tile per cell
const REBUILD_PER_FRAME = 2;
const PICK_INTERVAL = 0.25;                 // seconds between light pool reassignments
const CABLE_ANIM_S = 0.4;
const CABLE_STRETCH = 0.4;                  // peak scale 1.4
const LIGHT_INTENSITY = 2.2;
const LIGHT_DISTANCE = 9;
const LIGHT_DECAY = 2;
const LIGHT_HEIGHT = WALL_H - 0.3;
const LIGHT_COLOR = 0xffd9a0;
const PANEL_ON = new THREE.Color(0xfff0c0);
const PANEL_BROKEN = new THREE.Color(0x0d0c08);

const keyOf = (cx, cz) => cx + ',' + cz;

function scaleUV(geo, s) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s, uv.getY(i) * s);
  uv.needsUpdate = true;
}

function hashPhase(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return (h % 1000) / 1000 * Math.PI * 2;
}

// Per-light flicker factor: mostly 0.7..1 with occasional dropouts.
function flickerFactor(ph, t) {
  let f = 0.85 + 0.15 * Math.sin(t * 9.7 + ph) * Math.sin(t * 3.1 + ph * 2.0);
  if (Math.sin(t * 1.9 + ph * 5.0) > 0.985) f *= 0.25;
  return f;
}

// Hard flicker for the flickering zones: stutters between on and almost off.
function strongFlicker(ph, t) {
  const a = Math.sin(t * 17 + ph * 3) * Math.sin(t * 5.3 + ph);
  const b = Math.sin(t * 2.3 + ph * 7);
  return a > -0.15 && b > -0.55 ? 1 : 0.06;
}

export function createChunkRenderer(scene, world, tex) {
  const ownTextures = [];
  const texOr = (t, make) => {
    if (t) return t;
    const made = make();
    ownTextures.push(made);
    return made;
  };
  const wallTex = texOr(tex?.wallpaper, makeWallpaperTexture);
  const carpetTex = texOr(tex?.carpet, makeCarpetTexture);
  const ceilTex = texOr(tex?.ceiling, makeCeilingTexture);

  // Materials shared by all chunks (never disposed on chunk unload).
  const wallMat = new THREE.MeshLambertMaterial({ map: wallTex });
  const floorMat = new THREE.MeshLambertMaterial({ map: carpetTex });
  const ceilMat = new THREE.MeshLambertMaterial({ map: ceilTex });
  const panelMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  // Instituto look (school chunks only). Its materials are shared; its textures and geometries
  // are disposed with the renderer.
  const kit = createSchoolKit();
  const sharedMats = new Set([wallMat, floorMat, ceilMat, panelMat, ...kit.materials]);

  const pool = [];
  for (let i = 0; i < CFG.LIGHT_POOL; i++) {
    const light = new THREE.PointLight(LIGHT_COLOR, 0, LIGHT_DISTANCE, LIGHT_DECAY);
    scene.add(light);
    pool.push({ light, ref: null });
  }

  const chunks = new Map();   // "cx,cz" -> chunk record
  const cableMap = new Map(); // cable id -> cable entry
  const tmpColor = new THREE.Color();
  const tmpMatrix = new THREE.Matrix4();
  let pickT = PICK_INTERVAL;  // forces a pool refresh on the first update
  let disposed = false;

  function disposeObject(o) {
    if (o.isInstancedMesh) o.dispose();
    if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose(); // kit geometries are shared
    const m = o.material;
    if (m && !sharedMats.has(m)) m.dispose();
  }

  function buildChunk(cx, cz) {
    const data = world.getChunkData(cx, cz);
    const ox = cx * CHUNK_W;
    const oz = cz * CHUNK_W;
    const group = new THREE.Group();
    group.name = 'chunk_' + cx + '_' + cz;
    const ch = { cx, cz, key: keyOf(cx, cz), group, lights: [], panels: null, cables: [] };
    const school = !!data.school;

    // Floor and ceiling planes.
    const floorGeo = new THREE.PlaneGeometry(CHUNK_W, CHUNK_W);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.translate(ox + CHUNK_W / 2, 0, oz + CHUNK_W / 2);
    scaleUV(floorGeo, UV_REPEAT);
    const floor = new THREE.Mesh(floorGeo, school ? kit.floorMat : floorMat);
    floor.name = 'floor';

    const ceilGeo = new THREE.PlaneGeometry(CHUNK_W, CHUNK_W);
    ceilGeo.rotateX(Math.PI / 2);
    ceilGeo.translate(ox + CHUNK_W / 2, WALL_H, oz + CHUNK_W / 2);
    scaleUV(ceilGeo, UV_REPEAT);
    const ceil = new THREE.Mesh(ceilGeo, school ? kit.ceilMat : ceilMat);
    ceil.name = 'ceiling';
    group.add(floor, ceil);

    // Walls: one instanced box per solid wall cell (school desks, teacher desks and lockers are props).
    const wallCells = data.solids.filter((s) => s.k === undefined || s.k === 1);
    if (wallCells.length > 0) {
      const wallGeo = new THREE.BoxGeometry(CELL, WALL_H, CELL);
      const walls = new THREE.InstancedMesh(wallGeo, school ? kit.wallMat : wallMat, wallCells.length);
      walls.name = 'walls';
      wallCells.forEach((s, i) => {
        tmpMatrix.makeTranslation(
          world.cellCenter(s.gx), WALL_H / 2, world.cellCenter(s.gz),
        );
        walls.setMatrixAt(i, tmpMatrix);
      });
      walls.instanceMatrix.needsUpdate = true;
      group.add(walls);
    }

    // Ceiling light panels: one instance per light, dark when broken.
    if (data.lights.length > 0) {
      const panelGeo = new THREE.BoxGeometry(1, 0.05, 0.5);
      const panels = new THREE.InstancedMesh(panelGeo, panelMat, data.lights.length);
      panels.name = 'lights';
      data.lights.forEach((src, i) => {
        tmpMatrix.makeTranslation(src.x, PANEL_Y, src.z);
        panels.setMatrixAt(i, tmpMatrix);
        const zone = lightZone(world.seed, src.x, src.z);
        const L = {
          x: src.x, z: src.z, flicker: !!src.flicker || zone === 'flicker', broken: !!src.broken || zone === 'dark',
          strong: zone === 'flicker',
          chunk: ch, idx: i, phase: hashPhase(src.x + ',' + src.z),
          color: src.broken || zone === 'dark' ? PANEL_BROKEN : PANEL_ON,
        };
        panels.setColorAt(i, L.color);
        ch.lights.push(L);
      });
      panels.instanceMatrix.needsUpdate = true;
      panels.instanceColor.needsUpdate = true;
      ch.panels = panels;
      group.add(panels);
    }

    // School furniture (instanced per prop type).
    if (school) {
      for (const obj of buildSchoolProps(data.props, kit)) group.add(obj);
    }

    // Hanging cables.
    for (const cab of data.cables) {
      const obj = buildCableModel();
      obj.position.set(cab.x, WALL_H, cab.z);
      obj.userData.cableId = cab.id;
      const entry = {
        id: cab.id, x: cab.x, z: cab.z, obj,
        cableMesh: obj.getObjectByName('cable'),
        plugMesh: obj.getObjectByName('plug'),
        phase: hashPhase(cab.id), animT: -1, chunk: ch,
      };
      ch.cables.push(entry);
      cableMap.set(cab.id, entry);
      group.add(obj);
    }

    scene.add(group);
    chunks.set(ch.key, ch);
  }

  function unloadChunk(ch) {
    chunks.delete(ch.key);
    for (const slot of pool) if (slot.ref && slot.ref.chunk === ch) slot.ref = null;
    for (const c of ch.cables) cableMap.delete(c.id);
    scene.remove(ch.group);
    ch.group.traverse(disposeObject);
    ch.group.clear();
  }

  function setPanelColor(L, f) {
    const panels = L.chunk.panels;
    if (!panels) return;
    tmpColor.copy(L.color).multiplyScalar(f);
    panels.setColorAt(L.idx, tmpColor);
    panels.instanceColor.needsUpdate = true;
  }

  function releaseLight(L) {
    if (L.flicker && !L.broken) setPanelColor(L, 1);
  }

  // Reassign the pool to the nearest non-broken lights of the loaded chunks.
  function refreshPool(camX, camZ) {
    const cands = [];
    for (const ch of chunks.values()) {
      for (const L of ch.lights) {
        if (L.broken) continue;
        const dx = L.x - camX, dz = L.z - camZ;
        cands.push([dx * dx + dz * dz, L]);
      }
    }
    cands.sort((a, b) => a[0] - b[0]);
    const chosen = new Set();
    for (let i = 0; i < Math.min(pool.length, cands.length); i++) chosen.add(cands[i][1]);

    for (const slot of pool) {
      if (slot.ref && !chosen.has(slot.ref)) {
        releaseLight(slot.ref);
        slot.ref = null;
      }
    }
    for (const L of chosen) {
      if (pool.some((s) => s.ref === L)) continue;
      const slot = pool.find((s) => !s.ref);
      if (!slot) break;
      slot.ref = L;
      slot.light.position.set(L.x, LIGHT_HEIGHT, L.z);
    }
  }

  function clearPool() {
    for (const slot of pool) {
      slot.ref = null;
      slot.light.intensity = 0;
    }
  }

  function unloadAll() {
    for (const ch of [...chunks.values()]) unloadChunk(ch);
    cableMap.clear();
    clearPool();
  }

  // Inactive (another dimension is shown): every loaded chunk and the pool lights are hidden.
  let active = true;
  function setActive(v) {
    active = !!v;
    for (const ch of chunks.values()) ch.group.visible = active;
    if (!active) clearPool();
  }

  function update(camX, camZ, dt, timeSec, radius) {
    if (disposed || !active) return;
    const step = Math.min(Math.max(dt || 0, 0), 0.1);
    const R = radius ?? CFG.RENDER_RADIUS_CHUNKS;
    const ccx = world.chunkOf(camX);
    const ccz = world.chunkOf(camZ);

    // Unload chunks outside the render square.
    for (const ch of [...chunks.values()]) {
      if (Math.abs(ch.cx - ccx) > R || Math.abs(ch.cz - ccz) > R) unloadChunk(ch);
    }

    // Build the nearest missing chunks, at most REBUILD_PER_FRAME per frame.
    const missing = [];
    for (let dx = -R; dx <= R; dx++) {
      for (let dz = -R; dz <= R; dz++) {
        const cx = ccx + dx, cz = ccz + dz;
        if (!chunks.has(keyOf(cx, cz))) missing.push([dx * dx + dz * dz, cx, cz]);
      }
    }
    missing.sort((a, b) => a[0] - b[0]);
    const nBuild = Math.min(REBUILD_PER_FRAME, missing.length);
    for (let i = 0; i < nBuild; i++) buildChunk(missing[i][1], missing[i][2]);

    // Light pool.
    pickT += step;
    if (pickT >= PICK_INTERVAL) {
      pickT = 0;
      refreshPool(camX, camZ);
    }
    for (const slot of pool) {
      const L = slot.ref;
      if (!L) {
        slot.light.intensity = 0;
        continue;
      }
      let f = 1;
      if (L.flicker && !L.broken) {
        f = L.strong ? strongFlicker(L.phase, timeSec) : flickerFactor(L.phase, timeSec);
        setPanelColor(L, f);
      }
      slot.light.intensity = LIGHT_INTENSITY * f;
    }

    // Cables: gentle sway from the ceiling pivot, plus the stretch animation.
    for (const entry of cableMap.values()) {
      const ph = entry.phase;
      entry.obj.rotation.x = Math.sin(timeSec * 0.8 + ph) * 0.03;
      entry.obj.rotation.z = Math.sin(timeSec * 1.1 + ph * 1.7) * 0.04;
      if (entry.animT >= 0) {
        entry.animT += step;
        const p = entry.animT / CABLE_ANIM_S;
        if (p >= 1) {
          entry.animT = -1;
          setCableScale(entry, 1);
        } else {
          setCableScale(entry, 1 + CABLE_STRETCH * Math.sin(Math.PI * p));
        }
      }
    }
  }

  // Scales the cable so its top stays at the ceiling and the plug moves down with it.
  function setCableScale(entry, s) {
    const L = CFG.CABLE.LENGTH;
    entry.cableMesh.scale.y = s;
    entry.cableMesh.position.y = -L * s / 2;
    entry.plugMesh.position.y = -L * s - 0.0125;
  }

  function animateCable(id) {
    const entry = cableMap.get(id);
    if (entry) entry.animT = 0;
  }

  function getLoadedCables() {
    const out = [];
    for (const entry of cableMap.values()) out.push({ id: entry.id, x: entry.x, z: entry.z });
    return out;
  }

  function nearestLight(x, z) {
    let best = null;
    let bestD2 = Infinity;
    for (const ch of chunks.values()) {
      for (const L of ch.lights) {
        if (L.broken) continue;
        const dx = L.x - x, dz = L.z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = L;
        }
      }
    }
    return best ? { x: best.x, z: best.z } : null;
  }

  function setWorld(newWorld) {
    unloadAll();
    world = newWorld;
    pickT = PICK_INTERVAL;
  }

  function dispose() {
    if (disposed) return;
    unloadAll();
    for (const slot of pool) scene.remove(slot.light);
    pool.length = 0;
    for (const m of sharedMats) m.dispose();
    kit.dispose();
    for (const t of ownTextures) t.dispose();
    disposed = true;
  }

  return { setActive, update, animateCable, getLoadedCables, nearestLight, setWorld, dispose };
}
