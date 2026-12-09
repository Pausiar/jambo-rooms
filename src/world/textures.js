import * as THREE from 'three';

// Canvas textures and image loader for the client renderer.
// All textures use NearestFilter (pixel look) and SRGB color space.

function rngFactory(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17; s >>>= 0;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

const clamp8 = (v) => Math.max(0, Math.min(255, Math.round(v)));

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function canvasTexture(canvas, { repeat = false } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.userData.aspect = canvas.width / canvas.height;
  t.userData.loaded = true;
  return t;
}

// 64px mustard wallpaper with vertical stripes and stains (tiles).
export function makeWallpaperTexture() {
  const N = 64;
  const cv = makeCanvas(N, N);
  const g = cv.getContext('2d');
  const r = rngFactory(1101);
  g.fillStyle = '#c9b458';
  g.fillRect(0, 0, N, N);
  for (let x = 0; x < N; x += 8) {
    g.fillStyle = 'rgba(112,84,28,0.28)';
    g.fillRect(x, 0, 2, N);
    g.fillStyle = 'rgba(255,240,170,0.16)';
    g.fillRect(x + 3, 0, 1, N);
  }
  for (let i = 0; i < 7; i++) {
    const cx = r() * N, cy = r() * N;
    const rx = 3 + r() * 6, ry = 4 + r() * 10;
    const col = r() < 0.5 ? 'rgba(120,80,20,0.22)' : 'rgba(150,110,40,0.2)';
    g.fillStyle = col;
    // draw wrapped copies so the stains tile seamlessly
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      g.beginPath();
      g.ellipse(cx + ox, cy + oy, rx, ry, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  return canvasTexture(cv, { repeat: true });
}

// 64px damp brown-yellow carpet noise (tiles).
export function makeCarpetTexture() {
  const N = 64;
  const cv = makeCanvas(N, N);
  const g = cv.getContext('2d');
  const img = g.createImageData(N, N);
  const d = img.data;
  const r = rngFactory(2202);
  const base = [134, 116, 56];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const n = (r() - 0.5) * 34;
      const blot = r() < 0.06 ? -18 : 0;
      d[i] = clamp8(base[0] + n + blot);
      d[i + 1] = clamp8(base[1] + n + blot);
      d[i + 2] = clamp8(base[2] + n * 0.5 + blot * 0.5);
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return canvasTexture(cv, { repeat: true });
}

// 64px off-white ceiling tiles with grid lines (tiles; 2x2 tiles of 32px).
export function makeCeilingTexture() {
  const N = 64;
  const cv = makeCanvas(N, N);
  const g = cv.getContext('2d');
  const r = rngFactory(3303);
  const T = 32;
  for (let ty = 0; ty < N; ty += T) {
    for (let tx = 0; tx < N; tx += T) {
      const v = 236 + (r() - 0.5) * 10;
      g.fillStyle = `rgb(${clamp8(v)},${clamp8(v - 4)},${clamp8(v - 20)})`;
      g.fillRect(tx, ty, T, T);
    }
  }
  g.fillStyle = 'rgb(170,162,140)';
  for (let k = 0; k < N; k += T) {
    g.fillRect(k, 0, 1, N);
    g.fillRect(0, k, N, 1);
  }
  return canvasTexture(cv, { repeat: true });
}

// 128px blue ink blob with a soft alpha edge.
export function makeInkSplatTexture(seed = 0) {
  const N = 128;
  const cv = makeCanvas(N, N);
  const g = cv.getContext('2d');
  const img = g.createImageData(N, N);
  const d = img.data;
  const r = rngFactory(4404 + seed * 7919);
  const harm = [];
  for (let k = 2; k <= 7; k++) {
    harm.push({ k, amp: (6 + r() * 4) / k, ph: r() * Math.PI * 2 });
  }
  const c = (N - 1) / 2;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = x - c, dy = y - c;
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      let R = 44;
      for (const h of harm) R += h.amp * Math.sin(h.k * ang + h.ph);
      R += (r() - 0.5) * 1.5;
      const t = Math.max(0, Math.min(1, (R - dist) / 5));
      const alpha = t * t * (3 - 2 * t);
      const i = (y * N + x) * 4;
      d[i] = 26;
      d[i + 1] = 60;
      d[i + 2] = 255;
      d[i + 3] = Math.round(alpha * 255);
    }
  }
  g.putImageData(img, 0, 0);
  return canvasTexture(cv);
}

// Name tag label: dark rounded-ish plate with the name in `color`.
// Canvas is 64px tall; width fits the text. aspect = w/h.
export function makeNameTagTexture(name, color) {
  const H = 64;
  const font = 'bold 36px monospace';
  const probe = makeCanvas(8, 8).getContext('2d');
  probe.font = font;
  const text = String(name ?? '');
  const tw = Math.ceil(probe.measureText(text).width);
  const W = Math.max(128, tw + 32);
  const cv = makeCanvas(W, H);
  const g = cv.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,0.6)';
  g.fillRect(0, 0, W, H);
  let fill = color ?? '#ffffff';
  if (typeof fill === 'number') fill = '#' + fill.toString(16).padStart(6, '0');
  g.fillStyle = fill;
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, W / 2, H / 2 + 2);
  const texture = canvasTexture(cv);
  return { texture, aspect: W / H };
}

const imageCache = new Map();

// Loads an image once and caches the texture per URL. When loaded,
// texture.userData.aspect = w/h and texture.userData.loaded = true, and an
// 'aspect' event is dispatched on the texture (used by buildBillboard).
export function loadImageTexture(url) {
  const cached = imageCache.get(url);
  if (cached) return cached;
  const tex = new THREE.TextureLoader().load(
    url,
    (t) => {
      const img = t.image;
      const w = img?.naturalWidth ?? img?.width ?? 1;
      const h = img?.naturalHeight ?? img?.height ?? 1;
      t.userData.aspect = w / h;
      t.userData.loaded = true;
      t.dispatchEvent({ type: 'aspect' });
    },
    undefined,
    () => {
      console.warn('[textures] no se pudo cargar', url);
      tex.userData.loaded = true; // give up; keep aspect 1
      tex.dispatchEvent({ type: 'aspect' });
    },
  );
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.aspect = 1;
  tex.userData.loaded = false;
  imageCache.set(url, tex);
  return tex;
}
