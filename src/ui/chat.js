// Chat UI (PLAN2 B.8). Registro desvaneciente abajo a la izquierda y linea de entrada.
// Todo el texto se pinta con textContent (nunca HTML).
import { CFG } from '../config.js';
import { sanitizeChat } from '../net/protocol.js';

const FADE_MS = 1000;

let root = null;
let logEl = null;
let inputEl = null;
let onSendCb = null;
let onOpenChangeCb = null;
let available = false;
let open = false;
let initialized = false;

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
  let r = document.getElementById('ui-root');
  if (!r) {
    r = el('div', { id: 'ui-root' });
    document.body.append(r);
  }
  return r;
}

function isTypingTarget(node) {
  if (!node) return false;
  const tag = node.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'SELECT' || !!node.isContentEditable;
}

function notifyOpen(state) {
  if (typeof onOpenChangeCb === 'function') onOpenChangeCb(state);
}

function build() {
  logEl = el('div', { id: 'jr-chat-log', class: 'jr-chat-log' });
  inputEl = el('input', {
    id: 'jr-chat-input',
    class: 'jr-chat-input',
    type: 'text',
    maxlength: String(CFG.CHAT.MAX_LEN),
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': 'Mensaje del chat',
    hidden: '',
  });
  root = el('div', { id: 'jr-chat', class: 'jr-chat' }, [logEl, inputEl]);
  getRoot().append(root);

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const text = sanitizeChat(inputEl.value);
      closeChat();
      if (text && typeof onSendCb === 'function') onSendCb(text);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeChat();
    }
  });
}

export function initChat({ onSend, onOpenChange } = {}) {
  onSendCb = typeof onSend === 'function' ? onSend : null;
  onOpenChangeCb = typeof onOpenChange === 'function' ? onOpenChange : null;
  if (initialized) return;
  initialized = true;
  build();
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || open || !available) return;
    if (isTypingTarget(document.activeElement)) return;
    e.preventDefault();
    openChat();
  });
}

export function setChatAvailable(b) {
  available = !!b;
  if (!available && open) closeChat();
}

export function openChat() {
  if (!initialized || !available || open) return;
  open = true;
  inputEl.value = '';
  inputEl.hidden = false;
  root.classList.add('jr-open');
  inputEl.focus();
  notifyOpen(true);
}

export function closeChat() {
  if (!initialized || !open) return;
  open = false;
  inputEl.blur();
  inputEl.value = '';
  inputEl.hidden = true;
  root.classList.remove('jr-open');
  notifyOpen(false);
}

export function isChatOpen() {
  return open;
}

export function addChatMessage({ name, color, text } = {}) {
  if (!initialized) return;
  const nameEl = el('span', { class: 'jr-chat-name', text: String(name ?? '???') });
  if (color) nameEl.style.color = String(color);
  const bodyEl = el('span', { class: 'jr-chat-text', text: String(text ?? '').slice(0, CFG.CHAT.MAX_LEN) });
  const line = el('div', { class: 'jr-chat-line' }, [nameEl, el('span', { text: ': ' }), bodyEl]);
  logEl.append(line);
  while (logEl.childElementCount > CFG.CHAT.LOG_MAX) logEl.firstElementChild.remove();
  setTimeout(() => line.classList.add('jr-fade'), CFG.CHAT.LINE_MS);
  scheduleRemove(line, CFG.CHAT.LINE_MS + FADE_MS);
}

// Una linea se quita tras desvanecerse, pero no mientras el chat esta abierto.
function scheduleRemove(line, ms) {
  setTimeout(() => {
    if (open) scheduleRemove(line, FADE_MS);
    else line.remove();
  }, ms);
}
