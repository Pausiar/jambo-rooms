import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CFG } from '../../src/config.js';
import { createHostSession } from '../../src/net/hostSession.js';
import { createClientSession, interpolateSnapshots } from '../../src/net/clientSession.js';

// ---- test-only helpers (no transport.js import) ----

// One end of an in-memory pair. Sends are delivered in microtasks, in order.
// close() marks both ends closed now and fires onClose after queued messages.
function createLocalPair(idA = 'a', idB = 'b') {
  const makeEnd = (id) => {
    const end = { id, peer: null, closed: false, msgCbs: [], closeCbs: [] };
    end.send = (obj) => {
      if (end.closed || !end.peer) return;
      const data = structuredClone(obj);
      const target = end.peer;
      queueMicrotask(() => {
        for (const cb of target.msgCbs) cb(data);
      });
    };
    end.onMessage = (cb) => {
      end.msgCbs.push(cb);
    };
    end.onClose = (cb) => {
      end.closeCbs.push(cb);
    };
    end.close = () => {
      if (end.closed) return;
      end.closed = true;
      const peer = end.peer;
      if (peer) peer.closed = true;
      queueMicrotask(() => {
        for (const cb of end.closeCbs) cb();
        if (peer) for (const cb of peer.closeCbs) cb();
      });
    };
    return end;
  };
  const a = makeEnd(idA);
  const b = makeEnd(idB);
  a.peer = b;
  b.peer = a;
  return [a, b];
}

// Conn whose sent messages go to onSend, and that can deliver messages to the session.
function createFakeConn(onSend = () => {}) {
  const msgCbs = [];
  const closeCbs = [];
  let closed = false;
  const conn = {
    id: 'fake',
    sent: [],
    send(msg) {
      conn.sent.push(msg);
      onSend(msg, conn);
    },
    onMessage(cb) {
      msgCbs.push(cb);
    },
    onClose(cb) {
      closeCbs.push(cb);
    },
    close() {
      if (closed) return;
      closed = true;
      for (const cb of closeCbs) cb();
    },
    deliver(msg) {
      for (const cb of msgCbs) cb(msg);
    },
  };
  return conn;
}

// Fake HostSim with the methods the sessions use.
function createFakeSim() {
  const sim = {
    players: new Map(),
    removed: [],
    handled: [],
    listeners: [],
    steps: 0,
    snaps: 0,
    addPlayer(id, name) {
      const ps = { id, name, color: `#${sim.players.size}` };
      sim.players.set(id, ps);
      return ps;
    },
    removePlayer(id) {
      sim.players.delete(id);
      sim.removed.push(id);
    },
    handleMessage(pid, msg) {
      sim.handled.push({ pid, msg });
    },
    step() {
      sim.steps += 1;
    },
    buildWelcome(pid) {
      return {
        you: pid,
        hostPlayerId: 'host',
        seed: 1234,
        state: 'lobby',
        startedAt: 0,
        hostNow: performance.now(),
        spawn: { x: 0, z: 0 },
        players: [...sim.players.values()],
        decals: [],
        poops: [],
      };
    },
    buildSnapshot() {
      sim.snaps += 1;
      return {
        tick: sim.snaps,
        time: performance.now(),
        elapsed: 0,
        players: [...sim.players.keys()].map((id) => ({
          id, x: 0, z: 0, yaw: 0, pitch: 0, hp: 100, alive: true, item: null,
        })),
        ents: [],
        projs: [],
      };
    },
    onEvent(cb) {
      sim.listeners.push(cb);
      return () => {
        sim.listeners = sim.listeners.filter((f) => f !== cb);
      };
    },
    // Test helper: emit a sim event {e,...} to everyone (toPid null) or one pid.
    emit(ev, toPid = null) {
      for (const cb of [...sim.listeners]) cb(ev, toPid);
    },
  };
  return sim;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(pred, timeoutMs = 2000) {
  const start = performance.now();
  while (!pred()) {
    if (performance.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await delay(2);
  }
}

const snapPlayer = (id, x, z = 0, extra = {}) => ({
  id, x, z, yaw: 0, pitch: 0, hp: 100, alive: true, item: null, ...extra,
});

// ---- hello / welcome / reject ----

test('hello gets welcome and the player is added to the sim', async () => {
  const sim = createFakeSim();
  const host = createHostSession({ sim, cfg: CFG });
  const [hostEnd, clientEnd] = createLocalPair('p1', 'c1');
  host.acceptConnection(hostEnd);
  const client = createClientSession(clientEnd, { name: 'Ana', cfg: CFG });

  const welcome = await client.ready;
  assert.equal(welcome.t, 'welcome');
  assert.equal(client.localId, 'p1');
  assert.equal(client.hostPlayerId, 'host');
  assert.equal(client.seed, 1234);
  assert.equal(client.roundState, 'lobby');
  assert.equal(sim.players.get('p1').name, 'Ana');
  host.stop();
});

test('the 9th player is rejected with reason full', async () => {
  const sim = createFakeSim();
  const host = createHostSession({ sim, cfg: CFG });
  const clients = [];
  for (let i = 1; i <= CFG.MAX_PLAYERS; i++) {
    const [h, c] = createLocalPair(`p${i}`, `c${i}`);
    host.acceptConnection(h);
    clients.push(createClientSession(c, { name: `J${i}`, cfg: CFG }));
  }
  await Promise.all(clients.map((c) => c.ready));
  assert.equal(sim.players.size, CFG.MAX_PLAYERS);

  const [h9, c9] = createLocalPair('p9', 'c9');
  host.acceptConnection(h9);
  const extra = createClientSession(c9, { name: 'X', cfg: CFG });
  await assert.rejects(extra.ready, (err) => err.reason === 'full');
  assert.equal(sim.players.has('p9'), false);
  host.stop();
});

test('ready rejects when the connection closes before welcome', async () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  conn.close();
  await assert.rejects(client.ready, /Conexión cerrada/);
});

// ---- routing, targeted events, and join/leave broadcasts ----

test('targeted events reach only their pid; broadcasts reach everyone', async () => {
  const sim = createFakeSim();
  const host = createHostSession({ sim, cfg: CFG });

  const [h1, c1] = createLocalPair('p1', 'c1');
  host.acceptConnection(h1);
  const a = createClientSession(c1, { name: 'A', cfg: CFG });
  await a.ready;
  const aEvents = [];
  a.onEvent((ev) => aEvents.push(ev));

  const [h2, c2] = createLocalPair('p2', 'c2');
  host.acceptConnection(h2);
  const b = createClientSession(c2, { name: 'B', cfg: CFG });
  await b.ready;
  const bEvents = [];
  b.onEvent((ev) => bEvents.push(ev));
  await delay(5);

  sim.emit({ e: 'setPos', x: 1, z: 2 }, 'p1');
  sim.emit({ e: 'explosion', x: 0, y: 0, z: 0 });
  await delay(5);

  const eventNames = (list) => list.map((ev) => ev.e);
  assert.ok(eventNames(aEvents).includes('setPos'));
  assert.equal(eventNames(bEvents).includes('setPos'), false);
  assert.ok(eventNames(aEvents).includes('explosion'));
  assert.ok(eventNames(bEvents).includes('explosion'));
  const setPos = aEvents.find((ev) => ev.e === 'setPos');
  assert.equal(setPos.t, 'ev');
  assert.equal(setPos.x, 1);
  assert.equal(setPos.z, 2);

  // The second player's join was announced to the first player.
  assert.ok(aEvents.some((ev) => ev.e === 'playerJoined' && ev.id === 'p2'));

  // Leaving broadcasts playerLeft and removes the player from the sim.
  h2.close();
  await delay(10);
  assert.ok(aEvents.some((ev) => ev.e === 'playerLeft' && ev.id === 'p2'));
  assert.deepEqual(sim.removed, ['p2']);
  host.stop();
});

test('valid client messages reach sim.handleMessage; ping does not', async () => {
  const sim = createFakeSim();
  const host = createHostSession({ sim, cfg: CFG });
  const [h1, c1] = createLocalPair('p1', 'c1');
  host.acceptConnection(h1);
  const a = createClientSession(c1, { name: 'A', cfg: CFG });
  await a.ready;

  a.sendInteract('cable-1');
  a.sendStart();
  await delay(10);

  assert.deepEqual(sim.handled.map((h) => h.msg.t), ['interact', 'start']);
  assert.deepEqual(sim.handled[0], { pid: 'p1', msg: { t: 'interact', target: 'cable-1' } });
  host.stop();
});

test('sendInput is throttled to INPUT_HZ and seq increments', async () => {
  const sim = createFakeSim();
  const host = createHostSession({ sim, cfg: CFG });
  const [h1, c1] = createLocalPair('p1', 'c1');
  host.acceptConnection(h1);
  const a = createClientSession(c1, { name: 'A', cfg: CFG });
  await a.ready;

  const inputs = () => sim.handled.filter((h) => h.msg.t === 'input');
  const state = { x: 1, z: 0, yaw: 0, pitch: 0, run: 0 };
  a.sendInput(state);
  a.sendInput(state);
  a.sendInput(state);
  await delay(10);
  assert.equal(inputs().length, 1);
  assert.equal(inputs()[0].msg.seq, 1);

  await delay(60);
  a.sendInput(state);
  await delay(10);
  assert.equal(inputs().length, 2);
  assert.equal(inputs()[1].msg.seq, 2);
  host.stop();
});

// ---- tickers and transport wiring ----

test('start() uses hostTransport, runs tickers, and broadcasts snapshots', async () => {
  const sim = createFakeSim();
  const transport = {
    cb: null,
    closed: false,
    onConnection(cb) {
      transport.cb = cb;
    },
    async start() {
      return 'ROOM42';
    },
    close() {
      transport.closed = true;
    },
  };
  const host = createHostSession({ sim, hostTransport: transport, cfg: CFG });
  assert.equal(await host.start(), 'ROOM42');

  const [h1, c1] = createLocalPair('p1', 'c1');
  transport.cb(h1);
  const a = createClientSession(c1, { name: 'A', cfg: CFG });
  await a.ready;

  await delay(200);
  assert.ok(sim.steps > 0, 'sim.step should run');
  assert.ok(sim.snaps > 0, 'snapshots should be built');
  assert.ok(a.getLatestSnapshot(), 'client should receive snapshots');

  host.stop();
  assert.equal(transport.closed, true);
});

test('ping is answered by the host with pong, without touching the sim', async () => {
  const sim = createFakeSim();
  const host = createHostSession({ sim, cfg: CFG });
  const [h1, c1] = createLocalPair('p1', 'c1');
  host.acceptConnection(h1);
  const a = createClientSession(c1, { name: 'A', cfg: CFG });
  await a.ready;
  await delay(10);
  assert.equal(sim.handled.some((h) => h.msg.t === 'ping'), false);
  // Local pair shares one clock, so the estimated host time is close to local time.
  assert.ok(Math.abs(a.getHostNow() - performance.now()) < 50);
  host.stop();
});

// ---- clock offset from ping/pong ----

test('clock offset is the median of the last 5 ping samples', async () => {
  // First five pongs carry these offsets; later ones carry 1100.
  // The median of any window of 5 that ends at or after the 5th ping is 1100.
  const offsets = [9000, 1000, 1200, 800, 1100];
  let pings = 0;
  const conn = createFakeConn((msg, c) => {
    if (msg.t !== 'ping') return;
    const off = pings < offsets.length ? offsets[pings] : 1100;
    pings += 1;
    queueMicrotask(() => c.deliver({ t: 'pong', c: msg.c, h: performance.now() + off }));
  });
  const client = createClientSession(conn, { name: 'X', cfg: { ...CFG, PING_MS: 5 } });

  await waitFor(() => pings >= 6);
  await delay(10);
  const offset = client.getHostNow() - performance.now();
  assert.ok(Math.abs(offset - 1100) < 25, `offset was ${offset}`);

  conn.close();
});

// ---- interpolation ----

test('interpolateSnapshots lerps positions and keeps the ids of the newer snapshot', () => {
  const a = {
    players: [snapPlayer('p1', 0, 0, { hp: 100 }), snapPlayer('p3', 5)],
    ents: [{ id: 'e1', k: 'clock', x: 0, y: 0, z: 0, ry: 0, s: 1 }],
    projs: [{ id: 'j1', k: 'pen', x: 0, y: 1, z: 0 }],
  };
  const b = {
    players: [snapPlayer('p1', 10, -4, { hp: 40 }), snapPlayer('p2', 7)],
    ents: [{ id: 'e1', k: 'clock', x: 10, y: 2, z: -4, ry: 0, s: 1 }],
    projs: [{ id: 'j1', k: 'pen', x: 4, y: 3, z: 0 }],
  };
  const out = interpolateSnapshots(a, b, 0.25);

  const ids = out.players.map((p) => p.id);
  assert.deepEqual(ids, ['p1', 'p2']); // p3 is missing from b and dropped
  const p1 = out.players[0];
  assert.ok(Math.abs(p1.x - 2.5) < 1e-9);
  assert.ok(Math.abs(p1.z - -1) < 1e-9);
  assert.equal(p1.hp, 40); // hp comes from the newer snapshot
  assert.equal(out.players[1].x, 7); // new id taken as is

  const e1 = out.ents[0];
  assert.ok(Math.abs(e1.x - 2.5) < 1e-9);
  assert.ok(Math.abs(e1.y - 0.5) < 1e-9);
  const j1 = out.projs[0];
  assert.ok(Math.abs(j1.x - 1) < 1e-9);
  assert.ok(Math.abs(j1.y - 1.5) < 1e-9);
});

test('interpolateSnapshots takes the short way around for angles', () => {
  const a = { players: [snapPlayer('p1', 0, 0, { yaw: 3.1 })], ents: [{ id: 'e', k: 'c', x: 0, y: 0, z: 0, ry: 3.1, s: 1 }], projs: [] };
  const b = { players: [snapPlayer('p1', 0, 0, { yaw: -3.1 })], ents: [{ id: 'e', k: 'c', x: 0, y: 0, z: 0, ry: -3.1, s: 1 }], projs: [] };
  const out = interpolateSnapshots(a, b, 0.5);
  // Shortest path from 3.1 to -3.1 crosses pi, so the midpoint is about pi, not 0.
  assert.ok(Math.abs(Math.abs(out.players[0].yaw) - Math.PI) < 1e-3, `yaw ${out.players[0].yaw}`);
  assert.ok(Math.abs(Math.abs(out.ents[0].ry) - Math.PI) < 1e-3, `ry ${out.ents[0].ry}`);
});

test('interpolateSnapshots with t>1 extrapolates linearly', () => {
  const a = { players: [snapPlayer('p1', 0)], ents: [], projs: [] };
  const b = { players: [snapPlayer('p1', 10)], ents: [], projs: [] };
  assert.ok(Math.abs(interpolateSnapshots(a, b, 1.5).players[0].x - 15) < 1e-9);
});

// ---- client view (buffer, render time, extrapolation cap) ----

test('getView interpolates at hostNow minus INTERP_DELAY_MS', () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  const now = performance.now();
  const snap = (time, x) => ({ t: 'snap', tick: 1, time, elapsed: 0, players: [snapPlayer('p1', x)], ents: [], projs: [] });
  conn.deliver(snap(now - 220, 0));
  conn.deliver(snap(now - 20, 10));

  // Render time is about now - 120, the midpoint of the pair, so x is about 5.
  const view = client.getView();
  assert.equal(view.players.length, 1);
  assert.ok(Math.abs(view.players[0].x - 5) < 0.5, `x ${view.players[0].x}`);
  conn.close();
});

test('getView extrapolates past the newest snapshot by at most 100ms', () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  const T = performance.now() - 300; // render time is 180ms past T
  const snap = (time, x) => ({ t: 'snap', tick: 1, time, elapsed: 0, players: [snapPlayer('p1', x)], ents: [], projs: [] });
  conn.deliver(snap(T - 100, 0));
  conn.deliver(snap(T, 10));

  // Velocity is 10 per 100ms. The lead is capped at 100ms, so x is 20.
  const x = client.getView().players[0].x;
  assert.ok(Math.abs(x - 20) < 1e-6, `x ${x}`);
  conn.close();
});

test('getView holds the newest snapshot when there is no earlier one to extrapolate from', () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  const T = performance.now() - 300;
  conn.deliver({ t: 'snap', tick: 1, time: T, elapsed: 0, players: [snapPlayer('p1', 7, 0, { hp: 55, alive: false })], ents: [], projs: [] });
  const view = client.getView();
  assert.equal(view.players[0].x, 7);
  assert.equal(view.players[0].hp, 55);
  assert.equal(view.players[0].alive, false);
  assert.equal(client.getLatestSnapshot().tick, 1);
  conn.close();
});

test('getView drops players missing from the newest snapshot', () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  const T = performance.now() - 300;
  conn.deliver({ t: 'snap', tick: 1, time: T - 100, elapsed: 0, players: [snapPlayer('p1', 0), snapPlayer('p2', 0)], ents: [], projs: [] });
  conn.deliver({ t: 'snap', tick: 2, time: T, elapsed: 0, players: [snapPlayer('p1', 10, 0, { hp: 30 })], ents: [], projs: [] });
  const view = client.getView();
  assert.deepEqual(view.players.map((p) => p.id), ['p1']);
  assert.equal(view.players[0].hp, 30);
  conn.close();
});

test('client tracks roundState from ev messages and emits them to onEvent', () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  const seen = [];
  client.onEvent((ev) => seen.push(ev.e));
  conn.deliver({ t: 'ev', e: 'roundStart', seed: 99, startedAt: 0, spawns: {} });
  assert.equal(client.roundState, 'playing');
  assert.equal(client.seed, 99);
  conn.deliver({ t: 'ev', e: 'gameOver', survivalMs: 1000 });
  assert.equal(client.roundState, 'over');
  conn.deliver({ t: 'ev', e: 'lobby', players: [] });
  assert.equal(client.roundState, 'lobby');
  assert.deepEqual(seen, ['roundStart', 'gameOver', 'lobby']);
  conn.close();
});

// ---- W6: chat, win state, collected pieces ----

test('sendChat sends a sanitized chat message and drops empty text', () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  const chats = () => conn.sent.filter((m) => m.t === 'chat');

  assert.equal(client.sendChat('  hola \u0000  mundo   '), true);
  assert.equal(chats().length, 1);
  assert.equal(chats()[0].text, 'hola mundo');

  assert.equal(client.sendChat(' ​  \t '), false);
  assert.equal(client.sendChat(''), false);
  assert.equal(chats().length, 1, 'empty text sends nothing');
  conn.close();
});

test('sendChat cuts long text to CHAT.MAX_LEN code points', () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  client.sendChat('a'.repeat(200));
  const sent = conn.sent.filter((m) => m.t === 'chat');
  assert.equal(sent.length, 1);
  assert.equal(Array.from(sent[0].text).length, CFG.CHAT.MAX_LEN);
  conn.close();
});

test('a win event sets roundState to won and is still emitted', () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  const seen = [];
  client.onEvent((ev) => seen.push(ev.e));
  conn.deliver({ t: 'ev', e: 'roundStart', seed: 5, startedAt: 0, spawns: {} });
  conn.deliver({ t: 'ev', e: 'win', timeMs: 61000, collected: [{ idx: 0, pid: 'p1', name: 'Ana' }] });
  assert.equal(client.roundState, 'won');
  assert.deepEqual(seen, ['roundStart', 'win']);
  conn.close();
});

test('got passes through from welcome and snapshots to the session, the snapshot and the view', async () => {
  const conn = createFakeConn((msg, c) => {
    if (msg.t === 'hello') {
      queueMicrotask(() => c.deliver({
        t: 'welcome', you: 'p1', hostPlayerId: 'h', seed: 7, state: 'playing', startedAt: 0,
        hostNow: performance.now(), spawn: { x: 0, z: 0 }, players: [], decals: [], poops: [], got: [0, 3],
      }));
    }
  });
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  const welcome = await client.ready;
  assert.deepEqual(welcome.got, [0, 3]);
  assert.deepEqual(client.got, [0, 3]);

  const now = performance.now();
  conn.deliver({ t: 'snap', tick: 1, time: now - 50, elapsed: 0, players: [snapPlayer('p1', 0)], ents: [], projs: [], got: [0, 3] });
  conn.deliver({ t: 'snap', tick: 2, time: now - 10, elapsed: 0, players: [snapPlayer('p1', 1)], ents: [], projs: [], got: [0, 3, 9] });
  assert.deepEqual(client.getLatestSnapshot().got, [0, 3, 9]);
  assert.deepEqual(client.got, [0, 3, 9]);
  assert.deepEqual(client.getView().got, [0, 3, 9]);
  conn.close();
});

test('getView reports an empty got list before any snapshot or welcome', () => {
  const conn = createFakeConn();
  const client = createClientSession(conn, { name: 'X', cfg: CFG });
  assert.deepEqual(client.getView(), { players: [], ents: [], projs: [], got: [] });
  conn.close();
});
