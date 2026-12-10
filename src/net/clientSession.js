// Client-side session (plan §3.4): welcome/snap/ev handling, ping-based clock
// offset, and snapshot interpolation. Pure JS: runs in Node.

import { CFG } from '../config.js';
import { Emitter } from '../util/emitter.js';
import { createTicker } from '../util/ticker.js';
import { lerp, lerpAngle } from '../util/math.js';
import {
  MSG,
  EV,
  buildHello,
  buildInput,
  buildInteract,
  buildThrow,
  buildStart,
  buildRestart,
  buildPing,
  buildChat,
  sanitizeChat,
} from './protocol.js';

const SNAP_BUFFER = 30;
const OFFSET_SAMPLES = 5;
const MAX_EXTRAPOLATION_MS = 100;

const REJECT_TEXT = {
  full: 'La sala está llena',
};

function indexById(list) {
  const m = new Map();
  for (const item of list ?? []) m.set(item.id, item);
  return m;
}

function median(values) {
  const s = [...values].sort((x, y) => x - y);
  const n = s.length;
  if (n === 0) return 0;
  const mid = n >> 1;
  return n % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Pure interpolation between two snapshots. t=0 gives a, t=1 gives b; t>1
// extrapolates linearly. Ids missing from b are dropped. Ids missing from a
// are taken from b as is. Angles use lerpAngle. hp/alive/item come from b.
export function interpolateSnapshots(a, b, t) {
  const pa = indexById(a?.players);
  const ea = indexById(a?.ents);
  const ja = indexById(a?.projs);

  const players = (b?.players ?? []).map((p) => {
    const q = pa.get(p.id);
    if (!q) return { ...p };
    return {
      ...p,
      x: lerp(q.x, p.x, t),
      z: lerp(q.z, p.z, t),
      yaw: lerpAngle(q.yaw, p.yaw, t),
      pitch: lerp(q.pitch, p.pitch, t),
    };
  });

  const ents = (b?.ents ?? []).map((e) => {
    const q = ea.get(e.id);
    if (!q) return { ...e };
    return {
      ...e,
      x: lerp(q.x, e.x, t),
      y: lerp(q.y, e.y, t),
      z: lerp(q.z, e.z, t),
      ry: lerpAngle(q.ry, e.ry, t),
    };
  });

  const projs = (b?.projs ?? []).map((j) => {
    const q = ja.get(j.id);
    if (!q) return { ...j };
    return {
      ...j,
      x: lerp(q.x, j.x, t),
      y: lerp(q.y, j.y, t),
      z: lerp(q.z, j.z, t),
    };
  });

  return { players, ents, projs };
}

export function createClientSession(conn, { name = 'Jugador', cfg = CFG } = {}) {
  const emitter = new Emitter();
  const snaps = [];
  const offsetSamples = [];
  let offset = 0;
  let inputSeq = 0;
  let lastInputAt = -Infinity;
  let welcomed = false;
  let closed = false;

  let resolveReady;
  let rejectReady;
  const ready = new Promise((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });
  // Callers that never await ready must not get an unhandled rejection.
  ready.catch(() => {});

  const send = (msg) => {
    if (!closed) conn.send(msg);
  };

  const sendPing = () => send(buildPing(performance.now()));

  const getHostNow = () => performance.now() + offset;

  function onWelcome(msg) {
    if (welcomed || closed) return;
    welcomed = true;
    session.localId = msg.you;
    session.hostPlayerId = msg.hostPlayerId;
    session.seed = msg.seed;
    session.roundState = msg.state;
    session.got = Array.isArray(msg.got) ? msg.got : [];
    resolveReady(msg);
  }

  function onReject(msg) {
    if (welcomed) return;
    const err = new Error(REJECT_TEXT[msg.reason] ?? 'Conexión rechazada');
    err.reason = msg.reason;
    rejectReady(err);
  }

  function onPong(msg) {
    const now = performance.now();
    const rtt = now - msg.c;
    offsetSamples.push(msg.h + rtt / 2 - now);
    if (offsetSamples.length > OFFSET_SAMPLES) offsetSamples.shift();
    offset = median(offsetSamples);
  }

  function onSnap(msg) {
    if (!Number.isFinite(msg.time)) return;
    if (Array.isArray(msg.got)) session.got = msg.got;
    snaps.push(msg);
    if (snaps.length > SNAP_BUFFER) snaps.shift();
  }

  function onEv(msg) {
    switch (msg.e) {
      case EV.ROUND_START:
        session.seed = msg.seed;
        session.roundState = 'playing';
        break;
      case EV.GAME_OVER:
        session.roundState = 'over';
        break;
      case EV.WIN:
        session.roundState = 'won';
        break;
      case EV.LOBBY:
        session.roundState = 'lobby';
        break;
      default:
        break;
    }
    emitter.emit('ev', msg);
  }

  conn.onMessage((msg) => {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case MSG.WELCOME:
        onWelcome(msg);
        break;
      case MSG.REJECT:
        onReject(msg);
        break;
      case MSG.PONG:
        onPong(msg);
        break;
      case MSG.SNAP:
        onSnap(msg);
        break;
      case MSG.EV:
        onEv(msg);
        break;
      default:
        break;
    }
  });

  const pingTicker = createTicker(1000 / cfg.PING_MS, () => sendPing());

  conn.onClose(() => {
    if (closed) return;
    closed = true;
    pingTicker.stop();
    if (!welcomed) rejectReady(new Error('Conexión cerrada'));
    emitter.emit('close');
  });

  const session = {
    ready,
    localId: null,
    hostPlayerId: null,
    seed: 0,
    roundState: 'lobby',
    // Collected piece indexes (from welcome and every snapshot). Pieces are not entities:
    // clients compute their positions from `seed`.
    got: [],

    sendInput({ x, z, yaw, pitch, run, tl }) {
      const now = performance.now();
      if (closed || now - lastInputAt < 1000 / cfg.INPUT_HZ) return;
      lastInputAt = now;
      inputSeq += 1;
      send(buildInput({ seq: inputSeq, x, z, yaw, pitch, run, tl }));
    },

    sendInteract(targetId) {
      send(buildInteract(targetId));
    },

    sendThrow(origin, dir) {
      send(buildThrow(origin, dir));
    },

    sendStart() {
      send(buildStart());
    },

    sendRestart() {
      send(buildRestart());
    },

    // Sends a chat line. Returns false (and sends nothing) when the sanitized text is empty.
    sendLaugh() {
      send({ t: MSG.LAUGH });
    },

    sendChat(text) {
      const clean = sanitizeChat(text);
      if (!clean) return false;
      send(buildChat(clean));
      return true;
    },

    onEvent(cb) {
      return emitter.on('ev', cb);
    },

    onClose(cb) {
      return emitter.on('close', cb);
    },

    getHostNow,

    getLatestSnapshot() {
      return snaps[snaps.length - 1] ?? null;
    },

    getView() {
      const view = buildView();
      view.got = session.got;
      return view;
    },
  };

  // Interpolated {players, ents, projs} at getHostNow() - INTERP_DELAY_MS.
  function buildView() {
    const empty = { players: [], ents: [], projs: [] };
    const n = snaps.length;
    if (n === 0) return empty;

    const latest = snaps[n - 1];
    const rt = getHostNow() - cfg.INTERP_DELAY_MS;
    let view;

    if (rt >= latest.time) {
      // Past the newest snapshot: extrapolate from the last pair, at most 100ms.
      const prev = snaps[n - 2];
      if (!prev || latest.time <= prev.time) {
        view = interpolateSnapshots(null, latest, 0);
      } else {
        const lead = Math.min(rt - latest.time, MAX_EXTRAPOLATION_MS);
        view = interpolateSnapshots(prev, latest, 1 + lead / (latest.time - prev.time));
      }
    } else if (rt <= snaps[0].time) {
      view = interpolateSnapshots(null, snaps[0], 0);
    } else {
      // Find the pair a <= rt < b. snaps[n-1] is known to be newer than rt.
      let i = n - 2;
      while (i > 0 && snaps[i].time > rt) i--;
      const a = snaps[i];
      const b = snaps[i + 1];
      const span = b.time - a.time;
      const t = span > 0 ? (rt - a.time) / span : 1;
      view = interpolateSnapshots(a, b, t);
    }

    // Players missing from the newest snapshot are dropped; their
    // hp/alive/item always come from the newest snapshot.
    const lp = indexById(latest.players);
    view.players = view.players
      .filter((p) => lp.has(p.id))
      .map((p) => {
        const l = lp.get(p.id);
        return { ...p, hp: l.hp, alive: l.alive, item: l.item, vl: l.vl ?? 0, mn: l.mn ?? 0, hd: l.hd ?? 0, fc: l.fc, pt: l.pt ?? 0, tl: l.tl ?? 0, dm: l.dm ?? 0, wr: l.wr ?? 0, lq: l.lq ?? -1, pk: l.pk ?? 0 };
      });
    return view;
  }

  sendPing();
  send(buildHello(name));

  return session;
}
