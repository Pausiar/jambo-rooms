// Entry point (plan §6): URL params, menu flow and session bootstrap.
// The host's own player always joins through a local pair, so solo, host and guest
// share one client path (clientGame.js).
import { CFG } from './config.js';
import { HostSim } from './sim/hostSim.js';
import { createHostSession } from './net/hostSession.js';
import { createClientSession } from './net/clientSession.js';
import { createLocalPair, createBCHost, bcConnect } from './net/transport.js';
import { createPeerHost, peerConnect } from './net/peerTransport.js';
import { randomSeed } from './util/rng.js';
import { showMenu, setMenuStatus } from './ui/menu.js';
import { createClientGame } from './game/clientGame.js';

const DEFAULT_NAME = 'Jugador';
const MAX_NAME = 16;
const LOCAL_HOST_ID = 'host-local';
const LOCAL_CLIENT_ID = 'local';
const HOST_ERROR = 'No se pudo crear la sala. Comprueba la conexión e inténtalo de nuevo.';

const params = new URLSearchParams(window.location.search);
const opts = {
  room: params.get('room') || null,
  useBC: params.get('transport') === 'bc',
  offline: params.get('offline') === '1',
  autostart: params.get('autostart') === '1',
  autojoin: params.get('autojoin') === '1',
  name: params.get('name'),
  test: params.get('test') === '1',
};

// Debug hook (plan §4). clientGame.js fills in the live fields and the debug functions.
const hook = {
  ready: false,
  mode: null,
  roomId: null,
  inviteLink: null,
  localId: null,
  world: null,
  session: null,
  sim: null,
  eventLog: [],
  test: opts.test,
  debug: {
    spawn: () => null,
    giveItem() {},
    fanta() {},
    damage() {},
    teleport() {},
    lookAt() {},
    collectAll() {},
    collect() {},
    nutella() {},
    pieces: () => [],
  },
};
window.__jambo = hook;

function cleanName(raw) {
  const s = String(raw ?? '').trim().slice(0, MAX_NAME).trim();
  return s || DEFAULT_NAME;
}

// location.origin + location.pathname keeps the subpath used on GitHub Pages.
function inviteLinkFor(roomId, useBC) {
  const base = window.location.origin + window.location.pathname;
  return `${base}?room=${encodeURIComponent(roomId)}${useBC ? '&transport=bc' : ''}`;
}

function returnToStart() {
  window.location.href = window.location.origin + window.location.pathname;
}

function enterGame({ mode, session, welcome, sim = null, roomId = null, useBC = false }) {
  const inviteLink = roomId ? inviteLinkFor(roomId, useBC) : null;
  hook.mode = mode;
  hook.roomId = roomId;
  hook.inviteLink = inviteLink;
  hook.session = session;
  hook.localId = session.localId;
  hook.sim = sim;
  const game = createClientGame({
    hook,
    canvas: document.getElementById('game'),
    session,
    welcome,
    mode,
    hostSim: sim,
    inviteLink,
    testMode: opts.test,
    onBack: returnToStart,
  });
  game.start();
}

// Solo play and the host's own player: a local pair into the host session.
async function startHostSession({ sim, hostTransport, name }) {
  const hostSession = createHostSession({ sim, hostTransport, cfg: CFG });
  let roomId = null;
  try {
    roomId = await hostSession.start();
  } catch {
    hostSession.stop();
    throw new Error(HOST_ERROR);
  }
  const [hostEnd, localEnd] = createLocalPair(LOCAL_HOST_ID, LOCAL_CLIENT_ID);
  hostSession.acceptConnection(hostEnd);
  const session = createClientSession(localEnd, { name, cfg: CFG });
  const welcome = await session.ready;
  return { session, welcome, roomId };
}

async function startHost(name) {
  const sim = new HostSim({ seed: randomSeed() });
  const hostTransport = opts.useBC ? createBCHost() : createPeerHost(CFG);
  const { session, welcome, roomId } = await startHostSession({ sim, hostTransport, name });
  enterGame({ mode: 'host', session, welcome, sim, roomId, useBC: opts.useBC });
}

async function startSolo(name) {
  const sim = new HostSim({ seed: randomSeed() });
  const { session, welcome } = await startHostSession({ sim, hostTransport: null, name });
  enterGame({ mode: 'solo', session, welcome, sim, roomId: null });
}

async function startJoin(name, roomId) {
  const conn = opts.useBC ? await bcConnect(roomId) : await peerConnect(roomId, CFG);
  const session = createClientSession(conn, { name, cfg: CFG });
  let welcome;
  try {
    welcome = await session.ready;
  } catch (err) {
    conn.close();
    throw err;
  }
  enterGame({ mode: 'client', session, welcome, sim: null, roomId, useBC: opts.useBC });
}

// ---- menu flow ----

let busy = false;

function openMenu(status = '', isError = false) {
  busy = false;
  showMenu({
    hasRoom: !!opts.room && !opts.offline,
    defaultName: opts.name ?? undefined,
    onCreate: (name) => attempt(() => (opts.offline ? startSolo(name) : startHost(name))),
    onJoin: (name) => attempt(() => startJoin(cleanName(name), opts.room)),
    onSolo: (name) => attempt(() => startSolo(cleanName(name))),
  });
  if (status) setMenuStatus(status, isError);
}

async function attempt(task) {
  if (busy) return;
  busy = true;
  setMenuStatus('Conectando…');
  try {
    await task();
  } catch (err) {
    openMenu(err?.message || 'Error desconocido', true);
  }
}

// ---- boot ----

function boot() {
  const name = cleanName(opts.name);
  if (opts.autojoin && opts.room && !opts.offline) {
    attempt(() => startJoin(name, opts.room));
    return;
  }
  if (opts.autostart) {
    if (opts.offline) attempt(() => startSolo(name));
    else if (opts.room) attempt(() => startJoin(name, opts.room));
    else attempt(() => startHost(name));
    return;
  }
  openMenu();
}

boot();
