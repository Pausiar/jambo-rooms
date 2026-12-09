// Transports (plan §3.3). Node-safe: no three, no DOM, no peerjs imports here.
//   - createLocalPair: in-process pair, used for solo play and tests.
//   - createBCHost / bcConnect: BroadcastChannel 'jambo-'+roomId, same-browser multi-tab play.
// Connection: { id, send(obj), onMessage(cb), onClose(cb), close() }
// HostTransport: { start(): Promise<roomId>, onConnection(cb(conn)), close() }

const BC_PREFIX = 'jambo-';
const BC_HELLO_RETRY_MS = 200;
const BC_CONNECT_TIMEOUT_MS = 3000;
const CONNECT_ERROR = 'No se pudo conectar';

function randomId() {
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Shared endpoint plumbing for every transport.
 * - Messages that arrive before the first onMessage listener is attached are buffered.
 * - close() on either side fires onClose on both sides, once.
 * - Sends after close are dropped.
 *
 * opts.transmit(obj)  push one (already copied) message to the peer
 * opts.notifyClose()  tell the peer that this side closed
 * opts.cleanup()      release resources; runs on local close and on remote close
 *
 * Returns { conn, deliver(obj), remoteClosed() } for the owning transport to call.
 */
export function createEndpoint(id, { transmit, notifyClose = () => {}, cleanup = () => {} }) {
  const msgCbs = [];
  const closeCbs = [];
  const backlog = [];
  let closed = false;
  let closeFired = false;

  function fireClose() {
    if (closeFired) return;
    closeFired = true;
    for (const cb of closeCbs) cb();
  }

  function flush() {
    while (backlog.length && msgCbs.length) {
      const obj = backlog.shift();
      for (const cb of msgCbs) cb(obj);
    }
  }

  const conn = {
    id,
    send(obj) {
      if (closed) return;
      transmit(obj);
    },
    onMessage(cb) {
      msgCbs.push(cb);
      flush();
    },
    onClose(cb) {
      if (closeFired) queueMicrotask(cb);
      else closeCbs.push(cb);
    },
    close() {
      if (closed) return;
      closed = true;
      notifyClose();
      cleanup();
      fireClose();
    },
  };

  return {
    conn,
    deliver(obj) {
      if (closed) return;
      if (!msgCbs.length) {
        backlog.push(obj);
        return;
      }
      for (const cb of msgCbs) cb(obj);
    },
    remoteClosed() {
      if (closed) return;
      closed = true;
      cleanup();
      fireClose();
    },
  };
}

export function createLocalPair(idA = 'host-local', idB = 'local') {
  let a;
  let b;
  a = createEndpoint(idA, {
    transmit(obj) {
      const copy = structuredClone(obj);
      queueMicrotask(() => b.deliver(copy));
    },
    notifyClose() {
      queueMicrotask(() => b.remoteClosed());
    },
  });
  b = createEndpoint(idB, {
    transmit(obj) {
      const copy = structuredClone(obj);
      queueMicrotask(() => a.deliver(copy));
    },
    notifyClose() {
      queueMicrotask(() => a.remoteClosed());
    },
  });
  return [a.conn, b.conn];
}

// Wire frames: { from, to, ctl, data?, id? }
//   ctl 'hello'   client -> host, from = client's pending handshake id
//   ctl 'welcome' host -> client, to = pending id, id = assigned client id
//   ctl 'msg'     either direction, data = payload
//   ctl 'bye'     either direction, the sender closed the connection

export function createBCHost(roomId) {
  const rid = roomId ?? randomId();
  let channel = null;
  let counter = 0;
  const pendingToClient = new Map(); // handshake id -> assigned client id
  const endpoints = new Map(); // client id -> endpoint
  const connCbs = [];

  function post(frame) {
    channel?.postMessage(frame);
  }

  function onFrame(ev) {
    const f = ev.data;
    if (!f || f.to !== 'host') return;

    if (f.ctl === 'hello') {
      let cid = pendingToClient.get(f.from);
      if (cid === undefined) {
        cid = `c${++counter}`;
        pendingToClient.set(f.from, cid);
        const clientId = cid;
        const ep = createEndpoint(clientId, {
          transmit(obj) {
            post({ from: 'host', to: clientId, ctl: 'msg', data: obj });
          },
          notifyClose() {
            post({ from: 'host', to: clientId, ctl: 'bye' });
          },
          cleanup() {
            endpoints.delete(clientId);
          },
        });
        endpoints.set(clientId, ep);
        // welcome goes out before the callback so that anything the host sends from
        // the callback arrives after it (BroadcastChannel keeps per-sender order).
        post({ from: 'host', to: f.from, ctl: 'welcome', id: clientId });
        for (const cb of connCbs) cb(ep.conn);
      } else {
        // duplicate hello (client retry): repeat the welcome
        post({ from: 'host', to: f.from, ctl: 'welcome', id: cid });
      }
      return;
    }

    const ep = endpoints.get(f.from);
    if (!ep) return;
    if (f.ctl === 'msg') ep.deliver(f.data);
    else if (f.ctl === 'bye') ep.remoteClosed();
  }

  return {
    async start() {
      if (!channel) {
        channel = new BroadcastChannel(BC_PREFIX + rid);
        channel.onmessage = onFrame;
      }
      return rid;
    },
    onConnection(cb) {
      connCbs.push(cb);
    },
    close() {
      for (const ep of [...endpoints.values()]) ep.conn.close();
      if (channel) {
        channel.close();
        channel = null;
      }
    },
  };
}

export function bcConnect(roomId) {
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel(BC_PREFIX + roomId);
    const pending = randomId();
    let myId = null;
    let ep = null;
    let retry = null;
    let timer = null;
    let settled = false;

    const stopTimers = () => {
      clearInterval(retry);
      clearTimeout(timer);
    };

    const sendHello = () => channel.postMessage({ from: pending, to: 'host', ctl: 'hello' });

    channel.onmessage = (ev) => {
      const f = ev.data;
      if (!f) return;

      if (myId === null) {
        if (f.ctl === 'welcome' && f.to === pending) {
          myId = f.id;
          stopTimers();
          settled = true;
          ep = createEndpoint(myId, {
            transmit(obj) {
              channel.postMessage({ from: myId, to: 'host', ctl: 'msg', data: obj });
            },
            notifyClose() {
              channel.postMessage({ from: myId, to: 'host', ctl: 'bye' });
            },
            cleanup() {
              channel.close();
            },
          });
          channel.onmessage = onConnected;
          resolve(ep.conn);
        }
        return;
      }
      onConnected(ev);
    };

    function onConnected(ev) {
      const f = ev.data;
      if (!f || f.to !== myId || f.from !== 'host') return;
      if (f.ctl === 'msg') ep.deliver(f.data);
      else if (f.ctl === 'bye') ep.remoteClosed();
    }

    sendHello();
    retry = setInterval(sendHello, BC_HELLO_RETRY_MS);
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      stopTimers();
      channel.close();
      reject(new Error(CONNECT_ERROR));
    }, BC_CONNECT_TIMEOUT_MS);
  });
}
