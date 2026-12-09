// STUB (P0): replaced by T3. Signatures follow plan §3.3.
function stubConnection(id) {
  return {
    id,
    send() {},
    onMessage() {},
    onClose() {},
    close() {},
  };
}

export function createLocalPair(idA = 'host-local', idB = 'local') {
  return [stubConnection(idA), stubConnection(idB)];
}

export function createBCHost(roomId) {
  return {
    start: async () => roomId ?? 'stub',
    onConnection() {},
    close() {},
  };
}

export function bcConnect(roomId) {
  return Promise.resolve(stubConnection('bc-stub'));
}
