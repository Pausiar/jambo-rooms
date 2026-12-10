// Minimap for La Llosa: static map pre-rendered once, cropped/rotated around the player each frame.
const SIZE = 190;       // on-screen px
const VIEW = 110;       // metres shown from the player to the edge
const SCALE = 1.5;      // px per metre of the pre-rendered map

export function createMinimap(parent = document.body) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  canvas.id = 'jr-minimap';
  canvas.style.cssText = `position:absolute;top:110px;left:14px;width:${SIZE}px;height:${SIZE}px;border-radius:50%;border:3px solid #111;box-shadow:0 0 0 2px #e8d9a0;display:none;z-index:5;background:#8a9a6a;pointer-events:none`;
  parent.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  let base = null, info = null, half = 300;

  function build(i) {
    info = i; half = i.size;
    base = document.createElement('canvas');
    base.width = base.height = Math.ceil(half * 2 * SCALE);
    const c = base.getContext('2d');
    const X = (x) => (x + half) * SCALE, Z = (z) => (z + half) * SCALE;
    c.fillStyle = '#9fae7a'; c.fillRect(0, 0, base.width, base.height);
    c.fillStyle = '#c9c2b0';
    for (const b of i.buildings) c.fillRect(X(b.x - b.w / 2), Z(b.z - b.d / 2), b.w * SCALE, b.d * SCALE);
    c.fillStyle = '#6f9a54';
    for (const t of i.trees) c.fillRect(X(t.x) - 1, Z(t.z) - 1, 2, 2);
    c.fillStyle = '#e4dcc4';
    for (const pl of i.plazas) { c.beginPath(); pl.poly.forEach(([x, z], k) => (k ? c.lineTo(X(x), Z(z)) : c.moveTo(X(x), Z(z)))); c.closePath(); c.fill(); }
    c.lineCap = c.lineJoin = 'round'; c.strokeStyle = '#4a4a4a';
    for (const r of i.roads) {
      c.lineWidth = Math.max(2, r.width * SCALE);
      c.beginPath(); r.p.forEach(([x, z], k) => (k ? c.lineTo(X(x), Z(z)) : c.moveTo(X(x), Z(z)))); c.stroke();
    }
    const th = i.townHall;
    c.fillStyle = '#b5532e'; c.fillRect(X(th.x - th.w / 2), Z(th.z - th.d / 2), th.w * SCALE, th.d * SCALE);
    if (i.route?.length > 1) {
      c.strokeStyle = '#ffd400'; c.lineWidth = 3.5; c.setLineDash([9, 6]);
      c.beginPath(); i.route.forEach(([x, z], k) => (k ? c.lineTo(X(x), Z(z)) : c.moveTo(X(x), Z(z)))); c.stroke();
      c.setLineDash([]);
    }
  }

  return {
    setVisible(v) { canvas.style.display = v ? 'block' : 'none'; },
    // yaw: camera yaw (forward = (-sin yaw, -cos yaw)); the map rotates so forward is up.
    update(worldInfo, px, pz, yaw) {
      if (info !== worldInfo) build(worldInfo);
      ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.save();
      ctx.beginPath(); ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2, 0, Math.PI * 2); ctx.clip();
      ctx.translate(SIZE / 2, SIZE / 2);
      const k = SIZE / (VIEW * 2 * SCALE);
      ctx.scale(k, k);
      ctx.rotate(yaw);
      ctx.translate(-(px + half) * SCALE, -(pz + half) * SCALE);
      ctx.drawImage(base, 0, 0);
      ctx.restore();
      // destination pointer on the rim
      const th = info.townHall;
      const dx = th.x - px, dz = th.z - pz;
      const rel = Math.atan2(dx, -dz) + yaw;
      ctx.save();
      ctx.translate(SIZE / 2, SIZE / 2); ctx.rotate(rel);
      ctx.fillStyle = '#ffd400'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, -SIZE / 2 + 4); ctx.lineTo(-7, -SIZE / 2 + 18); ctx.lineTo(7, -SIZE / 2 + 18); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
      // player arrow
      ctx.save(); ctx.translate(SIZE / 2, SIZE / 2);
      ctx.fillStyle = '#e63232'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(-6, 7); ctx.lineTo(0, 3); ctx.lineTo(6, 7); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    },
  };
}
