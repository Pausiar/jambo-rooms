export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Shortest-path interpolation between two angles (radians).
export function lerpAngle(a, b, t) {
  const d = mod(b - a + Math.PI, 2 * Math.PI) - Math.PI;
  return a + d * t;
}

export function dist2D(ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  return Math.sqrt(dx * dx + dz * dz);
}

export function dist3D(ax, ay, az, bx, by, bz) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Plan convention: yaw 0 looks toward -Z, y is up.
export function forwardFromYawPitch(yaw, pitch) {
  const cp = Math.cos(pitch);
  return {
    x: -Math.sin(yaw) * cp,
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * cp,
  };
}

export function normalize(v) {
  const len = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (len === 0) return { x: 0, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function angleBetween(v1, v2) {
  const l1 = Math.sqrt(v1.x * v1.x + v1.y * v1.y + v1.z * v1.z);
  const l2 = Math.sqrt(v2.x * v2.x + v2.y * v2.y + v2.z * v2.z);
  if (l1 === 0 || l2 === 0) return 0;
  const dot = (v1.x * v2.x + v1.y * v2.y + v1.z * v2.z) / (l1 * l2);
  return Math.acos(clamp(dot, -1, 1));
}

// Positive modulo.
export function mod(a, n) {
  return ((a % n) + n) % n;
}
