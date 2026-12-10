// PeerJS transport (plan §3.3). Only this module imports peerjs; transport.js stays Node-safe.
import Peer from 'peerjs';
import { createEndpoint } from './transport.js';

const CONNECT_TIMEOUT_MS = 20000;
const CONNECT_ERROR = 'No se pudo conectar. Revisa tu conexión e inténtalo de nuevo';
const ROOM_GONE = 'La sala no existe o el anfitrión ya la cerró';

function peerOptions(cfg) {
  return { config: { iceServers: cfg.ICE_SERVERS } };
}

function safeDestroy(peer) {
  try {
    if (peer && !peer.destroyed) peer.destroy();
  } catch {
    // already gone
  }
}

// Wraps a PeerJS DataConnection that is already open into a Connection.
function wrapOpenDataConnection(dc, peer) {
  const ep = createEndpoint(dc.peer, {
    transmit(obj) {
      dc.send(obj);
    },
    notifyClose() {
      dc.close();
    },
    cleanup() {
      if (peer) safeDestroy(peer);
    },
  });
  dc.on('data', (obj) => ep.deliver(obj));
  dc.on('close', () => ep.remoteClosed());
  return ep;
}

export function createPeerHost(cfg) {
  let peer = null;
  const connCbs = [];
  const live = new Set();

  function attachIncoming(dc) {
    const attach = () => {
      const ep = createEndpoint(dc.peer, {
        transmit(obj) {
          dc.send(obj);
        },
        notifyClose() {
          dc.close();
        },
        cleanup() {
          live.delete(ep);
        },
      });
      live.add(ep);
      dc.on('data', (obj) => ep.deliver(obj));
      dc.on('close', () => ep.remoteClosed());
      for (const cb of connCbs) cb(ep.conn);
    };
    if (dc.open) attach();
    else dc.once('open', attach);
  }

  return {
    start() {
      return new Promise((resolve, reject) => {
        peer = new Peer(peerOptions(cfg));
        peer.once('open', (id) => resolve(id));
        peer.once('error', (err) => reject(err));
        peer.on('error', () => {});
        peer.on('connection', attachIncoming);
        peer.on('disconnected', () => {
          if (peer && !peer.destroyed) peer.reconnect();
        });
      });
    },
    onConnection(cb) {
      connCbs.push(cb);
    },
    close() {
      for (const ep of [...live]) ep.conn.close();
      safeDestroy(peer);
      peer = null;
    },
  };
}

function connectOnce(roomId, cfg) {
  return new Promise((resolve, reject) => {
    const peer = new Peer(peerOptions(cfg));
    let settled = false;
    let timer = null;

    const fail = (msg = CONNECT_ERROR) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      safeDestroy(peer);
      reject(Object.assign(new Error(msg), { retry: msg === CONNECT_ERROR }));
    };

    timer = setTimeout(() => fail(), CONNECT_TIMEOUT_MS);
    peer.on('error', (err) => {
      if (err && err.type === 'peer-unavailable') fail(ROOM_GONE);
      else fail();
    });

    peer.on('open', () => {
      const dc = peer.connect(roomId, { serialization: 'json', reliable: true });
      dc.on('error', () => fail());
      dc.on('close', () => {
        if (!settled) fail();
      });
      dc.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const ep = wrapOpenDataConnection(dc, peer);
        resolve(ep.conn);
      });
    });
  });
}

// Two attempts: the first often dies on a slow signalling server or ICE gathering.
export async function peerConnect(roomId, cfg) {
  try {
    return await connectOnce(roomId, cfg);
  } catch (err) {
    if (!err.retry) throw err;
    return connectOnce(roomId, cfg);
  }
}
