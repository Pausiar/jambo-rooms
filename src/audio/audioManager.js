// T2: Web Audio manager. Loads sfx from basePath+name+'.mp3' (fetch + decodeAudioData); any failure
// (404, network, decode) falls back to a synthesized placeholder from synth.js. Never throws.
// Handles returned before preload has produced a buffer are no-ops (handle.real === false).
import { CFG } from '../config.js';
import { synthesize } from './synth.js';

const APP_BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';

// '/assets/sfx/' becomes '<BASE_URL>assets/sfx/', so a non-root Vite base still works.
// Absolute URLs and relative paths are used as given.
function resolveBase(basePath) {
  if (/^(https?:)?\/\//.test(basePath)) return basePath;
  if (!basePath.startsWith('/')) return basePath;
  return APP_BASE.replace(/\/+$/, '') + basePath;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setVec(param3, x, y, z) {
  // param3 is a PannerNode or an AudioListener (both expose positionX/Y/Z).
  param3.positionX.value = x;
  param3.positionY.value = y;
  param3.positionZ.value = z;
}

const noopHandle = () => ({ real: false, stop() {}, setPosition() {}, setVolume() {} });

export function createAudioManager({ basePath = '/assets/sfx/', names = CFG.SFX } = {}) {
  const root = resolveBase(basePath);
  const buffers = new Map();
  const loads = new Map(); // name -> promise of its (single) load attempt
  const fallback = new Set();
  let ctx = null;
  let master = null;
  let preloadP = null;

  function ensureCtx() {
    if (ctx) return ctx;
    try {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      master = null;
    }
    return ctx;
  }

  function urlFor(name) {
    return root + name + '.mp3';
  }

  async function loadOne(name) {
    let buf = null;
    try {
      const res = await fetch(urlFor(name));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      buf = await ctx.decodeAudioData(await res.arrayBuffer());
    } catch {
      buf = null;
    }
    if (!buf) {
      fallback.add(name);
      try {
        buf = ctx ? await synthesize(name, ctx.sampleRate) : null;
      } catch {
        buf = null;
      }
    }
    if (buf) buffers.set(name, buf);
  }

  // One load attempt per name, shared by preload and lazy play. Never rejects.
  function ensureLoad(name) {
    if (!loads.has(name)) {
      loads.set(
        name,
        loadOne(name).catch(() => {
          fallback.add(name);
        }),
      );
    }
    return loads.get(name);
  }

  async function doPreload() {
    try {
      ensureCtx();
      await Promise.all(
        names.map((name) => {
          if (!ctx) {
            // No Web Audio at all: every sound is a silent placeholder.
            fallback.add(name);
            return Promise.resolve();
          }
          return ensureLoad(name);
        }),
      );
    } catch {
      // Never throws.
    }
  }

  function setPanner(panner, x, y, z) {
    if (panner.positionX) setVec(panner, x, y, z);
    else panner.setPosition(x, y, z);
  }

  function liveHandle(src, gain, panner) {
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      try { src.onended = null; } catch {}
      try { src.disconnect(); } catch {}
      try { gain.disconnect(); } catch {}
      if (panner) { try { panner.disconnect(); } catch {} }
    };
    src.onended = release;
    return {
      real: true,
      stop() {
        if (done) return;
        try { src.stop(); } catch {}
        release();
      },
      setPosition(x, y, z) {
        if (panner && !done) setPanner(panner, x, y, z);
      },
      setVolume(v) {
        if (!done) gain.gain.value = v;
      },
    };
  }

  const mgr = {
    async unlock() {
      try {
        ensureCtx();
        if (ctx && ctx.state !== 'running') await ctx.resume();
      } catch {
        // Ignore: audio stays silent until a later gesture.
      }
    },

    preload() {
      if (!preloadP) preloadP = doPreload();
      return preloadP;
    },

    play(name, opts = {}) {
      const {
        pos = null,
        volume = 1,
        loop = false,
        refDistance = 3,
        maxDistance = 60,
        rolloff = 1.2,
      } = opts;
      // Lazy names (e.g. 'noises/noise07') are fetched on first use. This call gets a
      // no-op handle; later calls play once the buffer is ready.
      try {
        if (ctx && !buffers.has(name) && !loads.has(name)) ensureLoad(name);
      } catch {
        // Never throws.
      }
      const buf = buffers.get(name);
      if (!ctx || !buf || !master) return noopHandle();
      try {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = !!loop;
        const gain = ctx.createGain();
        gain.gain.value = volume;
        src.connect(gain);
        let panner = null;
        if (pos) {
          panner = ctx.createPanner();
          panner.panningModel = 'HRTF';
          panner.distanceModel = 'inverse';
          panner.refDistance = refDistance;
          panner.maxDistance = maxDistance;
          panner.rolloffFactor = rolloff;
          setPanner(panner, pos.x, pos.y, pos.z);
          gain.connect(panner);
          panner.connect(master);
        } else {
          gain.connect(master);
        }
        const handle = liveHandle(src, gain, panner);
        src.start(0);
        return handle;
      } catch {
        return noopHandle();
      }
    },

    setListener(pos, fwd, up = { x: 0, y: 1, z: 0 }) {
      if (!ctx) return;
      try {
        const L = ctx.listener;
        if (L.positionX) {
          setVec(L, pos.x, pos.y, pos.z);
          L.forwardX.value = fwd.x;
          L.forwardY.value = fwd.y;
          L.forwardZ.value = fwd.z;
          L.upX.value = up.x;
          L.upY.value = up.y;
          L.upZ.value = up.z;
        } else {
          L.setPosition(pos.x, pos.y, pos.z);
          L.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z);
        }
      } catch {
        // Ignore listener update failures.
      }
    },

    setMasterVolume(v) {
      if (master) master.gain.value = v;
    },

    isFallback(name) {
      return fallback.has(name);
    },
  };

  // Dev-only helper: plays every configured sound in turn (placeholders are labelled as fallback).
  if (import.meta.env && import.meta.env.DEV && typeof window !== 'undefined') {
    window.__jamboAudioTest = async () => {
      await mgr.unlock();
      await mgr.preload();
      const results = [];
      for (const name of names) {
        const buf = buffers.get(name);
        const dur = buf ? buf.duration : 0.5;
        const h = mgr.play(name, { volume: 0.6 });
        results.push({ name, fallback: fallback.has(name), real: h.real, duration: dur });
        await sleep(dur * 1000 + 300);
        h.stop();
      }
      return results;
    };
  }

  return mgr;
}
