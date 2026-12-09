// Keyboard / mouse / pointer-lock input. Browser-only at runtime, but it only
// touches `window`/`document` when they exist, so it can be driven in Node
// with a plain EventTarget standing in for the canvas.

export function createInput(canvas, { testMode = false } = {}) {
  const hasWindow = typeof window !== 'undefined';
  const hasDocument = typeof document !== 'undefined';
  const keyTarget = hasWindow ? window : canvas;

  const down = new Set();
  const pressed = new Set();
  const lockListeners = new Set();
  let mouseDx = 0;
  let mouseDy = 0;
  let clicks = 0;
  let enabled = true;

  const isLocked = () =>
    hasDocument && typeof document.pointerLockElement !== 'undefined'
      ? document.pointerLockElement === canvas
      : false;

  // Mouse input counts when the pointer is locked, or always in testMode.
  const mouseActive = () => enabled && (testMode || isLocked());

  const onKeyDown = (e) => {
    if (!enabled) return;
    const code = e.code;
    if (!code) return;
    if (!down.has(code)) pressed.add(code);
    down.add(code);
    if (code === 'Space' && typeof e.preventDefault === 'function') e.preventDefault();
  };

  const onKeyUp = (e) => {
    if (e.code) down.delete(e.code);
  };

  const onBlur = () => {
    down.clear();
    pressed.clear();
  };

  const onMouseMove = (e) => {
    if (!mouseActive()) return;
    mouseDx += e.movementX || 0;
    mouseDy += e.movementY || 0;
  };

  const onMouseDown = (e) => {
    if (!mouseActive()) return;
    if (e.button === undefined || e.button === 0) clicks++;
  };

  const onPointerLockChange = () => {
    if (!isLocked()) {
      down.clear();
      pressed.clear();
    }
    for (const cb of lockListeners) cb(isLocked());
  };

  keyTarget.addEventListener('keydown', onKeyDown);
  keyTarget.addEventListener('keyup', onKeyUp);
  keyTarget.addEventListener('blur', onBlur);
  canvas.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('mousedown', onMouseDown);
  if (hasDocument) document.addEventListener('pointerlockchange', onPointerLockChange);

  const api = {
    isDown(code) {
      return enabled && down.has(code);
    },

    // True once per physical key press (auto-repeat ignored).
    consumePressed(code) {
      if (!pressed.has(code)) return false;
      pressed.delete(code);
      return true;
    },

    consumeMouseDelta() {
      const out = { dx: mouseDx, dy: mouseDy };
      mouseDx = 0;
      mouseDy = 0;
      return out;
    },

    consumeClick() {
      if (clicks === 0) return false;
      clicks = 0;
      return true;
    },

    requestLock() {
      if (testMode || !canvas || typeof canvas.requestPointerLock !== 'function') return;
      canvas.requestPointerLock();
    },

    isLocked,

    onLockChange(cb) {
      lockListeners.add(cb);
      return () => lockListeners.delete(cb);
    },

    setEnabled(b) {
      enabled = !!b;
      if (!enabled) {
        down.clear();
        pressed.clear();
        mouseDx = 0;
        mouseDy = 0;
        clicks = 0;
      }
    },

    dispose() {
      keyTarget.removeEventListener('keydown', onKeyDown);
      keyTarget.removeEventListener('keyup', onKeyUp);
      keyTarget.removeEventListener('blur', onBlur);
      canvas.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('mousedown', onMouseDown);
      if (hasDocument) document.removeEventListener('pointerlockchange', onPointerLockChange);
      lockListeners.clear();
    },
  };

  if (hasWindow) window.__jamboInput = api;
  return api;
}
