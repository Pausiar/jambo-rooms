// Host-side session (plan §3.4). Binds transport connections to HostSim, runs
// the sim and snapshot tickers, and answers ping directly. Pure JS: runs in Node.

import { CFG } from '../config.js';
import { createTicker } from '../util/ticker.js';
import {
  MSG,
  EV,
  buildEv,
  buildPong,
  buildReject,
  buildSnap,
  buildWelcome,
  validateClientMsg,
} from './protocol.js';

function safeSend(conn, msg) {
  try {
    conn.send(msg);
  } catch {
    // A broken connection must not stop the broadcast to everyone else.
  }
}

export function createHostSession({ sim, hostTransport = null, cfg = CFG } = {}) {
  // pid -> { conn, name }. Only joined (welcomed) players are here.
  const peers = new Map();
  const unsubs = [];
  let tickers = [];
  let started = false;
  let stopped = false;
  let roomId = null;

  const sendTo = (pid, msg) => {
    const p = peers.get(pid);
    if (p) safeSend(p.conn, msg);
  };

  const broadcast = (msg) => {
    for (const p of peers.values()) safeSend(p.conn, msg);
  };

  function acceptConnection(conn) {
    if (stopped) {
      conn.close();
      return;
    }
    const pid = conn.id;
    let joined = false;

    function join(msg) {
      if (peers.size >= cfg.MAX_PLAYERS) {
        safeSend(conn, buildReject('full'));
        conn.close();
        return;
      }
      joined = true;
      peers.set(pid, { conn, name: msg.name });
      const ps = sim.addPlayer(pid, msg.name);
      safeSend(conn, buildWelcome(sim.buildWelcome(pid)));
      broadcast(buildEv(EV.PLAYER_JOINED, { id: pid, name: msg.name, color: ps?.color }));
    }

    conn.onMessage((msg) => {
      if (!validateClientMsg(msg)) return;
      if (msg.t === MSG.PING) {
        safeSend(conn, buildPong(msg.c, performance.now()));
        return;
      }
      if (!joined) {
        if (msg.t === MSG.HELLO) join(msg);
        return;
      }
      if (msg.t === MSG.HELLO) return;
      sim.handleMessage(pid, msg);
    });

    conn.onClose(() => {
      if (!joined) return;
      joined = false;
      const name = peers.get(pid)?.name;
      peers.delete(pid);
      sim.removePlayer(pid);
      if (!stopped) broadcast(buildEv(EV.PLAYER_LEFT, { id: pid, name }));
    });
  }

  // Sim events come as {e, ...fields}. toPid (when set) makes them targeted.
  const unsubEvents = sim.onEvent((ev, toPid) => {
    if (!ev) return;
    const { e, ...fields } = ev;
    const msg = buildEv(e, fields);
    if (toPid) sendTo(toPid, msg);
    else broadcast(msg);
  });
  if (typeof unsubEvents === 'function') unsubs.push(unsubEvents);

  return {
    async start() {
      if (started) return roomId;
      started = true;
      if (hostTransport) {
        hostTransport.onConnection(acceptConnection);
        roomId = await hostTransport.start();
      }
      tickers.push(createTicker(cfg.SIM_HZ, (dt) => sim.step(dt)));
      tickers.push(
        createTicker(cfg.SNAP_HZ, () => {
          if (peers.size > 0) broadcast(buildSnap(sim.buildSnapshot()));
        }),
      );
      return roomId;
    },

    acceptConnection,

    stop() {
      if (stopped) return;
      stopped = true;
      for (const t of tickers) t.stop();
      tickers = [];
      for (const u of unsubs) u();
      unsubs.length = 0;
      for (const p of [...peers.values()]) p.conn.close();
      peers.clear();
      if (hostTransport && typeof hostTransport.close === 'function') hostTransport.close();
    },
  };
}
