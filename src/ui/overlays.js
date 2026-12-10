// Overlays de pantalla completa: tinta, nutella, pausa/click para jugar, muerte, fin de ronda,
// victoria, desconexion. Todo el DOM vive bajo #ui-root con prefijo jr-.
import { CFG } from '../config.js';

let root = null;
let inkCanvas = null;
let inkAnim = null;
let nutellaCanvas = null;
let nutellaAnim = null;
let pauseEl = null;
let pauseRefs = {};
let deathEl = null;
let deathTimer = 0;
let gameoverEl = null;
let gameoverRefs = {};
let gameoverHandler = null;
let winEl = null;
let winRefs = {};
let winHandler = null;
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
    const r = (0.04 + Math.random() * 0.12) * Math.min(w, h);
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

// ---- Nutella: manchas marrones que tapan la vista y se desvanecen linealmente ----

function makeNutellaCanvas() {
  const c = el('canvas', { id: 'jr-nutella', class: 'jr-nutella' });
  getRoot().append(c);
  return c;
}

function paintNutella(canvas) {
  const w = (canvas.width = window.innerWidth);
  const h = (canvas.height = window.innerHeight);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  const s = Math.min(w, h);
  // Manchas grandes y solapadas: cubren ~70-85% de la pantalla.
  const blobs = 21 + Math.floor(Math.random() * 3);
  for (let i = 0; i < blobs; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const r = (0.15 + Math.random() * 0.13) * s;
    const g = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
    g.addColorStop(0, '#6b3a1a');
    g.addColorStop(0.75, '#4a2a12');
    g.addColorStop(1, '#3a200e');
    ctx.fillStyle = g;
    ctx.beginPath();
    const n = 18;
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      const rr = r * (0.8 + Math.random() * 0.3);
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    // Brillo de la nutella: reflejo claro y alargado.
    const hx = x - r * 0.3;
    const hy = y - r * 0.35;
    const hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, r * 0.45);
    hg.addColorStop(0, 'rgba(255, 226, 190, 0.38)');
    hg.addColorStop(1, 'rgba(255, 226, 190, 0)');
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.ellipse(hx, hy, r * 0.42, r * 0.2, -0.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function showNutella(ms) {
  if (!nutellaCanvas) nutellaCanvas = makeNutellaCanvas();
  paintNutella(nutellaCanvas);
  nutellaCanvas.style.display = 'block';
  if (nutellaAnim) nutellaAnim.cancel();
  const duration = Math.max(1, ms || CFG.FOOT.OVERLAY_MS);
  nutellaAnim = nutellaCanvas.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration,
    easing: 'linear',
    fill: 'forwards',
  });
  nutellaAnim.onfinish = () => {
    nutellaCanvas.style.display = 'none';
    nutellaAnim = null;
  };
}

// ---- Velo negro: oscuridad total salvo una rendija a la altura de los ojos ----

let veilEl = null;
let veilAnim = null;

export function showVeil(ms) {
  if (!veilEl) {
    veilEl = el('div', { id: 'jr-veil', class: 'jr-veil' });
    getRoot().append(veilEl);
  }
  veilEl.style.display = 'block';
  if (veilAnim) veilAnim.cancel();
  const duration = Math.max(1, ms || CFG.PREACHER.OVERLAY_MS);
  const fade = Math.min(0.1, 2000 / duration);
  veilAnim = veilEl.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 1 - fade }, { opacity: 0, offset: 1 }], {
    duration,
    easing: 'linear',
    fill: 'forwards',
  });
  veilAnim.onfinish = () => {
    veilEl.style.display = 'none';
    veilAnim = null;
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
      el('p', { class: 'jr-small', text: 'WASD mover · Shift correr · E interactuar · Esc pausa · Enter chat' }),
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

// ---- Marcador final (tabla + premios) ----

function fmtDied(ms) {
  return ms == null ? '—' : fmtClock(ms);
}

// scores: [{pid,name,color,pieces,revives,deaths,diedAtMs,hides}]. Fills `box` with the table and awards.
function renderScores(box, scores) {
  box.replaceChildren();
  if (!Array.isArray(scores) || scores.length === 0) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const head = el('tr', {}, ['Jugador', 'Piezas', 'Revivió', 'Muertes', 'Cayó a los', 'Escondites'].map((t) => el('th', { text: t })));
  const rows = scores.map((s) =>
    el('tr', {}, [
      el('td', {}, [el('span', { class: 'jr-score-dot', style: `background:${s.color ?? '#fff'}` }), el('span', { text: ` ${s.name ?? '???'}` })]),
      el('td', { text: String(s.pieces ?? 0) }),
      el('td', { text: String(s.revives ?? 0) }),
      el('td', { text: String(s.deaths ?? 0) }),
      el('td', { text: fmtDied(s.diedAtMs) }),
      el('td', { text: String(s.hides ?? 0) }),
    ]),
  );
  const best = (key, better) => {
    let b = null;
    for (const s of scores) if (s[key] != null && s[key] > 0 && (!b || better(s, b))) b = s;
    return b;
  };
  const awards = [];
  const topP = best('pieces', (a, b) => a.pieces > b.pieces);
  if (topP) awards.push(`🏆 Más piezas: ${topP.name} (${topP.pieces})`);
  const topR = best('revives', (a, b) => a.revives > b.revives);
  if (topR) awards.push(`💙 Mejor enfermero: ${topR.name} (${topR.revives})`);
  const first = scores.filter((s) => s.diedAtMs != null).sort((a, b) => a.diedAtMs - b.diedAtMs)[0];
  if (first) awards.push(`💀 Primero en caer: ${first.name} (${fmtClock(first.diedAtMs)})`);
  const topD = best('deaths', (a, b) => a.deaths > b.deaths);
  if (topD && topD.deaths > 1) awards.push(`☠️ Más muertes: ${topD.name} (${topD.deaths})`);
  const topH = best('hides', (a, b) => a.hides > b.hides);
  if (topH) awards.push(`🫣 Rey del escondite: ${topH.name} (${topH.hides})`);
  box.append(
    el('table', { class: 'jr-scores' }, [el('thead', {}, [head]), el('tbody', {}, rows)]),
    el('ul', { class: 'jr-awards' }, awards.map((t) => el('li', { text: t }))),
  );
}

// ---- Fin de ronda ----

function buildGameover() {
  gameoverRefs.time = el('p', { class: 'jr-big' });
  gameoverRefs.pieces = el('p', { class: 'jr-big', hidden: '' });
  gameoverRefs.scores = el('div', { class: 'jr-scorebox', hidden: '' });
  gameoverRefs.restart = el('button', { id: 'jr-restart', type: 'button', class: 'jr-btn', text: 'Reiniciar ronda' });
  gameoverRefs.wait = el('p', { class: 'jr-small', text: 'Esperando al anfitrión…' });
  gameoverRefs.restart.addEventListener('click', () => gameoverHandler && gameoverHandler());
  gameoverEl = el('div', { id: 'jr-gameover', class: 'jr-screen', hidden: '' }, [
    el('div', { class: 'jr-panel' }, [
      el('h1', { class: 'jr-title', text: 'FIN DE LA RONDA' }),
      gameoverRefs.time,
      gameoverRefs.pieces,
      gameoverRefs.scores,
      gameoverRefs.restart,
      gameoverRefs.wait,
    ]),
  ]);
  getRoot().append(gameoverEl);
}

export function showGameOver({ survivalMs, got, total, isHost, onRestart, scores } = {}) {
  if (!gameoverEl) buildGameover();
  renderScores(gameoverRefs.scores, scores);
  gameoverHandler = onRestart || null;
  gameoverRefs.time.textContent = `Sobrevivisteis ${fmtClock(survivalMs)}`;
  const hasGot = got != null;
  gameoverRefs.pieces.hidden = !hasGot;
  gameoverRefs.pieces.textContent = hasGot ? `Piezas: ${Math.max(0, Math.floor(got))}/${Math.max(0, Math.floor(total ?? CFG.PIECES.LIST.length))}` : '';
  gameoverRefs.restart.hidden = !isHost;
  gameoverRefs.wait.hidden = !!isHost;
  gameoverEl.hidden = false;
}

export function hideGameOver() {
  if (gameoverEl) gameoverEl.hidden = true;
}

// ---- Victoria: las 10 piezas reunidas ----

function buildWin() {
  winRefs.time = el('p', { class: 'jr-big' });
  winRefs.list = el('ul', { class: 'jr-list jr-win-list' });
  winRefs.scores = el('div', { class: 'jr-scorebox', hidden: '' });
  winRefs.restart = el('button', { id: 'jr-win-restart', type: 'button', class: 'jr-btn', text: 'Nueva partida' });
  winRefs.wait = el('p', { class: 'jr-small', text: 'Esperando al anfitrión…' });
  winRefs.restart.addEventListener('click', () => winHandler && winHandler());
  winEl = el('div', { id: 'jr-win', class: 'jr-screen jr-win', hidden: '' }, [
    el('div', { class: 'jr-panel' }, [
      el('h1', { class: 'jr-title', text: '¡VICTORIA!' }),
      winRefs.time,
      winRefs.list,
      winRefs.scores,
      winRefs.restart,
      winRefs.wait,
    ]),
  ]);
  getRoot().append(winEl);
}

export function showVictory({ timeMs, pieces = [], isHost, onRestart, scores } = {}) {
  if (!winEl) buildWin();
  renderScores(winRefs.scores, scores);
  winHandler = onRestart || null;
  const n = pieces.length;
  winRefs.time.textContent = `Habéis reunido las ${n} piezas en ${fmtClock(timeMs)}`;
  winRefs.list.replaceChildren(...pieces.map((p) => el('li', {}, [
    el('span', { class: 'jr-win-name', text: `${p.name ?? '???'} — por ${p.by ?? '???'}` }),
  ])));
  winRefs.restart.hidden = !isHost;
  winRefs.wait.hidden = !!isHost;
  winEl.hidden = false;
}

export function hideVictory() {
  winHandler = null;
  if (winEl) winEl.hidden = true;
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
