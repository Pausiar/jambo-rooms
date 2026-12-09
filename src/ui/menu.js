// Menu principal y sala de espera (lobby). Todo el DOM vive bajo #ui-root con prefijo jr-.
const NAME_KEY = 'jambo.name';
const DEFAULT_NAME = 'Jugador';
const MAX_NAME = 16;

let menuEl = null;
let lobbyEl = null;
let refs = {};
let handlers = {};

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

function uiRoot() {
  let root = document.getElementById('ui-root');
  if (!root) {
    root = el('div', { id: 'ui-root' });
    document.body.append(root);
  }
  return root;
}

function readStoredName() {
  try {
    return localStorage.getItem(NAME_KEY) || '';
  } catch {
    return '';
  }
}

function cleanName(raw) {
  const s = String(raw ?? '').trim().slice(0, MAX_NAME).trim();
  return s || DEFAULT_NAME;
}

function saveName(name) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* almacenamiento no disponible: se ignora */
  }
}

function currentName() {
  return cleanName(refs.name ? refs.name.value : '');
}

function buildMenu() {
  if (menuEl) return;
  const root = uiRoot();

  refs.name = el('input', {
    id: 'jr-name', type: 'text', maxlength: String(MAX_NAME), autocomplete: 'off', spellcheck: 'false',
    placeholder: 'Tu nombre',
  });
  refs.status = el('div', { id: 'jr-menu-status', class: 'jr-status', role: 'status' });
  refs.create = el('button', { id: 'jr-create', type: 'button', class: 'jr-btn', text: 'Crear sala' });
  refs.join = el('button', { id: 'jr-join', type: 'button', class: 'jr-btn', text: 'Unirse' });
  refs.solo = el('button', { id: 'jr-solo', type: 'button', class: 'jr-btn', text: 'Jugar solo' });

  refs.create.addEventListener('click', () => {
    const name = currentName();
    saveName(name);
    handlers.onCreate && handlers.onCreate(name);
  });
  refs.join.addEventListener('click', () => {
    const name = currentName();
    saveName(name);
    handlers.onJoin && handlers.onJoin(name);
  });
  refs.solo.addEventListener('click', () => {
    const name = currentName();
    saveName(name);
    handlers.onSolo && handlers.onSolo(name);
  });
  refs.name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !refs.create.hidden) refs.create.click();
  });

  menuEl = el('div', { id: 'jr-menu', class: 'jr-screen', hidden: '' }, [
    el('div', { class: 'jr-panel' }, [
      el('h1', { class: 'jr-title', text: 'JAMBO ROOMS' }),
      el('p', { class: 'jr-subtitle', text: 'Exploracion cooperativa por habitaciones infinitas' }),
      el('label', { class: 'jr-label', for: 'jr-name', text: 'Nombre (max. 16)' }),
      refs.name,
      el('div', { class: 'jr-row' }, [refs.create, refs.join, refs.solo]),
      refs.status,
    ]),
  ]);
  root.append(menuEl);

  lobbyEl = el('div', { id: 'jr-lobby', class: 'jr-screen', hidden: '' });
  refs.invite = el('input', { id: 'jr-invite', type: 'text', readonly: '', class: 'jr-input', value: '' });
  refs.copy = el('button', { id: 'jr-copy', type: 'button', class: 'jr-btn', text: 'Copiar' });
  refs.copyMsg = el('span', { class: 'jr-copy-msg' });
  refs.lobbyPlayers = el('ul', { id: 'jr-lobby-players', class: 'jr-list' });
  refs.start = el('button', { id: 'jr-start', type: 'button', class: 'jr-btn', text: 'Empezar partida' });
  refs.waitHost = el('div', { class: 'jr-status', text: 'Esperando al anfitrión…' });
  refs.waitHost.hidden = true;

  refs.copy.addEventListener('click', () => copyInvite());
  refs.invite.addEventListener('focus', () => refs.invite.select());
  refs.start.addEventListener('click', () => handlers.onStart && handlers.onStart());

  lobbyEl.append(el('div', { class: 'jr-panel' }, [
    el('h1', { class: 'jr-title', text: 'JAMBO ROOMS' }),
    el('h2', { class: 'jr-subtitle', text: 'Sala de espera' }),
    el('label', { class: 'jr-label', for: 'jr-invite', text: 'Enlace de invitación' }),
    el('div', { class: 'jr-row' }, [refs.invite, refs.copy]),
    refs.copyMsg,
    el('div', { class: 'jr-label', text: 'Jugadores' }),
    refs.lobbyPlayers,
    el('div', { class: 'jr-row' }, [refs.start, refs.waitHost]),
  ]));
  root.append(lobbyEl);
}

async function copyInvite() {
  const text = refs.invite.value;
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
    refs.invite.focus();
    refs.invite.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
  }
  refs.copyMsg.textContent = ok ? '¡Copiado!' : 'Selecciona el enlace y cópialo a mano';
}

export function showMenu({ hasRoom, defaultName, onCreate, onJoin, onSolo } = {}) {
  buildMenu();
  handlers = { ...handlers, onCreate, onJoin, onSolo };
  refs.name.value = cleanName(defaultName || readStoredName() || DEFAULT_NAME);
  refs.join.hidden = !hasRoom;
  refs.status.textContent = '';
  refs.status.classList.remove('jr-error');
  lobbyEl.hidden = true;
  menuEl.hidden = false;
  refs.name.focus();
}

export function setMenuStatus(text, isError = false) {
  buildMenu();
  refs.status.textContent = text ?? '';
  refs.status.classList.toggle('jr-error', !!isError);
}

export function showLobby({ isHost, inviteLink, onStart } = {}) {
  buildMenu();
  handlers = { ...handlers, onStart };
  refs.invite.value = inviteLink || '';
  refs.copyMsg.textContent = '';
  refs.start.hidden = !isHost;
  refs.waitHost.hidden = !!isHost;
  menuEl.hidden = true;
  lobbyEl.hidden = false;
}

export function updateLobbyPlayers(list) {
  buildMenu();
  refs.lobbyPlayers.replaceChildren(...(list || []).map((p) => {
    const dot = el('span', { class: 'jr-dot' });
    dot.style.background = p.color || '#c9b458';
    return el('li', {}, [dot, document.createTextNode(p.name || '???')]);
  }));
}

export function hideMenus() {
  if (menuEl) menuEl.hidden = true;
  if (lobbyEl) lobbyEl.hidden = true;
}
