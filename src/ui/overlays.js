// Overlays de pantalla completa: tinta, pausa/click para jugar, muerte, fin de ronda, desconexion.
// Todo el DOM vive bajo #ui-root con prefijo jr-.
let root = null;
let inkCanvas = null;
let inkAnim = null;
let pauseEl = null;
let pauseRefs = {};
let deathEl = null;
let deathTimer = 0;
let gameoverEl = null;
let gameoverRefs = {};
let gameoverHandler = null;
let discEl = null;

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) node.append(c);
  return node;
}

function getRoot() {
  if (!root) {
    root = document.getElementById('ui-root');
    if (!root) {
      root = el('div', { id: 'ui-root' });
      document.body.append(root);
    }
  }
  return root;
}

function fmtClock(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function copyText(text, msgEl) {
  let ok = false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    const tmp = el('textarea', { class: 'jr-hidden-copy' });
    tmp.value = text;
    getRoot().append(tmp);
    tmp.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    tmp.remove();
  }
  msgEl.textContent = ok ? '¡Copiado!' : 'No se pudo copiar';
}

// ---- Tinta: manchas azules que se desvanecen linealmente ----

function makeInkCanvas() {
  const c = el('canvas', { id: 'jr-ink', class: 'jr-ink' });
  getRoot().append(c);
  return c;
}

function paintInk(canvas) {
  const w = (canvas.width = window.innerWidth);
  const h = (canvas.height = window.innerHeight);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const blobs = 14 + Math.floor(Math.random() * 6);
  for (let i = 0; i < blobs; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const r = (0.08 + Math.random() * 0.22) * Math.min(w, h);
    const g = ctx.createRadialGradient(x, y, r * 0.2, x, y, r);
    g.addColorStop(0, 'rgba(26,60,255,0.95)');
    g.addColorStop(0.7, 'rgba(26,60,255,0.85)');
    g.addColorStop(1, 'rgba(26,60,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    // Forma irregular: circulo con perturbacion radial.
    const n = 18;
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      const rr = r * (0.75 + Math.random() * 0.4);
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }
}

export function showInk(ms) {
  if (!inkCanvas) inkCanvas = makeInkCanvas();
  paintInk(inkCanvas);
  inkCanvas.style.display = 'block';
  if (inkAnim) inkAnim.cancel();
  const duration = Math.max(1, ms || 0);
  inkAnim = inkCanvas.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration,
    easing: 'linear',
    fill: 'forwards',
  });
  inkAnim.onfinish = () => {
    inkCanvas.style.display = 'none';
    inkAnim = null;
  };
}

// ---- Pausa / click para jugar ----

function buildPause() {
  pauseRefs.link = el('input', { id: 'jr-pause-link', type: 'text', readonly: '', class: 'jr-input' });
  pauseRefs.copy = el('button', { id: 'jr-pause-copy', type: 'button', class: 'jr-btn', text: 'Copiar enlace' });
  pauseRefs.msg = el('span', { class: 'jr-copy-msg' });
  pauseRefs.linkRow = el('div', { class: 'jr-row' }, [pauseRefs.link, pauseRefs.copy]);
  pauseRefs.copy.addEventListener('click', () => copyText(pauseRefs.link.value, pauseRefs.msg));
  pauseRefs.link.addEventListener('focus', () => pauseRefs.link.select());
  pauseEl = el('div', { id: 'jr-pause', class: 'jr-pause', hidden: '' }, [
    el('div', { class: 'jr-panel jr-pause-panel' }, [
      el('h1', { class: 'jr-title', text: 'JAMBO ROOMS' }),
      el('p', { class: 'jr-big', text: 'Haz click para jugar' }),
      el('p', { class: 'jr-small', text: 'WASD mover · Shift correr · E interactuar · Esc pausa' }),
      pauseRefs.linkRow,
      pauseRefs.msg,
    ]),
  ]);
  getRoot().append(pauseEl);
}

export function showClickToPlay(b, { inviteLink } = {}) {
  if (!pauseEl) buildPause();
  pauseRefs.link.value = inviteLink || '';
  pauseRefs.linkRow.hidden = !inviteLink;
  pauseRefs.msg.textContent = '';
  pauseEl.hidden = !b;
}

// ---- Muerte: texto y modo espectador, se oculta a los 4 s ----

const DEATH_TEXT = {
  clock: 'El reloj te ha atrapado',
  chaser: 'El Godzilla te ha alcanzado',
  ink: 'Ahogado en tinta',
};

export function showDeath(cause) {
  if (!deathEl) {
    deathEl = el('div', { id: 'jr-death', class: 'jr-death', hidden: '' }, [
      el('div', { class: 'jr-death-cause' }),
      el('div', { class: 'jr-death-hint', text: 'Espectando… (Click: siguiente, F: cámara libre)' }),
    ]);
    getRoot().append(deathEl);
  }
  deathEl.querySelector('.jr-death-cause').textContent = DEATH_TEXT[cause] || 'Has muerto';
  deathEl.hidden = false;
  clearTimeout(deathTimer);
  deathTimer = setTimeout(() => {
    deathEl.hidden = true;
  }, 4000);
}

// ---- Fin de ronda ----

function buildGameover() {
  gameoverRefs.time = el('p', { class: 'jr-big' });
  gameoverRefs.restart = el('button', { id: 'jr-restart', type: 'button', class: 'jr-btn', text: 'Reiniciar ronda' });
  gameoverRefs.wait = el('p', { class: 'jr-small', text: 'Esperando al anfitrión…' });
  gameoverRefs.restart.addEventListener('click', () => gameoverHandler && gameoverHandler());
  gameoverEl = el('div', { id: 'jr-gameover', class: 'jr-screen', hidden: '' }, [
    el('div', { class: 'jr-panel' }, [
      el('h1', { class: 'jr-title', text: 'FIN DE LA RONDA' }),
      gameoverRefs.time,
      gameoverRefs.restart,
      gameoverRefs.wait,
    ]),
  ]);
  getRoot().append(gameoverEl);
}

export function showGameOver({ survivalMs, isHost, onRestart } = {}) {
  if (!gameoverEl) buildGameover();
  gameoverHandler = onRestart || null;
  gameoverRefs.time.textContent = `Sobrevivisteis ${fmtClock(survivalMs)}`;
  gameoverRefs.restart.hidden = !isHost;
  gameoverRefs.wait.hidden = !!isHost;
  gameoverEl.hidden = false;
}

export function hideGameOver() {
  if (gameoverEl) gameoverEl.hidden = true;
}

// ---- Desconexion ----

export function showDisconnected(msg, onBack) {
  if (discEl) discEl.remove();
  const back = el('button', { id: 'jr-back', type: 'button', class: 'jr-btn', text: 'Volver al menú' });
  back.addEventListener('click', () => {
    discEl.hidden = true;
    onBack && onBack();
  });
  discEl = el('div', { id: 'jr-disconnected', class: 'jr-screen' }, [
    el('div', { class: 'jr-panel' }, [
      el('h1', { class: 'jr-title', text: 'DESCONECTADO' }),
      el('p', { class: 'jr-big', text: String(msg ?? 'Se ha perdido la conexión.') }),
      back,
    ]),
  ]);
  getRoot().append(discEl);
}
