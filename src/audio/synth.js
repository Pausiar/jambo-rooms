// T2: OfflineAudioContext placeholder sounds, used when a file in public/assets/sfx/ is missing or fails to load.
// synthesize(name, sampleRate) -> Promise<AudioBuffer>. Unknown names get a short beep.

const TINY = 0.0001;

function makeOffline(sampleRate, dur) {
  const OC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OC) throw new Error('OfflineAudioContext unavailable');
  return new OC(1, Math.max(1, Math.ceil(dur * sampleRate)), sampleRate);
}

// Unstarted white-noise source lasting `dur` seconds.
function noise(ctx, dur) {
  const sr = ctx.sampleRate;
  const buf = ctx.createBuffer(1, Math.max(1, Math.ceil(dur * sr)), sr);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  return src;
}

// Gain node: exponential attack to `peak`, exponential decay to silence at t1.
function envelope(ctx, t0, peak, attack, t1) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(TINY, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  g.gain.exponentialRampToValueAtTime(TINY, t1);
  return g;
}

// Gain node that starts at `peak` at t0 and decays exponentially with time constant tau.
function decayGain(ctx, t0, peak, tau) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(peak, t0);
  g.gain.setTargetAtTime(0, t0, tau);
  return g;
}

// Oscillator with a decaying envelope, routed to `out`.
function tone(ctx, out, type, freq, t0, t1, peak, attack = 0.003) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  const g = envelope(ctx, t0, peak, attack, t1);
  o.connect(g);
  g.connect(out);
  o.start(t0);
  o.stop(t1 + 0.01);
}

// Deterministic PRNG (mulberry32) so seeded recipes render identically every time.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Gain node: exponential attack to `peak` over `attack` s, then exponential decay with time constant tau from there.
function attackDecay(ctx, t0, peak, attack, tau) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(TINY, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  g.gain.setTargetAtTime(0, t0 + attack, tau);
  return g;
}

function distortionCurve(k) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

const RECIPES = {
  // 4 bell strikes 1s apart with a ticking click underneath. 5s.
  clock: {
    dur: 5,
    build(ctx, out) {
      for (let i = 0; i < 4; i++) {
        const t = i * 1;
        tone(ctx, out, 'sine', 220, t, t + 1.2, 0.5);
        tone(ctx, out, 'sine', 220 * 2.76, t, t + 0.7, 0.25);
        tone(ctx, out, 'sine', 220 * 5.4, t, t + 0.4, 0.12);
      }
      for (let k = 0; k < 10; k++) {
        tone(ctx, out, 'square', 1600, k * 0.5, k * 0.5 + 0.02, 0.06, 0.001);
      }
    },
  },

  // 2s loopable: bandpassed noise amplitude-modulated by a 12 Hz square LFO (24 whole cycles).
  helicopter: {
    dur: 2,
    build(ctx, out) {
      const src = noise(ctx, 2);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 700;
      bp.Q.value = 0.9;
      const amp = ctx.createGain();
      amp.gain.value = 0.5;
      const lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = 12;
      const lfoAmt = ctx.createGain();
      lfoAmt.gain.value = 0.35;
      lfo.connect(lfoAmt);
      lfoAmt.connect(amp.gain);
      const master = ctx.createGain();
      master.gain.value = 0.8;
      src.connect(bp);
      bp.connect(amp);
      amp.connect(master);
      master.connect(out);
      src.start(0);
      lfo.start(0);
      lfo.stop(2);
    },
  },

  // 2.2s: detuned-down sawtooth 180->60 Hz plus noise through a waveshaper, with an envelope.
  godzilla: {
    dur: 2.2,
    build(ctx, out) {
      const ws = ctx.createWaveShaper();
      ws.curve = distortionCurve(20);
      const saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(180, 0);
      saw.frequency.exponentialRampToValueAtTime(60, 2.2);
      const sawG = ctx.createGain();
      sawG.gain.value = 0.6;
      const src = noise(ctx, 2.2);
      const nG = ctx.createGain();
      nG.gain.value = 0.25;
      const env = envelope(ctx, 0, 0.6, 0.12, 2.2);
      saw.connect(sawG);
      sawG.connect(ws);
      src.connect(nG);
      nG.connect(ws);
      ws.connect(env);
      env.connect(out);
      saw.start(0);
      saw.stop(2.2);
      src.start(0);
    },
  },

  // 0.25s square bark 500->250 Hz through a formant bandpass, then 0.6s low-passed noise plus a 70 Hz wobble.
  bark_fart: {
    dur: 0.95,
    build(ctx, out) {
      const bark = ctx.createOscillator();
      bark.type = 'square';
      bark.frequency.setValueAtTime(500, 0);
      bark.frequency.linearRampToValueAtTime(250, 0.25);
      const formant = ctx.createBiquadFilter();
      formant.type = 'bandpass';
      formant.frequency.value = 1000;
      formant.Q.value = 3;
      bark.connect(formant);
      formant.connect(envelope(ctx, 0, 0.6, 0.005, 0.25)).connect(out);
      bark.start(0);
      bark.stop(0.25);

      const fart = noise(ctx, 0.6);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 400;
      fart.connect(lp);
      lp.connect(envelope(ctx, 0.3, 0.5, 0.05, 0.9)).connect(out);
      fart.start(0.3);

      const wob = ctx.createOscillator();
      wob.type = 'sine';
      wob.frequency.value = 70;
      const wobLfo = ctx.createOscillator();
      wobLfo.type = 'sine';
      wobLfo.frequency.value = 8;
      const wobAmt = ctx.createGain();
      wobAmt.gain.value = 10;
      wobLfo.connect(wobAmt);
      wobAmt.connect(wob.frequency);
      wob.connect(envelope(ctx, 0.3, 0.4, 0.05, 0.9)).connect(out);
      wob.start(0.3);
      wob.stop(0.9);
      wobLfo.start(0.3);
      wobLfo.stop(0.9);
    },
  },

  // 1.2s noise through a lowpass sweeping 3k->200 Hz, exp decay, plus a 50 Hz thump.
  explosion: {
    dur: 1.2,
    build(ctx, out) {
      const src = noise(ctx, 1.2);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 1;
      lp.frequency.setValueAtTime(3000, 0);
      lp.frequency.exponentialRampToValueAtTime(200, 1.2);
      src.connect(lp);
      lp.connect(envelope(ctx, 0, 0.9, 0.01, 1.2)).connect(out);
      src.start(0);

      const thump = ctx.createOscillator();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(50, 0);
      thump.frequency.exponentialRampToValueAtTime(30, 0.4);
      thump.connect(envelope(ctx, 0, 0.8, 0.005, 0.4)).connect(out);
      thump.start(0);
      thump.stop(0.41);
    },
  },

  // 2s loop: 60 + 120 Hz sines plus faint low-passed noise. Whole cycles in 2s, so it loops cleanly.
  hum: {
    dur: 2,
    build(ctx, out) {
      const s60 = ctx.createOscillator();
      s60.frequency.value = 60;
      const g60 = ctx.createGain();
      g60.gain.value = 0.2;
      const s120 = ctx.createOscillator();
      s120.frequency.value = 120;
      const g120 = ctx.createGain();
      g120.gain.value = 0.1;
      s60.connect(g60);
      s120.connect(g120);
      g60.connect(out);
      g120.connect(out);
      s60.start(0);
      s60.stop(2);
      s120.start(0);
      s120.stop(2);

      const src = noise(ctx, 2);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 300;
      const ng = ctx.createGain();
      ng.gain.value = 0.02;
      src.connect(lp);
      lp.connect(ng);
      ng.connect(out);
      src.start(0);
    },
  },

  // Two quick sine pops (1250 Hz, then 1650 Hz) with a 0.07s gap. 0.35s.
  // Can opening: click, then a fizz of highpassed noise and a short glug. 0.9s.
  monster: {
    dur: 0.9,
    build(ctx, out) {
      tone(ctx, out, 'square', 1900, 0, 0.02, 0.5, 0.001);
      const src = noise(ctx, 0.9);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3500;
      src.connect(hp);
      hp.connect(envelope(ctx, 0.03, 0.45, 0.02, 0.8)).connect(out);
      src.start(0.03);
      tone(ctx, out, 'sine', 220, 0.5, 0.75, 0.25, 0.03);
    },
  },

  // Placeholder sounds: drop real files in public/assets/sfx/<name>.mp3 to replace them.
  risa: {
    dur: 0.9,
    build(ctx, out) {
      for (let i = 0; i < 5; i++) tone(ctx, out, 'sawtooth', 380 - i * 25, i * 0.16, i * 0.16 + 0.12, 0.3, 0.01);
    },
  },
  '67': {
    dur: 0.8,
    build(ctx, out) {
      tone(ctx, out, 'square', 440, 0, 0.18, 0.4, 0.005);
      tone(ctx, out, 'square', 523, 0.22, 0.6, 0.4, 0.005);
    },
  },
  trompeta: {
    dur: 1.2,
    build(ctx, out) {
      tone(ctx, out, 'sawtooth', 233, 0, 0.5, 0.4, 0.04);
      tone(ctx, out, 'sawtooth', 311, 0.55, 1.15, 0.4, 0.04);
      tone(ctx, out, 'square', 233, 0, 0.5, 0.12, 0.04);
    },
  },
  moto_rev: {
    dur: 1.2,
    build(ctx, out) {
      for (let i = 0; i < 8; i++) tone(ctx, out, 'sawtooth', 90 + i * 22, i * 0.14, i * 0.14 + 0.14, 0.35, 0.01);
    },
  },
  moto_stall: {
    dur: 0.6,
    build(ctx, out) {
      tone(ctx, out, 'sawtooth', 200, 0, 0.5, 0.35, 0.01);
      tone(ctx, out, 'sawtooth', 60, 0.1, 0.55, 0.3, 0.01);
    },
  },
  moto_hit: {
    dur: 0.4,
    build(ctx, out) {
      tone(ctx, out, 'square', 90, 0, 0.3, 0.6, 0.002);
    },
  },
  jaume: {
    dur: 0.7,
    build(ctx, out) {
      tone(ctx, out, 'sine', 130, 0, 0.6, 0.5, 0.02);
      tone(ctx, out, 'sine', 97, 0.15, 0.65, 0.5, 0.02);
    },
  },

  whatsapp: {
    dur: 0.35,
    build(ctx, out) {
      tone(ctx, out, 'sine', 1250, 0, 0.06, 0.5, 0.002);
      tone(ctx, out, 'sine', 1650, 0.13, 0.21, 0.5, 0.002);
    },
  },

  // Gunshot: highpassed noise (800 Hz, decay tau 0.04) with a 90 Hz thump (decay tau 0.08) and slight clipping. 0.35s.
  shot: {
    dur: 0.35,
    build(ctx, out) {
      const ws = ctx.createWaveShaper();
      ws.curve = distortionCurve(3);
      ws.connect(out);

      const src = noise(ctx, 0.35);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 800;
      src.connect(hp);
      hp.connect(decayGain(ctx, 0, 0.8, 0.04)).connect(ws);
      src.start(0);

      const thump = ctx.createOscillator();
      thump.type = 'sine';
      thump.frequency.value = 90;
      thump.connect(decayGain(ctx, 0, 0.9, 0.08)).connect(out);
      thump.start(0);
      thump.stop(0.35);
    },
  },

  // Wet splat: lowpassed noise sweeping 600->200 Hz with a splat envelope, plus a 140->60 Hz sine glide. 0.6s.
  nutella: {
    dur: 0.6,
    build(ctx, out) {
      const src = noise(ctx, 0.6);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(600, 0);
      lp.frequency.exponentialRampToValueAtTime(200, 0.6);
      src.connect(lp);
      lp.connect(envelope(ctx, 0, 0.7, 0.008, 0.6)).connect(out);
      src.start(0);

      const glide = ctx.createOscillator();
      glide.type = 'sine';
      glide.frequency.setValueAtTime(140, 0);
      glide.frequency.exponentialRampToValueAtTime(60, 0.6);
      glide.connect(envelope(ctx, 0, 0.6, 0.005, 0.6)).connect(out);
      glide.start(0);
      glide.stop(0.6);
    },
  },

  // Can opening (0.7s): a 2.5 kHz triangle click plus a noise burst, a highpassed "pssht" hiss with
  // decay tau 0.25, and 12 seeded 4 ms noise ticks between 0.1 and 0.7 s for the fizz.
  fanta: {
    dur: 0.7,
    build(ctx, out) {
      tone(ctx, out, 'triangle', 2500, 0, 0.02, 0.5, 0.001);
      const click = noise(ctx, 0.02);
      click.connect(decayGain(ctx, 0, 0.4, 0.004)).connect(out);
      click.start(0);

      const hiss = noise(ctx, 0.7);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3000;
      hiss.connect(hp);
      hp.connect(attackDecay(ctx, 0, 0.35, 0.01, 0.25)).connect(out);
      hiss.start(0);

      // Fixed noise content and tick times (seed 7) keep the fizz deterministic.
      const rnd = mulberry32(7);
      const tickLen = Math.ceil(0.004 * ctx.sampleRate);
      const tickData = new Float32Array(tickLen);
      for (let i = 0; i < tickLen; i++) tickData[i] = rnd() * 2 - 1;
      for (let k = 0; k < 12; k++) {
        const t = 0.1 + rnd() * 0.6;
        const buf = ctx.createBuffer(1, tickLen, ctx.sampleRate);
        buf.getChannelData(0).set(tickData);
        const tick = ctx.createBufferSource();
        tick.buffer = buf;
        tick.connect(decayGain(ctx, t, 0.12, 0.002)).connect(out);
        tick.start(t);
      }
    },
  },

  // Bite or crunch (0.45s): three 1.8 kHz bandpassed noise bursts (Q 1.5) at 0, 0.12 and 0.24 s,
  // each with decay tau 0.03, plus a 110 Hz thump at t=0 (tau 0.05).
  bocata: {
    dur: 0.45,
    build(ctx, out) {
      for (const t of [0, 0.12, 0.24]) {
        const src = noise(ctx, 0.2);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1800;
        bp.Q.value = 1.5;
        src.connect(bp);
        bp.connect(decayGain(ctx, t, 0.7, 0.03)).connect(out);
        src.start(t);
      }

      const thump = ctx.createOscillator();
      thump.type = 'sine';
      thump.frequency.value = 110;
      thump.connect(decayGain(ctx, 0, 0.8, 0.05)).connect(out);
      thump.start(0);
      thump.stop(0.45);
    },
  },

  // Generic short blip for the lazy 'noises/*' files when they are missing. 0.12s.
  noiseBlip: {
    dur: 0.12,
    build(ctx, out) {
      tone(ctx, out, 'triangle', 620, 0, 0.12, 0.3);
    },
  },

  // Fallback for unknown names: 0.1s beep.
  unknown: {
    dur: 0.1,
    build(ctx, out) {
      tone(ctx, out, 'sine', 880, 0, 0.1, 0.3);
    },
  },
};

const NOISES_PREFIX = 'noises/';

// Recipe lookup: an exact name first, then the generic blip for 'noises/*', then the beep.
function recipeFor(name) {
  if (typeof name === 'string' && Object.hasOwn(RECIPES, name)) return RECIPES[name];
  if (typeof name === 'string' && name.startsWith(NOISES_PREFIX)) return RECIPES.noiseBlip;
  return RECIPES.unknown;
}

export async function synthesize(name, sampleRate = 44100) {
  const recipe = recipeFor(name);
  const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 44100;
  const ctx = makeOffline(sr, recipe.dur);
  recipe.build(ctx, ctx.destination);
  return ctx.startRendering();
}
