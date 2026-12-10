// Render de La Llosa (dimensión del pueblo). Estilo low-poly tipo GTA 3, de día.
// Un único THREE.Group; geometría agrupada en pocos draw calls (batches por material).
import * as THREE from 'three';
import { mulberry32 } from '../util/rng.js';

const SKY_COLOR = 0x8ec5ff;
const FOG_COLOR = 0xcfe6ff;
const WIN_W = 4; // metros por repetición horizontal de la textura de ventanas
const WIN_H = 3; // metros por repetición vertical
const ROAD_LINE_MIN_W = 6;
const LINE_HALF_W = 0.18;
const DASH = 3;
const GAP = 4;
const SIDEWALK_W = 1.5;
const SIDEWALK_H = 0.15;
const STREET_BOARD_MAX = 16; // máximo de materiales distintos para carteles de calle
const PEDESTRIAN_CLASSES = new Set(['footway', 'path', 'track', 'steps', 'cycleway', 'pedestrian']);

const COL = {
  grass: 0x9cc276,
  asphalt: 0x4b4f57,
  line: 0xf2f2ea,
  sidewalk: 0xc9c3b4,
  plaza: 0xd9cfba,
  stone: 0xd8cfbc,
  water: 0x4aa3d8,
  door: 0x2b1d14,
  steps: 0xbfb6a2,
  wood: 0x8a5a3c,
  metal: 0x6f757d,
  pole: 0xd9dde2,
  trunk: 0x6b4a2e,
  cap: 0xc0392b,
  stick: 0x333a44,
  townHallWall: 0xefd9a6,
  townHallRoof: 0x9e4b33,
  parapet: 0xb9b2a4,
  poolBlue: 0x4aa3d8,
};
const CANOPY_COLORS = [0x4f8f4a, 0x5e9a4c, 0x3f7d43, 0x6aa85a];
const UV01 = [[0, 0], [1, 0], [1, 1], [0, 1]];

// ---------- utilidades de color y geometría (batches a mano) ----------

const _col = new THREE.Color();
const colCache = new Map();
// Color lineal [r,g,b] para atributos de vértice (three gestiona sRGB -> lineal).
function lin(hex) {
  let c = colCache.get(hex);
  if (!c) {
    _col.setHex(hex);
    c = [_col.r, _col.g, _col.b];
    colCache.set(hex, c);
  }
  return c;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function makeBatch() {
  return { p: [], n: [], c: [], uv: [] };
}

function pushV(b, p, n, col, uv) {
  b.p.push(p[0], p[1], p[2]);
  b.n.push(n[0], n[1], n[2]);
  b.c.push(col[0], col[1], col[2]);
  b.uv.push(uv[0], uv[1]);
}

// Cuadrilátero (v0..v3 en orden). El orden de vértices se ajusta para que la cara mire a `n`.
function quad(b, v, n, colHex, uv = UV01) {
  const col = lin(colHex);
  const o = dot(cross(sub(v[1], v[0]), sub(v[2], v[0])), n) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
  for (const k of o) pushV(b, v[k], n, col, uv[k]);
}

function tri(b, v, n, colHex, uv = [[0, 0], [1, 0], [0, 1]]) {
  const col = lin(colHex);
  const o = dot(cross(sub(v[1], v[0]), sub(v[2], v[0])), n) >= 0 ? [0, 1, 2] : [0, 2, 1];
  for (const k of o) pushV(b, v[k], n, col, uv[k]);
}

function batchGeometry(b) {
  if (!b.p.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(b.c, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.computeBoundingSphere();
  return g;
}

// Caja con origen en (cx, y0, cz), ancho w (eje local x), alto h, fondo d (eje local z), giro ry.
// Caras laterales en `sb`, tapa en `tb`. ox/oz: desplazamiento local del centro.
function addBox(sb, tb, cx, y0, cz, w, h, d, ry, colHex, topHex = colHex, winUv = false, ox = 0, oz = 0) {
  if (!(w > 0) || !(h > 0) || !(d > 0)) return;
  const c = Math.cos(ry), s = Math.sin(ry);
  const P = (x, y, z) => {
    const lx = x + ox, lz = z + oz;
    return [cx + lx * c + lz * s, y0 + y, cz - lx * s + lz * c];
  };
  const N = (x, y, z) => [x * c + z * s, y, -x * s + z * c];
  const w2 = w / 2, d2 = d / 2;
  const fu = (L) => (winUv ? [[0, 0], [L / WIN_W, 0], [L / WIN_W, h / WIN_H], [0, h / WIN_H]] : UV01);
  quad(sb, [P(-w2, 0, d2), P(w2, 0, d2), P(w2, h, d2), P(-w2, h, d2)], N(0, 0, 1), colHex, fu(w));
  quad(sb, [P(w2, 0, -d2), P(-w2, 0, -d2), P(-w2, h, -d2), P(w2, h, -d2)], N(0, 0, -1), colHex, fu(w));
  quad(sb, [P(w2, 0, d2), P(w2, 0, -d2), P(w2, h, -d2), P(w2, h, d2)], N(1, 0, 0), colHex, fu(d));
  quad(sb, [P(-w2, 0, -d2), P(-w2, 0, d2), P(-w2, h, d2), P(-w2, h, -d2)], N(-1, 0, 0), colHex, fu(d));
  quad(tb, [P(-w2, h, -d2), P(w2, h, -d2), P(w2, h, d2), P(-w2, h, d2)], N(0, 1, 0), topHex);
}

// Tejado a dos aguas (cumbrera a lo largo del eje local z) + frontones en las caras z±.
function addGable(wb, rb, cx, y0, cz, w, d, h, rh, ry, wallHex, roofHex, winUv) {
  if (!(w > 0) || !(d > 0) || !(rh > 0)) return;
  const c = Math.cos(ry), s = Math.sin(ry);
  const P = (x, y, z) => [cx + x * c + z * s, y0 + y, cz - x * s + z * c];
  const N = (x, y, z) => [x * c + z * s, y, -x * s + z * c];
  const w2 = w / 2, d2 = d / 2;
  const L = Math.hypot(rh, w2);
  quad(rb, [P(-w2, h, -d2), P(-w2, h, d2), P(0, h + rh, d2), P(0, h + rh, -d2)], N(-rh / L, w2 / L, 0), roofHex);
  quad(rb, [P(w2, h, d2), P(w2, h, -d2), P(0, h + rh, -d2), P(0, h + rh, d2)], N(rh / L, w2 / L, 0), roofHex);
  const uv = winUv ? [[0, 0], [w / WIN_W, 0], [w / (2 * WIN_W), rh / WIN_H]] : [[0, 0], [1, 0], [0.5, 1]];
  tri(wb, [P(-w2, h, d2), P(w2, h, d2), P(0, h + rh, d2)], N(0, 0, 1), wallHex, uv);
  tri(wb, [P(w2, h, -d2), P(-w2, h, -d2), P(0, h + rh, -d2)], N(0, 0, -1), wallHex, uv);
}

// Prisma de base poligonal regular (cilindro low-poly).
function addPrism(b, cx, y0, cz, r, h, seg, colHex, topHex = colHex) {
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
    const x0 = cx + r * Math.cos(a0), z0 = cz + r * Math.sin(a0);
    const x1 = cx + r * Math.cos(a1), z1 = cz + r * Math.sin(a1);
    quad(b, [[x0, y0, z0], [x1, y0, z1], [x1, y0 + h, z1], [x0, y0 + h, z0]], [Math.cos(am), 0, Math.sin(am)], colHex);
    tri(b, [[cx, y0 + h, cz], [x0, y0 + h, z0], [x1, y0 + h, z1]], [0, 1, 0], topHex);
  }
}

// Cinta horizontal entre dos desplazamientos perpendiculares a una polilínea [[x,z],...].
function ribbon(b, pts, offA, offB, y, colHex, bound) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
    if (bound && Math.max(Math.abs(x0), Math.abs(z0)) > bound && Math.max(Math.abs(x1), Math.abs(z1)) > bound) continue;
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const nx = -dz / len, nz = dx / len;
    const A = (x, z, o) => [x + nx * o, y, z + nz * o];
    quad(b, [A(x0, z0, offA), A(x0, z0, offB), A(x1, z1, offB), A(x1, z1, offA)], [0, 1, 0], colHex);
  }
}

function cumLengths(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
}

// Punto a distancia s a lo largo de la polilínea.
function pointAt(pts, cum, s) {
  const last = pts.length - 1;
  if (s <= 0) return pts[0];
  if (s >= cum[last]) return pts[last];
  let i = 0;
  while (i < last - 1 && cum[i + 1] < s) i++;
  const seg = cum[i + 1] - cum[i];
  const t = seg > 0 ? (s - cum[i]) / seg : 0;
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t];
}

function dashedCenter(b, pts, halfW, y, colHex) {
  const cum = cumLengths(pts);
  const total = cum[cum.length - 1];
  for (let s = 0; s < total; s += DASH + GAP) {
    const e = Math.min(total, s + DASH);
    const sub = [pointAt(pts, cum, s)];
    for (let i = 1; i < pts.length - 1; i++) if (cum[i] > s && cum[i] < e) sub.push(pts[i]);
    sub.push(pointAt(pts, cum, e));
    ribbon(b, sub, -halfW, halfW, y, colHex);
  }
}

function polyCentroid(poly) {
  let cx = 0, cz = 0;
  for (const [x, z] of poly) { cx += x; cz += z; }
  cx /= poly.length; cz /= poly.length;
  let r = 0;
  for (const [x, z] of poly) r += Math.hypot(x - cx, z - cz);
  return { cx, cz, r: r / poly.length };
}

function addPlaza(b, poly, y, colHex) {
  const pts = poly.slice();
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  if (pts.length < 3) return;
  // Shape usa (x, -z) para que tras rotarlo en X quede (x, y, z) con z = z del mundo.
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position.array, idx = g.index.array;
  const V = (i) => [pos[i * 3], pos[i * 3 + 1] + y, pos[i * 3 + 2]];
  for (let i = 0; i < idx.length; i += 3) tri(b, [V(idx[i]), V(idx[i + 1]), V(idx[i + 2])], [0, 1, 0], colHex);
  g.dispose();
}

// ---------- texturas de canvas (solo en navegador) ----------

function canUseCanvas() {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function canvasTexture(w, h, draw, repeat = false) {
  if (!canUseCanvas()) return null;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function drawGround(ctx, w, h) {
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const r = mulberry32(4242);
  for (let i = 0; i < w * h; i++) {
    const n = r();
    const dirt = r() < 0.07;
    const o = i * 4;
    if (dirt) {
      d[o] = 150 + n * 20; d[o + 1] = 132 + n * 16; d[o + 2] = 92 + n * 12;
    } else {
      d[o] = 120 + n * 30; d[o + 1] = 160 + n * 30; d[o + 2] = 95 + n * 18;
    }
    d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function drawWindows(ctx, w, h) {
  ctx.fillStyle = '#f3eee2';
  ctx.fillRect(0, 0, w, h);
  const r = mulberry32(99);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const x = col * (w / 2) + w * 0.14, y = row * (h / 2) + h * 0.2;
      const ww = w * 0.32, hh = h * 0.24;
      ctx.fillStyle = '#c9cfd6';
      ctx.fillRect(x - 4, y - 4, ww + 8, hh + 8);
      ctx.fillStyle = r() < 0.22 ? '#ffd97a' : '#2c4a78';
      ctx.fillRect(x, y, ww, hh);
    }
  }
}

function fitFont(ctx, text, maxW, maxSize) {
  let size = maxSize;
  ctx.font = `bold ${size}px sans-serif`;
  while (ctx.measureText(text).width > maxW && size > 8) {
    size -= 2;
    ctx.font = `bold ${size}px sans-serif`;
  }
  return size;
}

function drawBoard(ctx, w, h, kind, text) {
  const ayto = kind === 'ayto';
  ctx.fillStyle = ayto ? '#1f5fbf' : '#1e7d46';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = h * 0.05;
  ctx.strokeRect(h * 0.03, h * 0.03, w - h * 0.06, h - h * 0.06);
  ctx.fillStyle = '#ffffff';
  let x0 = w * 0.06, maxW = w * 0.88, align = 'center', cx = w / 2;
  if (ayto) {
    // Flecha → (apunta a +x de la tabla = sentido de la marcha).
    ctx.fillRect(w * 0.07, h * 0.4, w * 0.13, h * 0.2);
    ctx.beginPath();
    ctx.moveTo(w * 0.18, h * 0.2);
    ctx.lineTo(w * 0.3, h * 0.5);
    ctx.lineTo(w * 0.18, h * 0.8);
    ctx.closePath();
    ctx.fill();
    x0 = w * 0.36; maxW = w * 0.6; align = 'left'; cx = x0;
  }
  const label = ayto ? 'AJUNTAMENT' : text;
  const size = fitFont(ctx, label, maxW, h * 0.45);
  ctx.font = `bold ${size}px sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, h / 2 + 2);
}

function drawPlaque(ctx, w, h, text) {
  ctx.fillStyle = '#1d3f7a';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#f2e6c4';
  ctx.lineWidth = h * 0.06;
  ctx.strokeRect(h * 0.05, h * 0.05, w - h * 0.1, h - h * 0.1);
  ctx.fillStyle = '#f7f1df';
  const size = fitFont(ctx, text, w * 0.86, h * 0.5);
  ctx.font = `bold ${size}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 2);
}

function drawFlag(kind) {
  return (ctx, w, h) => {
    if (kind === 'es') {
      ctx.fillStyle = '#c60b1e'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffc400'; ctx.fillRect(0, h * 0.25, w, h * 0.5);
    } else {
      // Senyera: 9 franjas, rojas en las posiciones impares (0-based 1,3,5,7).
      ctx.fillStyle = '#fcdd09'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#da121a';
      for (const i of [1, 3, 5, 7]) ctx.fillRect(0, (h * i) / 9, w, h / 9);
    }
  };
}

// ---------- instancias ----------

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
function instMatrix(x, y, z, ry, sx = 1, sy = 1, sz = 1) {
  _q.setFromAxisAngle(_up, ry);
  _p.set(x, y, z);
  _s.set(sx, sy, sz);
  return _m.compose(_p, _q, _s);
}

// ---------- módulo ----------

export function createLlosaRenderer(scene, info) {
  const B = info || {};
  const size = Number.isFinite(B.size) ? B.size : 300;
  const bound = size * 1.25;

  const group = new THREE.Group();
  group.name = 'llosa';
  group.visible = false;
  scene.add(group);

  const res = { geoms: [], mats: [], texs: [] };
  const geom = (g) => { if (g) res.geoms.push(g); return g; };
  const mat = (m) => { res.mats.push(m); return m; };
  const tex = (t) => { if (t) res.texs.push(t); return t; };
  const addMesh = (name, g, m, Ctor = THREE.Mesh) => {
    const o = new Ctor(g, m);
    o.name = name;
    group.add(o);
    return o;
  };

  // --- batches ---
  const bGround = makeBatch();
  const bWalls = makeBatch();
  const bSolid = makeBatch(); // carreteras, pintura, aceras, plazas, tejados, props, puerta, escalones, palanca

  // Suelo (plano grande con textura de ruido).
  const S = size * 2 + 200;
  const groundTex = tex(canvasTexture(256, 256, drawGround, true));
  if (groundTex) groundTex.repeat.set(S / 24, S / 24);
  const groundGeo = geom(new THREE.PlaneGeometry(S, S));
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = mat(new THREE.MeshLambertMaterial({
    color: groundTex ? 0xffffff : COL.grass,
    map: groundTex,
    flatShading: true,
  }));
  addMesh('llosa-ground', groundGeo, groundMat);

  // Carreteras, líneas centrales y aceras.
  for (const r of B.roads || []) {
    let pts = (r.p || []).map((q) => [q[0], q[1]]);
    if (pts.length < 2) continue;
    if (r.closed && pts.length > 2) pts = pts.concat([pts[0]]);
    const w = Number.isFinite(r.width) ? r.width : 6;
    const hw = w / 2;
    const pedestrian = PEDESTRIAN_CLASSES.has(r.c);
    ribbon(bSolid, pts, -hw, hw, 0.03, pedestrian ? COL.sidewalk : COL.asphalt, bound);
    if (!pedestrian && w > ROAD_LINE_MIN_W) dashedCenter(bSolid, pts, LINE_HALF_W, 0.05, COL.line);
    if (!pedestrian && w >= 4) {
      ribbon(bSolid, pts, hw, hw + SIDEWALK_W, SIDEWALK_H, COL.sidewalk, bound);
      ribbon(bSolid, pts, -hw - SIDEWALK_W, -hw, SIDEWALK_H, COL.sidewalk, bound);
    }
  }

  // Plazas (con bancos; fuente en la Plaça d'Espanya).
  for (const pl of B.plazas || []) {
    const poly = pl.poly || [];
    if (poly.length < 3) continue;
    addPlaza(bSolid, poly, 0.04, COL.plaza);
    const { cx, cz, r } = polyCentroid(poly);
    if (r > 5) {
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2 + 0.3;
        const bx = cx + Math.cos(a) * r * 0.55, bz = cz + Math.sin(a) * r * 0.55;
        const ry = Math.atan2(-Math.cos(a), -Math.sin(a));
        addBox(bSolid, bSolid, bx, 0.42, bz, 1.8, 0.08, 0.5, ry, COL.wood);
        addBox(bSolid, bSolid, bx, 0.5, bz, 1.8, 0.4, 0.06, ry, COL.wood, COL.wood, false, 0, -0.25);
        addBox(bSolid, bSolid, bx, 0, bz, 0.08, 0.42, 0.44, ry, COL.metal, COL.metal, false, -0.75, 0);
        addBox(bSolid, bSolid, bx, 0, bz, 0.08, 0.42, 0.44, ry, COL.metal, COL.metal, false, 0.75, 0);
      }
    }
    if (/Espanya/i.test(pl.n || '')) {
      addPrism(bSolid, cx, 0, cz, 4, 0.6, 12, COL.stone);
      addPrism(bSolid, cx, 0.5, cz, 3.4, 0.12, 12, COL.water);
      addPrism(bSolid, cx, 0.6, cz, 0.45, 2.0, 6, COL.stone);
      addPrism(bSolid, cx, 2.6, cz, 1.0, 0.25, 8, COL.stone);
      addPrism(bSolid, cx, 2.85, cz, 0.3, 0.3, 6, COL.water);
    }
  }

  // Edificios.
  for (const bd of B.buildings || []) {
    const w = bd.w, d = bd.d, h = bd.h, ry = bd.ry || 0;
    const wall = bd.color ?? 0xd9c7b0;
    const roof = bd.roof ?? 0x9a9a9a;
    if (!(w > 0) || !(d > 0) || !(h > 0)) continue;
    if (bd.kind === 'house' || bd.kind === 'church') {
      const rh = Math.min(w, d) * 0.35;
      addBox(bWalls, bSolid, bd.x, 0, bd.z, w, h, d, ry, wall, roof, true);
      addGable(bWalls, bSolid, bd.x, 0, bd.z, w, d, h, rh, ry, wall, roof, true);
      if (bd.kind === 'church') {
        const tw = Math.min(w, d) * 0.3;
        // Campanario: torre cuadrada en la fachada (local +z).
        addBox(bWalls, bSolid, bd.x, 0, bd.z, tw, h + 6, tw, ry, wall, roof, true, 0, d / 2 - tw / 2);
      }
    } else {
      addBox(bWalls, bSolid, bd.x, 0, bd.z, w, h, d, ry, wall, roof, true);
      // Pretil (parapeto) en los 4 lados.
      const ph = 0.6, pt = 0.3, pc = COL.parapet;
      addBox(bSolid, bSolid, bd.x, h, bd.z, w, ph, pt, ry, pc, pc, false, 0, d / 2 - pt / 2);
      addBox(bSolid, bSolid, bd.x, h, bd.z, w, ph, pt, ry, pc, pc, false, 0, -d / 2 + pt / 2);
      addBox(bSolid, bSolid, bd.x, h, bd.z, pt, ph, d, ry, pc, pc, false, w / 2 - pt / 2, 0);
      addBox(bSolid, bSolid, bd.x, h, bd.z, pt, ph, d, ry, pc, pc, false, -w / 2 + pt / 2, 0);
      if (bd.kind === 'pool') {
        // Piscina en la azotea.
        addBox(bSolid, bSolid, bd.x, h + 0.02, bd.z, w * 0.6, 0.05, d * 0.6, ry, COL.poolBlue, COL.poolBlue);
      }
    }
  }

  // Ayuntamiento.
  const th = B.townHall;
  let thDir = [0, 1];
  if (th) {
    const thRy = th.ry || 0;
    const dx = th.doorX - th.x, dz = th.doorZ - th.z, L = Math.hypot(dx, dz);
    thDir = L > 0.01 ? [dx / L, dz / L] : [Math.sin(thRy), Math.cos(thRy)];
    const yaw = Math.atan2(thDir[0], thDir[1]); // +z local -> thDir
    const h = th.h || 10;
    addBox(bWalls, bSolid, th.x, 0, th.z, th.w, h, th.d, thRy, COL.townHallWall, COL.townHallRoof, true);
    const pt = 0.6, pc = COL.townHallRoof;
    addBox(bSolid, bSolid, th.x, h, th.z, th.w, 0.6, pt, thRy, pc, pc, false, 0, th.d / 2 - pt / 2);
    addBox(bSolid, bSolid, th.x, h, th.z, th.w, 0.6, pt, thRy, pc, pc, false, 0, -th.d / 2 + pt / 2);
    // Torre central con reloj.
    const tw = Math.min(th.w, th.d) * 0.3;
    addBox(bWalls, bSolid, th.x, h, th.z, tw, 7, tw, thRy, COL.townHallWall, COL.townHallRoof, true);
    // Puerta oscura y escalones.
    addBox(bSolid, bSolid, th.doorX + thDir[0] * 0.03, 0, th.doorZ + thDir[1] * 0.03, 2.2, 2.6, 0.06, yaw, COL.door);
    for (let k = 0; k < 3; k++) {
      const dk = 0.225 + 0.45 * k;
      addBox(bSolid, bSolid, th.doorX + thDir[0] * dk, 0, th.doorZ + thDir[1] * dk, 3.2, 0.45 - 0.15 * k, 0.45, yaw, COL.steps);
    }
    // Cartel "AJUNTAMENT DE LA LLOSA" sobre la puerta.
    const signW = Math.min(th.w * 0.8, 14);
    const plaqueTex = tex(canvasTexture(1024, 176, (c, w, hh) => drawPlaque(c, w, hh, 'AJUNTAMENT DE LA LLOSA')));
    const plaqueMat = mat(new THREE.MeshLambertMaterial({
      map: plaqueTex, color: plaqueTex ? 0xffffff : 0x1d3f7a, side: THREE.DoubleSide,
    }));
    const plaque = addMesh('llosa-townhall-sign', geom(new THREE.PlaneGeometry(signW, signW * 0.17)), plaqueMat);
    plaque.position.set(th.doorX + thDir[0] * 0.15, Math.min(h - 1.6, 5.4), th.doorZ + thDir[1] * 0.15);
    plaque.rotation.y = yaw;
    // Mástiles con banderas (española y valenciana), con textura de canvas si existe.
    const flagGeo = geom(new THREE.PlaneGeometry(2.4, 1.6));
    flagGeo.translate(1.2, 0, 0);
    const poleGeo = geom(new THREE.CylinderGeometry(0.1, 0.1, 9, 6));
    const poleMat = mat(new THREE.MeshLambertMaterial({ color: COL.pole, flatShading: true }));
    const tang = [-thDir[1], thDir[0]];
    const flagSpecs = [
      { k: 'es', sign: 1 },
      { k: 'val', sign: -1 },
    ];
    const flagMeshes = [];
    flagSpecs.forEach((fs, i) => {
      const px = th.doorX + thDir[0] * 3 + tang[0] * 3.5 * fs.sign;
      const pz = th.doorZ + thDir[1] * 3 + tang[1] * 3.5 * fs.sign;
      addMesh(`llosa-pole-${i}`, poleGeo, poleMat).position.set(px, 4.5, pz);
      const ft = tex(canvasTexture(256, 160, drawFlag(fs.k)));
      const fm = mat(new THREE.MeshLambertMaterial({
        map: ft, color: ft ? 0xffffff : (fs.k === 'es' ? 0xc60b1e : 0xfcdd09), side: THREE.DoubleSide,
      }));
      const mesh = addMesh(`llosa-flag-${fs.k}`, flagGeo, fm);
      mesh.position.set(px, 8.2, pz);
      mesh.userData.baseYaw = yaw;
      mesh.rotation.y = yaw;
      flagMeshes.push(mesh);
    });
    group.userData.flags = flagMeshes;
  }

  // Palanca.
  const lever = B.lever;
  let leverArm = null;
  let leverTarget = 0, leverCur = 0;
  if (lever) {
    addBox(bSolid, bSolid, lever.x, 0, lever.z, 0.6, 0.9, 0.5, lever.ry || 0, COL.metal, COL.metal);
    const root = new THREE.Group();
    root.name = 'llosa-lever';
    root.position.set(lever.x, 0.9, lever.z);
    root.rotation.y = lever.ry || 0;
    group.add(root);
    leverArm = new THREE.Group();
    leverArm.name = 'llosa-lever-arm';
    root.add(leverArm);
    const stickGeo = geom(new THREE.BoxGeometry(0.12, 1.2, 0.12));
    stickGeo.translate(0, 0.6, 0);
    const stick = new THREE.Mesh(stickGeo, mat(new THREE.MeshLambertMaterial({ color: COL.stick, flatShading: true })));
    stick.name = 'llosa-lever-stick';
    leverArm.add(stick);
    const knobGeo = geom(new THREE.IcosahedronGeometry(0.16, 0));
    knobGeo.translate(0, 1.25, 0);
    const knob = new THREE.Mesh(knobGeo, mat(new THREE.MeshLambertMaterial({ color: COL.cap, flatShading: true })));
    knob.name = 'llosa-lever-knob';
    leverArm.add(knob);
  }

  // Batches de geometría estática.
  const wallsGeo = batchGeometry(bWalls);
  const solidGeo = batchGeometry(bSolid);
  if (solidGeo) geom(solidGeo);
  if (wallsGeo) {
    geom(wallsGeo);
    const wallTex = tex(canvasTexture(256, 192, drawWindows, true));
    const wallMat = mat(new THREE.MeshLambertMaterial({ vertexColors: true, map: wallTex, flatShading: true }));
    addMesh('llosa-walls', wallsGeo, wallMat);
  }
  if (solidGeo) {
    const solidMat = mat(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }));
    addMesh('llosa-solid', solidGeo, solidMat);
  }

  // Árboles (InstancedMesh: tronco + copa).
  const trees = B.trees || [];
  if (trees.length) {
    const trunkGeo = geom(new THREE.CylinderGeometry(0.22, 0.3, 2.2, 5));
    const canopyGeo = geom(new THREE.IcosahedronGeometry(1.7, 0));
    const trunk = new THREE.InstancedMesh(trunkGeo, mat(new THREE.MeshLambertMaterial({ color: COL.trunk, flatShading: true })), trees.length);
    const canopy = new THREE.InstancedMesh(canopyGeo, mat(new THREE.MeshLambertMaterial({ flatShading: true })), trees.length);
    trunk.name = 'llosa-trees-trunk';
    canopy.name = 'llosa-trees-canopy';
    const rnd = mulberry32(777);
    trees.forEach((t, i) => {
      const s = Number.isFinite(t.s) && t.s > 0 ? t.s : 1;
      trunk.setMatrixAt(i, instMatrix(t.x, 1.1 * s, t.z, 0, s, s, s));
      canopy.setMatrixAt(i, instMatrix(t.x, 3.4 * s, t.z, 0, s, s, s));
      canopy.setColorAt(i, new THREE.Color(CANOPY_COLORS[Math.floor(rnd() * CANOPY_COLORS.length)]));
    });
    trunk.instanceMatrix.needsUpdate = true;
    canopy.instanceMatrix.needsUpdate = true;
    group.add(trunk, canopy);
  }

  // Carteles: postes + tablas (InstancedMesh por texto).
  const signs = B.signs || [];
  if (signs.length) {
    const poleGeo = geom(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 5));
    poleGeo.translate(0, 1.3, 0);
    const poles = new THREE.InstancedMesh(poleGeo, mat(new THREE.MeshLambertMaterial({ color: COL.pole, flatShading: true })), signs.length);
    poles.name = 'llosa-sign-poles';
    const boardGeo = geom(new THREE.PlaneGeometry(1.8, 0.8));
    const groups = new Map();
    let streetKeys = 0;
    signs.forEach((s, i) => {
      const ry = s.ry || 0;
      poles.setMatrixAt(i, instMatrix(s.x, 0, s.z, 0));
      let key, kind = s.kind === 'ayto' ? 'ayto' : 'street', text = s.text || '';
      if (kind === 'ayto') key = 'ayto';
      else {
        key = 'street:' + text;
        if (!groups.has(key) && streetKeys >= STREET_BOARD_MAX) { key = 'street:*'; text = 'CARRER'; }
        if (!groups.has(key)) streetKeys++;
      }
      if (!groups.has(key)) groups.set(key, { kind, text, list: [] });
      groups.get(key).list.push({ x: s.x, z: s.z, ry });
    });
    poles.instanceMatrix.needsUpdate = true;
    group.add(poles);
    // La tabla mira en sentido de la marcha: su +x (la flecha) = (-sin ry, -cos ry).
    for (const [key, g] of groups) {
      const t = tex(canvasTexture(512, 224, (c, w, h) => drawBoard(c, w, h, g.kind, g.text)));
      const m = mat(new THREE.MeshLambertMaterial({
        map: t,
        color: t ? 0xffffff : (g.kind === 'ayto' ? 0x1f5fbf : 0x1e7d46),
        side: THREE.DoubleSide,
      }));
      const inst = new THREE.InstancedMesh(boardGeo, m, g.list.length);
      inst.name = 'llosa-signs-' + key.replace(/[^a-z0-9*]+/gi, '-');
      g.list.forEach((e, i) => {
        const th2 = e.ry + Math.PI / 2;
        // Desplaza 0.1 m en la normal para que el poste quede detrás de la tabla.
        inst.setMatrixAt(i, instMatrix(e.x + 0.1 * Math.cos(e.ry), 2.5, e.z - 0.1 * Math.sin(e.ry), th2));
      });
      inst.instanceMatrix.needsUpdate = true;
      group.add(inst);
    }
  }

  // --- estado de escena / iluminación ---
  const sun = new THREE.DirectionalLight(0xfff1d6, 1.4);
  sun.position.set(120, 180, 120);
  sun.target.position.set(0, 0, 0);
  const hemi = new THREE.HemisphereLight(0xcfe6ff, 0x8a7a55, 0.9);
  group.add(sun, sun.target, hemi);

  const skyColor = new THREE.Color(SKY_COLOR);
  const fogObj = new THREE.Fog(FOG_COLOR, 80, 320);
  let saved = null; // estado de escena guardado al activar, para restaurarlo al desactivar

  function setActive(active, rend) {
    const on = !!active;
    group.visible = on;
    if (on) {
      if (!saved) {
        saved = {
          background: scene.background,
          fog: scene.fog,
          rend: rend || null,
          ambient: rend && rend.ambient ? rend.ambient.intensity : null,
          torch: rend && rend.torch ? rend.torch.intensity : null,
        };
      }
      scene.background = skyColor;
      scene.fog = fogObj;
      if (rend) {
        if (rend.ambient) rend.ambient.intensity = 0;
        if (rend.torch) rend.torch.intensity = 0;
      }
    } else if (saved) {
      scene.background = saved.background;
      scene.fog = saved.fog;
      const r = saved.rend;
      if (r) {
        if (r.ambient && saved.ambient !== null) r.ambient.intensity = saved.ambient;
        if (r.torch && saved.torch !== null) r.torch.intensity = saved.torch;
      }
      saved = null;
    }
  }

  function update(dt, timeSec) {
    const d = Number.isFinite(dt) ? dt : 0;
    const t = Number.isFinite(timeSec) ? timeSec : 0;
    if (leverArm) {
      leverCur += (leverTarget - leverCur) * Math.min(1, d * 8);
      leverArm.rotation.x = leverCur;
    }
    for (const f of group.userData.flags || []) {
      f.rotation.y = f.userData.baseYaw + Math.sin(t * 2.1 + (f.id || 0)) * 0.06;
    }
  }

  function setLeverPulled(pulled) {
    leverTarget = pulled ? 1.25 : 0;
  }

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    setActive(false);
    scene.remove(group);
    group.clear();
    for (const g of res.geoms) g.dispose();
    for (const m of res.mats) m.dispose();
    for (const t of res.texs) t.dispose();
    res.geoms.length = res.mats.length = res.texs.length = 0;
  }

  return { group, setActive, update, setLeverPulled, dispose };
}
