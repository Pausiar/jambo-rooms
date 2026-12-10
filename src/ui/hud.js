// HUD de juego: vida, objeto, prompt, jugadores, temporizador, avisos del reloj.
// Todo el DOM vive bajo #ui-root con prefijo jr-.
import { CFG } from '../config.js';

let hudEl = null;
let refs = {};
let flashTimer = 0;
let piecesShown = null;
let pulseTimer = 0;
let buffShown = false;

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

function ensure() {
  if (!hudEl) initHud();
}

function fmtClock(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function initHud() {
  if (hudEl) return;
  let root = document.getElementById('ui-root');
  if (!root) {
    root = el('div', { id: 'ui-root' });
    document.body.append(root);
  }

  refs.healthFill = el('div', { class: 'jr-bar-fill' });
  refs.healthText = el('span', { class: 'jr-bar-text', text: '100/100' });
  refs.health = el('div', { id: 'jr-health', class: 'jr-health' }, [
    el('span', { class: 'jr-bar-label', text: 'VIDA' }),
    el('div', { class: 'jr-bar' }, [refs.healthFill]),
    refs.healthText,
  ]);

  refs.buff = el('div', { id: 'jr-buff', class: 'jr-buff', hidden: '' });
  refs.buff.addEventListener('animationend', () => refs.buff.classList.remove('jr-buff-pop'));
  refs.item = el('div', { id: 'jr-item', class: 'jr-item', hidden: '' });
  refs.prompt = el('div', { id: 'jr-prompt', class: 'jr-prompt', hidden: '' });
  refs.players = el('ul', { id: 'jr-players', class: 'jr-players' });
  refs.timer = el('div', { id: 'jr-timer', class: 'jr-timer', text: '00:00' });
  refs.pieces = el('div', { id: 'jr-pieces', class: 'jr-pieces', text: 'Piezas: 0/10', hidden: '' });
  refs.clock = el('div', { id: 'jr-clock', class: 'jr-clock', hidden: '' });
  refs.radar = el('div', { id: 'jr-radar', class: 'jr-radar', hidden: '' });
  refs.flash = el('div', { id: 'jr-flash', class: 'jr-flash' });
  refs.feed = el('div', { id: 'jr-feed', class: 'jr-feed' });
  refs.spectate = el('div', { id: 'jr-spectate', class: 'jr-spectate', hidden: '' });
  refs.crosshair = el('div', { id: 'jr-crosshair', class: 'jr-crosshair', text: '+', hidden: '' });

  hudEl = el('div', { id: 'jr-hud', class: 'jr-hud', hidden: '' }, [
    refs.flash,
    refs.buff,
    refs.health,
    refs.item,
    refs.prompt,
    refs.players,
    refs.timer,
    refs.pieces,
    refs.clock,
    refs.radar,
    refs.feed,
    refs.spectate,
    refs.crosshair,
  ]);
  root.append(hudEl);
}

export function showHud(b) {
  ensure();
  hudEl.hidden = !b;
}

export function setHealth(hp, max) {
  ensure();
  const m = max > 0 ? max : 100;
  const v = Math.max(0, Math.min(m, Math.round(hp ?? 0)));
  refs.healthFill.style.width = `${(v / m) * 100}%`;
  refs.healthFill.classList.toggle('jr-low', v <= m * 0.3);
  refs.healthText.textContent = `${v}/${m}`;
}

// Buff indicator (e.g. 'Fanta ⚡ 7s'). null or '' hides it. Pops when it goes from hidden to shown.
export function setBuff(text) {
  ensure();
  const t = text == null ? '' : String(text);
  if (!t) {
    refs.buff.hidden = true;
    refs.buff.textContent = '';
    refs.buff.classList.remove('jr-buff-pop');
    buffShown = false;
    return;
  }
  refs.buff.textContent = t;
  if (!buffShown) {
    refs.buff.classList.remove('jr-buff-pop');
    // Fuerza reflow para reiniciar la animacion.
    void refs.buff.offsetWidth;
    refs.buff.classList.add('jr-buff-pop');
  }
  refs.buff.hidden = false;
  buffShown = true;
}

export function setHeldItem(item) {
  ensure();
  if (!item) {
    refs.item.hidden = true;
    refs.item.textContent = '';
    return;
  }
  refs.item.textContent = 'Cojín del jambo — Click para lanzar';
  refs.item.hidden = false;
}

export function setPrompt(text) {
  ensure();
  refs.prompt.textContent = text || '';
  refs.prompt.hidden = !text;
}

export function setPlayerList(list) {
  ensure();
  refs.players.replaceChildren(...(list || []).map((p) => {
    const dot = el('span', { class: 'jr-dot' });
    dot.style.background = p.color || '#c9b458';
    const name = el('span', { class: 'jr-pname', text: p.name || '???' });
    const hp = el('span', { class: 'jr-php', text: p.alive ? `${Math.round(p.hp ?? 0)}` : '✝' });
    const li = el('li', { class: `jr-prow${p.alive ? '' : ' jr-dead'}${p.isLocal ? ' jr-self' : ''}` },
      [dot, name, hp]);
    return li;
  }));
}

export function setTimer(ms) {
  ensure();
  refs.timer.textContent = fmtClock(ms);
}

export function setClockWarning(remainingMs) {
  ensure();
  if (remainingMs == null) {
    refs.clock.hidden = true;
    refs.clock.textContent = '';
    return;
  }
  const secs = Math.max(0, remainingMs) / 1000;
  refs.clock.textContent = `¡CORRE! Aléjate ${CFG.CLOCK.KILL_RADIUS} m del reloj — ${secs.toFixed(1)}`;
  refs.clock.hidden = false;
}

export function setPieces(got, total) {
  ensure();
  const n = Math.max(0, Math.floor(Number(got) || 0));
  const t = Math.max(0, Math.floor(Number(total) || 0));
  refs.pieces.textContent = `Piezas: ${n}/${t}`;
  refs.pieces.hidden = false;
  if (piecesShown !== null && n > piecesShown) {
    refs.pieces.classList.remove('jr-pulse');
    // Fuerza reflow para reiniciar la animacion.
    void refs.pieces.offsetWidth;
    refs.pieces.classList.add('jr-pulse');
    clearTimeout(pulseTimer);
    pulseTimer = setTimeout(() => refs.pieces.classList.remove('jr-pulse'), 700);
  }
  piecesShown = n;
}

export function flashDamage() {
  ensure();
  refs.flash.classList.remove('jr-on');
  // Fuerza reflow para reiniciar la animacion.
  void refs.flash.offsetWidth;
  refs.flash.classList.add('jr-on');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => refs.flash.classList.remove('jr-on'), 300);
}

export function feed(text) {
  ensure();
  const line = el('div', { class: 'jr-feed-line', text: String(text ?? '') });
  refs.feed.append(line);
  while (refs.feed.childElementCount > 6) refs.feed.firstElementChild.remove();
  setTimeout(() => line.classList.add('jr-fade'), 4000);
  setTimeout(() => line.remove(), 5000);
}

export function setSpectating(name) {
  ensure();
  refs.spectate.textContent = name ? `Espectando a ${name}` : '';
  refs.spectate.hidden = !name;
}

export function setCrosshair(b) {
  ensure();
  refs.crosshair.hidden = !b;
}

// Radar bar. `data` = { dots: [{id,pos 0..1,color,dist}], holders } or null to hide.
// Dots are reused by id so they glide instead of being rebuilt every frame.
const radarDots = new Map();
export function setRadar(data) {
  ensure();
  if (!data) {
    if (!refs.radar.hidden) {
      refs.radar.hidden = true;
      for (const d of radarDots.values()) d.remove();
      radarDots.clear();
    }
    return;
  }
  if (refs.radar.hidden) {
    refs.radar.hidden = false;
    refs.radar.replaceChildren(el('div', { class: 'jr-radar-tick', text: '' }));
  }
  refs.radar.title = `Rada de ${data.holders}`;
  const seen = new Set();
  for (const d of data.dots) {
    seen.add(d.id);
    let node = radarDots.get(d.id);
    if (!node) {
      node = el('div', { class: 'jr-radar-dot' });
      refs.radar.append(node);
      radarDots.set(d.id, node);
    }
    node.style.left = `${(Math.min(1, Math.max(0, d.pos)) * 100).toFixed(2)}%`;
    node.style.background = d.color;
    const near = Math.max(0, Math.min(1, 1 - d.dist / 150));
    node.style.transform = `translate(-50%, -50%) scale(${(0.8 + near * 0.7).toFixed(2)})`;
  }
  for (const [id, node] of radarDots) {
    if (!seen.has(id)) {
      node.remove();
      radarDots.delete(id);
    }
  }
}
