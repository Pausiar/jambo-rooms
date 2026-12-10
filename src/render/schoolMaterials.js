// Client-side look of the instituto zones (PLAN4 A4): azulejo walls, linoleum floor, suspended
// ceiling tiles, and instanced props (desks, chairs, teacher desk, board, lockers).
// Materials and textures are built once per renderer. Without a DOM (node tests) the
// textures are skipped and plain colour materials are used instead.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const HAS_DOM = typeof document !== 'undefined';

// Azulejo band: 0.2 m tiles, 10 per 2 m cell across, 7 rows from the floor (1.4 m), then plain.
const TILE_M = 0.2;
const TILE_PX = 32;
const BAND_ROWS = 7;
const BLUE = '#2a6fb0';
const YELLOW = '#e8c547';
const BEIGE = '#e9dfc8';
const GROUT = '#b9ae95';
const LOCKER_PALETTE = ['#2f6fb3', '#c4383a', '#e0b92c', '#3d9a58', '#7a4fb0', '#d9d9d9', '#e8762d'];

const FLOOR_BASE = '#b8b09a';
const FLOOR_ALT = '#aca48f';
const CEIL_BASE = '#f2f0e6';
const CEIL_GRID = '#b7b29c';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function canvasTexture(canvas, repeat) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.needsUpdate = true;
  return t;
}

// One wall face of a cell: 2 m wide, 3 m tall (the box side). Texture y=0 is the top.
function makeAzulejoTexture() {
  const W = 10 * TILE_PX;           // 2 m
  const H = 15 * TILE_PX;           // 3 m
  const cv = makeCanvas(W, H);
  const g = cv.getContext('2d');
  g.fillStyle = BEIGE;
  g.fillRect(0, 0, W, H);
  for (let row = 0; row < BAND_ROWS; row++) {
    const y0 = H - (row + 1) * TILE_PX;
    const colour = row === 0 || row === BAND_ROWS - 1 ? BLUE : YELLOW;
    for (let col = 0; col < 10; col++) {
      const x0 = col * TILE_PX;
      g.fillStyle = GROUT;
      g.fillRect(x0, y0, TILE_PX, TILE_PX);
      g.fillStyle = colour;
      g.fillRect(x0 + 1, y0 + 1, TILE_PX - 2, TILE_PX - 2);
      // Small inner diamond, slightly lighter, for the glazed look.
      g.fillStyle = 'rgba(255,255,255,0.18)';
      g.beginPath();
      g.moveTo(x0 + TILE_PX / 2, y0 + 6);
      g.lineTo(x0 + TILE_PX - 6, y0 + TILE_PX / 2);
      g.lineTo(x0 + TILE_PX / 2, y0 + TILE_PX - 6);
      g.lineTo(x0 + 6, y0 + TILE_PX / 2);
      g.closePath();
      g.fill();
    }
  }
  return canvasTexture(cv, false);
}

// Linoleum: one 2 m tile (one cell) with a 0.5 m checker.
function makeLinoleumTexture() {
  const N = 256;
  const cv = makeCanvas(N, N);
  const g = cv.getContext('2d');
  const Q = N / 4;
  for (let j = 0; j < 4; j++) {
    for (let i = 0; i < 4; i++) {
      g.fillStyle = (i + j) % 2 ? FLOOR_ALT : FLOOR_BASE;
      g.fillRect(i * Q, j * Q, Q, Q);
    }
  }
  return canvasTexture(cv, true);
}

// Suspended ceiling: one 2 m tile holding 4x4 square tiles of 0.5 m with a thin grid.
function makeCeilingTileTexture() {
  const N = 256;
  const cv = makeCanvas(N, N);
  const g = cv.getContext('2d');
  g.fillStyle = CEIL_BASE;
  g.fillRect(0, 0, N, N);
  g.fillStyle = CEIL_GRID;
  const Q = N / 4;
  for (let i = 0; i <= 4; i++) {
    g.fillRect(Math.min(i * Q, N - 3), 0, 3, N);
    g.fillRect(0, Math.min(i * Q, N - 3), N, 3);
  }
  return canvasTexture(cv, true);
}

// ---- prop geometry (built once, shared by every chunk) --------------------

function box(w, h, d, x, y, z) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

function merged(parts) {
  const geo = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return geo;
}

function deskGeometry() {
  const parts = [box(1.2, 0.04, 0.6, 0, 0.74, 0)];
  for (const sx of [-0.55, 0.55]) for (const sz of [-0.25, 0.25]) {
    parts.push(box(0.04, 0.72, 0.04, sx, 0.36, sz));
  }
  return merged(parts);
}

function chairGeometry() {
  const parts = [
    box(0.42, 0.05, 0.42, 0, 0.45, 0),
    box(0.42, 0.45, 0.05, 0, 0.72, -0.19),
  ];
  for (const sx of [-0.18, 0.18]) for (const sz of [-0.18, 0.18]) {
    parts.push(box(0.03, 0.45, 0.03, sx, 0.225, sz));
  }
  return merged(parts);
}

// Teacher desk: unit length 2 m along local X, scaled per instance (len 1 or 2 cells).
function teacherGeometry() {
  return merged([
    box(2.0, 0.05, 0.8, 0, 0.78, 0),
    box(0.04, 0.76, 0.7, -0.98, 0.38, 0),
    box(0.04, 0.76, 0.7, 0.98, 0.38, 0),
  ]);
}

function boardGeometries() {
  return {
    slate: box(1.6, 1.0, 0.03, 0, 1.75, 0),
    frame: box(1.72, 1.12, 0.02, 0, 1.75, -0.02),
  };
}

function lockerGeometry() {
  return box(0.44, 1.9, 1.9, 0, 0.95, 0);
}

// Three.js front is local +Z; prop `ry` is the game yaw of its facing direction.
const ROT_OFFSET = Math.PI;

export function createSchoolKit() {
  const textures = [];
  const geos = [];
  const mats = [];

  const sharedGeo = (g) => {
    g.userData.shared = true;
    geos.push(g);
    return g;
  };
  const mat = (opts) => {
    const m = new THREE.MeshLambertMaterial(opts);
    mats.push(m);
    return m;
  };
  const tex = (t) => {
    if (t) textures.push(t);
    return t;
  };

  const wallTex = HAS_DOM ? tex(makeAzulejoTexture()) : null;
  const floorTex = HAS_DOM ? tex(makeLinoleumTexture()) : null;
  const ceilTex = HAS_DOM ? tex(makeCeilingTileTexture()) : null;

  const kit = {
    wallMat: mat({ map: wallTex, color: HAS_DOM ? 0xffffff : BEIGE }),
    floorMat: mat({ map: floorTex, color: HAS_DOM ? 0xffffff : FLOOR_BASE }),
    ceilMat: mat({ map: ceilTex, color: HAS_DOM ? 0xffffff : CEIL_BASE }),
    deskMat: mat({ color: 0x9a6b3f }),
    chairMat: mat({ color: 0x3b4a6b }),
    teacherMat: mat({ color: 0x5a3a22 }),
    slateMat: mat({ color: 0x2d4a3a }),
    frameMat: mat({ color: 0xf4f4f0 }),
    lockerMat: mat({ color: 0xffffff }),
    desk: sharedGeo(deskGeometry()),
    chair: sharedGeo(chairGeometry()),
    teacher: sharedGeo(teacherGeometry()),
    ...(() => {
      const b = boardGeometries();
      return { boardSlate: sharedGeo(b.slate), boardFrame: sharedGeo(b.frame) };
    })(),
    locker: sharedGeo(lockerGeometry()),
    materials: mats,
    dispose() {
      for (const g of geos) g.dispose();
      for (const t of textures) t.dispose();
    },
  };
  return kit;
}

// Builds the instanced meshes for the props of one chunk (`props` from getChunkData).
// Returns an array of Object3D to add to the chunk group. Caller disposes them with the chunk.
export function buildSchoolProps(props, kit) {
  const out = [];
  if (!props || props.length === 0) return out;
  const byType = {};
  for (const p of props) (byType[p.type] ??= []).push(p);
  const dummy = new THREE.Object3D();

  const place = (mesh, i, x, y, z, ry, sx = 1) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, ry + ROT_OFFSET, 0);
    dummy.scale.set(sx, 1, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  };
  const make = (name, geo, m, n) => {
    const mesh = new THREE.InstancedMesh(geo, m, n);
    mesh.name = name;
    return mesh;
  };

  if (byType.desk) {
    const list = byType.desk;
    const mesh = make('desks', kit.desk, kit.deskMat, list.length);
    list.forEach((p, i) => place(mesh, i, p.x, 0, p.z, p.ry));
    mesh.instanceMatrix.needsUpdate = true;
    out.push(mesh);
  }
  if (byType.chair) {
    const list = byType.chair;
    const mesh = make('chairs', kit.chair, kit.chairMat, list.length);
    list.forEach((p, i) => place(mesh, i, p.x, 0, p.z, p.ry));
    mesh.instanceMatrix.needsUpdate = true;
    out.push(mesh);
  }
  if (byType.teacher) {
    const list = byType.teacher;
    const mesh = make('teacher', kit.teacher, kit.teacherMat, list.length);
    list.forEach((p, i) => place(mesh, i, p.x, 0, p.z, p.ry, p.len === 1 ? 0.6 : 1.1));
    mesh.instanceMatrix.needsUpdate = true;
    out.push(mesh);
  }
  if (byType.board) {
    const list = byType.board;
    const slate = make('boardSlate', kit.boardSlate, kit.slateMat, list.length);
    const frame = make('boardFrame', kit.boardFrame, kit.frameMat, list.length);
    list.forEach((p, i) => {
      place(slate, i, p.x, 0, p.z, p.ry);
      place(frame, i, p.x, 0, p.z, p.ry);
    });
    slate.instanceMatrix.needsUpdate = true;
    frame.instanceMatrix.needsUpdate = true;
    out.push(slate, frame);
  }
  if (byType.locker) {
    const list = byType.locker;
    // Four 0.44 m lockers per cell, side by side along the wall.
    const n = list.length * 4;
    const mesh = make('lockers', kit.locker, kit.lockerMat, n);
    const offs = [-0.675, -0.225, 0.225, 0.675];
    const colour = new THREE.Color();
    let i = 0;
    list.forEach((p, k) => {
      const rx = Math.cos(p.ry), rz = -Math.sin(p.ry); // "right" of the facing direction
      for (let j = 0; j < 4; j++, i++) {
        place(mesh, i, p.x + rx * offs[j], 0, p.z + rz * offs[j], p.ry);
        colour.set(LOCKER_PALETTE[(k * 4 + j * 7 + Math.floor(p.x * 3)) % LOCKER_PALETTE.length]);
        mesh.setColorAt(i, colour);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    out.push(mesh);
  }
  return out;
}
