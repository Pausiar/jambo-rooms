// STUB (P0): replaced by T4. Signatures follow plan §3.4.
export function interpolateSnapshots(a, b, t) {
  return b;
}

export function createClientSession(conn, { name, cfg } = {}) {
  return {
    ready: Promise.resolve(null),
    localId: null,
    hostPlayerId: null,
    seed: 0,
    roundState: 'lobby',
    sendInput() {},
    sendInteract() {},
    sendThrow() {},
    sendStart() {},
    sendRestart() {},
    onEvent: () => () => {},
    onClose: () => () => {},
    getHostNow: () => performance.now(),
    getLatestSnapshot: () => null,
    getView: () => ({ players: [], ents: [], projs: [] }),
  };
}
