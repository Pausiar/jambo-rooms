// STUB (P0): replaced by T12. Signature follows plan §3.6.
export function createInput(canvas, { testMode = false } = {}) {
  return {
    isDown: () => false,
    consumePressed: () => false,
    consumeMouseDelta: () => ({ dx: 0, dy: 0 }),
    consumeClick: () => false,
    requestLock() {},
    isLocked: () => false,
    onLockChange() {},
    setEnabled() {},
  };
}
