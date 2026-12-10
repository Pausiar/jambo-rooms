import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLlosaRenderer } from '../../src/render/llosaRenderer.js';

// info falso (mismo formato que docs/PLAN4.md), sin depender de llosaWorld.
function fakeInfo() {
  return {
    size: 300,
    spawn: { x: 0, z: 200, yaw: 0 },
    lever: { x: 5, z: -3, ry: 0.5 },
    townHall: { x: 0, z: 0, w: 20, d: 14, h: 12, doorX: 0, doorZ: 7, ry: 0 },
    certificate: { x: -10, z: -10 },
    roads: [
      { n: 'Carrer Major', c: 'primary', width: 8, p: [[-200, 0], [-50, 0], [0, 0], [0, 120]] },
      { n: 'Carrer Estret', c: 'residential', width: 4, p: [[0, 0], [0, 100]] },
      { n: 'Senda', c: 'footway', width: 2, p: [[10, 10], [10, 40]] },
      { n: 'Anell', c: 'residential', width: 7, closed: true, p: [[60, 60], [90, 60], [90, 90], [60, 90]] },
    ],
    plazas: [
      { n: "Plaça d'Espanya", poly: [[-8, -8], [8, -8], [8, 8], [-8, 8]] },
      { n: 'Plaça Petita', poly: [[30, 30], [33, 30], [33, 33]] },
    ],
    buildings: [
      { x: -30, z: 20, w: 10, d: 8, h: 6, ry: 0, kind: 'house', color: 0xe8d3a8, roof: 0x8b4a32 },
      { x: 30, z: 20, w: 12, d: 12, h: 15, ry: 0.3, kind: 'block', color: 0xd9c7b0, roof: 0x9a9a9a },
      { x: 40, z: -30, w: 10, d: 10, h: 8, ry: 0, kind: 'church', color: 0xf0efe8, roof: 0x7a5a48 },
      { x: -40, z: -40, w: 10, d: 20, h: 5, ry: 0, kind: 'pool', color: 0xcfe0d8, roof: 0xd0d0d0 },
    ],
    trees: [{ x: 12, z: 12, s: 1 }, { x: -12, z: 9, s: 1.2 }, { x: 14, z: -9, s: 0.9 }],
    signs: [
      { x: 0, z: 50, ry: 0, text: 'AJUNTAMENT', kind: 'ayto' },
      { x: 0, z: 90, ry: Math.PI / 2, text: 'AJUNTAMENT', kind: 'ayto' },
      { x: 20, z: 40, ry: 0, text: 'Carrer Major', kind: 'street' },
    ],
  };
}

function meshesOf(group) {
  const out = [];
  group.traverse((o) => { if (o.isMesh || o.isInstancedMesh) out.push(o); });
  return out;
}

test('builds a single hidden group with the expected parts', () => {
  const scene = new THREE.Scene();
  const r = createLlosaRenderer(scene, fakeInfo());
  assert.ok(r.group instanceof THREE.Group);
  assert.equal(r.group.visible, false);
  assert.ok(scene.children.includes(r.group));
  const names = new Set(meshesOf(r.group).map((m) => m.name));
  for (const n of ['llosa-ground', 'llosa-walls', 'llosa-solid', 'llosa-trees-trunk', 'llosa-trees-canopy',
    'llosa-sign-poles', 'llosa-townhall-sign', 'llosa-flag-es', 'llosa-flag-val']) {
    assert.ok(names.has(n), `missing ${n}`);
  }
  assert.ok(r.group.getObjectByName('llosa-lever-arm'), 'lever arm missing');
  assert.ok(r.group.getObjectByName('llosa-lever-knob'), 'lever knob missing');
});

test('draw calls stay low and geometry is sane', () => {
  const scene = new THREE.Scene();
  const r = createLlosaRenderer(scene, fakeInfo());
  const meshes = meshesOf(r.group);
  assert.ok(meshes.length > 0 && meshes.length < 60, `draw calls: ${meshes.length}`);
  const walls = r.group.getObjectByName('llosa-walls');
  const pos = walls.geometry.attributes.position;
  assert.ok(pos.count > 0 && pos.count % 3 === 0, 'walls must be triangles');
  assert.ok(walls.geometry.attributes.uv && walls.geometry.attributes.normal);
  // Geometría estática (batches en coordenadas de mundo): ningún vértice bajo el suelo.
  for (const name of ['llosa-walls', 'llosa-solid']) {
    const g = r.group.getObjectByName(name).geometry;
    g.computeBoundingBox();
    assert.ok(g.boundingBox.min.y > -0.01, `${name} below ground`);
  }
  r.dispose();
});

test('plaza is flat at its height and lies in the xz plane of the world', () => {
  const scene = new THREE.Scene();
  const info = { size: 300, plazas: [{ n: 'Plaça Major', poly: [[0, 0], [4, 0], [4, 4], [0, 4]] }] };
  const r = createLlosaRenderer(scene, info);
  const solid = r.group.getObjectByName('llosa-solid');
  const p = solid.geometry.attributes.position;
  // Solo la plaza: radio < 5 m, así no salen bancos ni fuente.
  for (let i = 0; i < p.count; i++) {
    assert.ok(Math.abs(p.getY(i) - 0.04) < 1e-6, `y=${p.getY(i)}`);
    assert.ok(p.getX(i) >= -1e-6 && p.getX(i) <= 4 + 1e-6);
    assert.ok(p.getZ(i) >= -1e-6 && p.getZ(i) <= 4 + 1e-6, `z=${p.getZ(i)}`);
  }
  r.dispose();
});

test('dashed centre line only on wide roads', () => {
  const scene = new THREE.Scene();
  const wide = createLlosaRenderer(scene, { size: 300, roads: [{ n: 'a', c: 'primary', width: 8, p: [[0, 0], [0, 100]] }] });
  const narrow = createLlosaRenderer(scene, { size: 300, roads: [{ n: 'b', c: 'residential', width: 4, p: [[0, 0], [0, 100]] }] });
  const nWide = wide.group.getObjectByName('llosa-solid').geometry.attributes.position.count;
  const nNarrow = narrow.group.getObjectByName('llosa-solid').geometry.attributes.position.count;
  assert.ok(nWide > nNarrow, 'wide road should carry dashes');
  wide.dispose();
  narrow.dispose();
});

test('setActive toggles visibility, sky, fog and lighting', () => {
  const scene = new THREE.Scene();
  const prevBg = new THREE.Color(0x123456);
  scene.background = prevBg;
  const rend = { ambient: { intensity: 0.7 }, torch: { intensity: 2 } };
  const r = createLlosaRenderer(scene, fakeInfo());

  r.setActive(true, rend);
  assert.equal(r.group.visible, true);
  assert.equal(scene.background.getHex(), 0x8ec5ff);
  assert.ok(scene.fog instanceof THREE.Fog);
  assert.equal(scene.fog.near, 80);
  assert.equal(scene.fog.far, 320);
  assert.equal(rend.ambient.intensity, 0);
  assert.equal(rend.torch.intensity, 0);
  assert.ok(r.group.children.some((c) => c.isDirectionalLight));
  assert.ok(r.group.children.some((c) => c.isHemisphereLight));

  r.setActive(false, rend);
  assert.equal(r.group.visible, false);
  assert.equal(scene.background, prevBg);
  assert.equal(scene.fog, null);
  assert.equal(rend.ambient.intensity, 0.7);
  assert.equal(rend.torch.intensity, 2);

  // Activar dos veces no pierde el estado guardado.
  r.setActive(true, rend);
  r.setActive(true, rend);
  r.setActive(false, rend);
  assert.equal(scene.background, prevBg);
  assert.equal(rend.ambient.intensity, 0.7);
  r.dispose();
});

test('setActive without rend still works', () => {
  const scene = new THREE.Scene();
  const r = createLlosaRenderer(scene, fakeInfo());
  assert.doesNotThrow(() => { r.setActive(true); r.setActive(false); });
  r.dispose();
});

test('lever animates towards pulled state in update()', () => {
  const scene = new THREE.Scene();
  const r = createLlosaRenderer(scene, fakeInfo());
  const arm = r.group.getObjectByName('llosa-lever-arm');
  assert.equal(arm.rotation.x, 0);
  r.setLeverPulled(true);
  for (let i = 0; i < 300; i++) r.update(1 / 60, i / 60);
  assert.ok(arm.rotation.x > 1.2, `arm at ${arm.rotation.x}`);
  r.setLeverPulled(false);
  for (let i = 0; i < 300; i++) r.update(1 / 60, i / 60);
  assert.ok(Math.abs(arm.rotation.x) < 0.01);
  r.dispose();
});

test('update() does not throw with odd inputs', () => {
  const scene = new THREE.Scene();
  const r = createLlosaRenderer(scene, fakeInfo());
  assert.doesNotThrow(() => {
    r.update(0.016, 1.5);
    r.update(0.016);
    r.update(NaN, NaN);
    r.setActive(true, null);
    r.update(0.05, 3);
    r.setActive(false, null);
  });
  r.dispose();
});

test('works with an empty info and without canvas (node)', () => {
  const scene = new THREE.Scene();
  const r = createLlosaRenderer(scene, {});
  assert.ok(r.group instanceof THREE.Group);
  const walls = r.group.getObjectByName('llosa-walls');
  assert.equal(walls, undefined);
  assert.doesNotThrow(() => r.update(0.1, 0));
  r.dispose();
});

test('no textures are created without a DOM', () => {
  if (typeof document !== 'undefined') return;
  const scene = new THREE.Scene();
  const r = createLlosaRenderer(scene, fakeInfo());
  assert.equal(r.group.getObjectByName('llosa-walls').material.map, null);
  assert.equal(r.group.getObjectByName('llosa-ground').material.map, null);
  r.dispose();
});

test('dispose removes the group, restores the scene and is idempotent', () => {
  const scene = new THREE.Scene();
  const r = createLlosaRenderer(scene, fakeInfo());
  r.setActive(true, null);
  assert.ok(scene.fog);
  r.dispose();
  assert.ok(!scene.children.includes(r.group));
  assert.equal(scene.fog, null);
  assert.equal(scene.background, null);
  assert.doesNotThrow(() => r.dispose());
});
