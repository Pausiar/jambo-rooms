// STUB (P0): replaced by T1. Signatures follow plan §3.1.
import { CFG } from '../config.js';

export function createWorld(seed, cfg = CFG) {
  return {
    seed,
    isSolidCell: () => false,
    isSolidAt: () => false,
    cellOf: (x) => Math.floor(x / cfg.CELL),
    cellCenter: (g) => (g + 0.5) * cfg.CELL,
    collideCircle: (x, z) => ({ x, z }),
    moveCircle: (x, z) => ({ x, z }),
    raycast: () => ({ hit: false, dist: Infinity, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, kind: null }),
    lineOfSight: () => true,
    findSpawnPoint: () => null,
    chunkOf: (x) => Math.floor(x / (cfg.CELL * cfg.CHUNK_CELLS)),
    getChunkData: () => ({ solids: [], lights: [], cables: [] }),
    getCableById: () => null,
    getCablesNear: () => [],
    spawnPointsAroundOrigin: (n) => Array.from({ length: n }, () => ({ x: 0, z: 0 })),
  };
}
