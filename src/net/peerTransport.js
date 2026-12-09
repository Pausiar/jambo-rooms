// STUB (P0): replaced by T3. Signatures follow plan §3.3.
export function createPeerHost(cfg) {
  return {
    start: async () => null,
    onConnection() {},
    close() {},
  };
}

// Stub rejects so the UI shows an error instead of hanging until T3 lands.
export function peerConnect(roomId, cfg) {
  return Promise.reject(new Error('No se pudo conectar'));
}
