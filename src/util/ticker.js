// Fixed-rate ticker. Uses a Blob Worker so it keeps running in background
// tabs (timers in workers are not throttled like main-thread timers).
// Falls back to setInterval when Worker is unavailable (e.g. Node tests).

export function createTicker(hz, cb) {
  const interval = 1000 / hz;
  let last = performance.now();

  const tick = () => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    cb(dt);
  };

  const useTimeout = () => {
    const id = setInterval(tick, interval);
    return { stop: () => clearInterval(id) };
  };

  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return useTimeout();
  }

  let url;
  let worker;
  try {
    url = URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0), ${interval});`], { type: 'application/javascript' }));
    worker = new Worker(url);
  } catch {
    if (url) URL.revokeObjectURL(url);
    return useTimeout();
  }

  worker.onmessage = tick;
  return {
    stop() {
      worker.terminate();
      URL.revokeObjectURL(url);
    },
  };
}
