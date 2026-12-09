// STUB (P0): replaced by T12. Signature follows plan §3.6.
export function createController(world, cfg) {
  return {
    state: { x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0 },
    update() {},
    teleport() {},
    applyImpulse() {},
    getEye: () => ({ x: 0, y: 1.6, z: 0 }),
    getForward: () => ({ x: 0, y: 0, z: -1 }),
    applyToCamera() {},
    isRunning: () => false,
  };
}
