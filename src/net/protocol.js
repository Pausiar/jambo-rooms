// Wire protocol (plan §4). Pure JS: no DOM, no three. Runs in Node.
import { CFG } from '../config.js';

export const PROTOCOL_VERSION = 1;

export const MSG = Object.freeze({
  // client -> host
  HELLO: 'hello',
  INPUT: 'input',
  INTERACT: 'interact',
  THROW: 'throw',
  START: 'start',
  RESTART: 'restart',
  PING: 'ping',
  CHAT: 'chat',
  LAUGH: 'laugh',
  // host -> client
  WELCOME: 'welcome',
  REJECT: 'reject',
  PONG: 'pong',
  SNAP: 'snap',
  EV: 'ev',
});

export const EV = Object.freeze({
  PLAYER_JOINED: 'playerJoined',
  PLAYER_LEFT: 'playerLeft',
  LOBBY: 'lobby',
  ROUND_START: 'roundStart',
  DAMAGE: 'damage',
  DEATH: 'death',
  GAME_OVER: 'gameOver',
  SET_POS: 'setPos',
  CLOCK_START: 'clockStart',
  CLOCK_CANCEL: 'clockCancel',
  CLOCK_RESULT: 'clockResult',
  RADA_TAKEN: 'radaTaken',
  MONSTER_TAKEN: 'monsterTaken',
  REVIVE: 'revive',
  HIDE: 'hide',
  UNHIDE: 'unhide',
  CABLE_PULLED: 'cablePulled',
  INK_SPLAT: 'inkSplat',
  INK_HIT: 'inkHit',
  EXPLOSION: 'explosion',
  SFX: 'sfx',
  POOP: 'poop',
  ITEM_GIVEN: 'itemGiven',
  IMPULSE: 'impulse',
  CHAT: 'chat',
  ENT_DEATH: 'entDeath',
  PIECE_COLLECTED: 'pieceCollected',
  WIN: 'win',
  NUTELLA_HIT: 'nutellaHit',
  VEIL_HIT: 'veilHit',
  SHOT: 'shot',
  BOND_SPAWNED: 'bondSpawned',
  BUFF: 'buff',
  HEAL: 'heal',
});

// Snapshot entity kinds (snap.ents[].k) beyond clock|chaser|ink|dog:
//   locker   s: free|busy|cool, o = occupant pid while busy (snapshot player hd:1 = hidden inside)
//   monster  s: idle|taken (Monster Mango Loco floor pickup; the taker carries it: snapshot player mn:1)
//   rada     s: idle|taken, v: players|pieces (the radar item: bar of player dots / white piece dots)
//   clock    s: idle|spin|done
//   (snapshot also carries rada: [pid,...] / radap: [pid,...] = players whose player/piece radar is on)
//   (snapshot players also carry vl: 1 while a black veil is on them)
//   foot     s: walk|leave
//   preacher s: walk|leave
//   vale     s: walk|leave
//   wallchar s: idle|used, ry = wall-facing yaw
//   bond     s: follow|shoot|leave, o = owner pid
//   rabbit   s: idle|active|done (idle = masked, active = unmasked and making noise,
//            done = masked again, leaving). Noises are NOT a new event: the host
//            emits the existing sfx event {e:'sfx', name:'noises/noiseNN', x, y, z}
//            with NN in 01..11 (lazy files at public/assets/sfx/noises/noiseNN.mp3;
//            they are not in CFG.SFX and not preloaded).
//   vending  s: ready|cooldown, ry = wall-facing yaw, c = whole seconds of cooldown left (0 when ready)
//   bread    s: idle|eaten (an eaten bread is dropped from the next snapshot)

// All floats on the wire are rounded to 2 decimals.
export function r2(n) {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

// ---- client -> host builders ----

export const buildHello = (name) => ({ t: MSG.HELLO, name: String(name), v: PROTOCOL_VERSION });

export const buildInput = ({ seq, x, z, yaw, pitch, run, tl }) => ({
  t: MSG.INPUT,
  seq,
  x: r2(x),
  z: r2(z),
  yaw: r2(yaw),
  pitch: r2(pitch),
  run: run ? 1 : 0,
  tl: tl ? 1 : 0,
});

export const buildInteract = (target) => ({ t: MSG.INTERACT, target: String(target) });

export const buildThrow = (o, d) => ({
  t: MSG.THROW,
  o: { x: r2(o.x), y: r2(o.y), z: r2(o.z) },
  d: { x: r2(d.x), y: r2(d.y), z: r2(d.z) },
});

export const buildStart = () => ({ t: MSG.START });

export const buildRestart = () => ({ t: MSG.RESTART });

export const buildPing = (c) => ({ t: MSG.PING, c });

export const buildChat = (text) => ({ t: MSG.CHAT, text: sanitizeChat(text) });

// Chat text: no HTML escaping here. The UI must render it with textContent only.
// Control chars, bidi/zero-width marks become spaces; whitespace collapses; the
// result is cut on code points (emoji are not split) to `max`.
const CHAT_STRIP_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]/g;
export function sanitizeChat(text, max = CFG.CHAT.MAX_LEN) {
  let s = String(text ?? '').replace(CHAT_STRIP_RE, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  s = Array.from(s).slice(0, max).join('');
  return s.trim();
}

// ---- host -> client builders ----

export const buildPong = (c, h) => ({ t: MSG.PONG, c, h: r2(h) });

export const buildReject = (reason) => ({ t: MSG.REJECT, reason });

// fields: {you, hostPlayerId, seed, state, startedAt, hostNow, spawn, players, decals, poops}
export const buildWelcome = (fields) => ({ t: MSG.WELCOME, ...fields });

// fields: {tick, time, elapsed, players, ents, projs}. The caller rounds floats with r2.
export const buildSnap = (fields) => ({ t: MSG.SNAP, ...fields });

// Event envelope: {t:'ev', e:<EV>, ...fields}. Targeted events are sent to one pid by the host.
export const buildEv = (e, fields = {}) => ({ t: MSG.EV, e, ...fields });

// ---- validation ----

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isVec3 = (v) => isObj(v) && isNum(v.x) && isNum(v.y) && isNum(v.z);

// Shallow check of a client -> host message. Unknown types and malformed
// fields return false and the host drops the message.
export function validateClientMsg(msg) {
  if (!isObj(msg) || typeof msg.t !== 'string') return false;
  switch (msg.t) {
    case MSG.HELLO:
      return typeof msg.name === 'string' && isNum(msg.v);
    case MSG.INPUT:
      return (
        isNum(msg.seq) &&
        isNum(msg.x) &&
        isNum(msg.z) &&
        isNum(msg.yaw) &&
        isNum(msg.pitch) &&
        (msg.run === 0 || msg.run === 1)
      );
    case MSG.INTERACT:
      return typeof msg.target === 'string' && msg.target.length > 0;
    case MSG.THROW:
      return isVec3(msg.o) && isVec3(msg.d);
    case MSG.START:
    case MSG.RESTART:
    case MSG.LAUGH:
      return true;
    case MSG.PING:
      return isNum(msg.c);
    case MSG.CHAT:
      return typeof msg.text === 'string' && msg.text.length <= 1000;
    default:
      return false;
  }
}
