// STUB (P0): replaced by T2. Signature follows plan §3.6.
import { CFG } from '../config.js';

const noopHandle = () => ({ stop() {}, setPosition() {}, setVolume() {} });

export function createAudioManager({ basePath = '/assets/sfx/', names = CFG.SFX } = {}) {
  return {
    unlock: async () => {},
    preload: async () => {},
    play: () => noopHandle(),
    setListener() {},
    setMasterVolume() {},
    isFallback: () => false,
  };
}
