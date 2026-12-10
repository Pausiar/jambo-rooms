// Pure interaction target picking. No DOM or three dependencies.
import { CFG } from '../config.js';
import { angleBetween } from '../util/math.js';

const DOG_POINT_Y = 0.4;
const RANGE_SLACK = 0.3;
const WALLCHAR_EXTRA_RANGE = 0.5;
const PIECE_POINT_EXTRA_Y = 0.5;
const RABBIT_POINT_Y = 0.5;
const VENDING_POINT_Y = 1.1;
const VENDING_EXTRA_RANGE = 0.5;
const BREAD_EXTRA_RANGE = 0.5;
const CLOCK_EXTRA_RANGE = 1.0;
const RADA_EXTRA_RANGE = 0.5;

const PROMPTS = {
  cable: 'Pulsa E para estirar',
  dog: 'Pulsa E para interactuar',
  wallchar: 'Pulsa E para interactuar',
  piece: 'Pulsa E para recoger',
  rabbit: 'Pulsa E para interactuar',
  vending: 'Pulsa E para comprar fanta sin querer',
  bread: 'Pulsa E para bocata sin querer',
  clock: 'Pulsa E para tocar el reloj',
  rada: 'Pulsa E para coger el radar',
  radap: 'Pulsa E para coger el radar de piezas',
  monster: 'Pulsa E para coger el Monster',
  torch: 'Pulsa E para coger la linterna',
  locker: 'Pulsa E para esconderte',
};

const BREAD_FULL_PROMPT = 'Vida al máximo';

// `eye` and `forward` are {x,y,z}. Candidate lists hold {id,x,z,...} entries:
//   cables   [{id,x,z}]
//   dogs     [{id,x,z,k?}]        non-dog `k` entries are skipped
//   wallchars[{id,x,z,k,s}]       k must be 'wallchar' (when given) and s must be 'idle'
//   pieces   [{id,x,z}]           id is 'pc_<idx>'
//   rabbits  [{id,x,z,k,s}]       k must be 'rabbit' (when given) and s must be 'idle'
//   vendings [{id,x,z,ry,s,c,k}]  k must be 'vending' (when given); s 'ready' is buyable,
//                                 otherwise the prompt shows `Espera… c s` and disabled
//   clocks   [{id,x,z,k,s}]       k must be 'clock' (when given) and s must be 'idle'
//   radas    [{id,x,z,k,s}]       k must be 'rada' and s must be 'idle'
//   breads   [{id,x,z,k,s}]       k must be 'bread' (when given) and s must be 'idle';
//                                 at hp >= MAX_HP the prompt is 'Vida al máximo' and disabled
// `hp` is the local player's health (defaults to MAX_HP).
// Returns the candidate inside its range and the angle limit with the smallest
// view angle (ties: nearest), as {id, kind, prompt, disabled}, or null.
// Disabled candidates still compete, so their prompt is shown.
export function findInteractTarget({
  eye,
  forward,
  cables = [],
  dogs = [],
  wallchars = [],
  pieces = [],
  rabbits = [],
  vendings = [],
  breads = [],
  clocks = [],
  radas = [],
  monsters = [],
  torches = [],
  pickups = [],
  lockers = [],
  corpses = [],
  hasMonster = false,
  points = Infinity,
  cfg = CFG,
  hp = cfg.MAX_HP,
}) {
  const baseRange = cfg.INTERACT_RANGE + RANGE_SLACK;
  const maxAngle = (cfg.INTERACT_ANGLE_DEG * Math.PI) / 180;
  const cableY = cfg.WALL_H - cfg.CABLE.LENGTH;

  let best = null;

  const consider = (id, kind, px, py, pz, maxDist, prompt = PROMPTS[kind], disabled = false) => {
    const vx = px - eye.x;
    const vy = py - eye.y;
    const vz = pz - eye.z;
    const d = Math.hypot(vx, vy, vz);
    if (d > maxDist) return;
    const angle = d === 0 ? 0 : angleBetween(forward, { x: vx, y: vy, z: vz });
    if (angle > maxAngle) return;
    if (
      !best ||
      angle < best.angle - 1e-9 ||
      (Math.abs(angle - best.angle) <= 1e-9 && d < best.dist)
    ) {
      best = { id, kind, prompt, disabled, angle, dist: d };
    }
  };

  for (const c of cables) {
    if (!c) continue;
    consider(c.id, 'cable', c.x, cableY, c.z, baseRange);
  }

  for (const d of dogs) {
    if (!d) continue;
    const k = d.kind ?? d.k;
    if (k !== undefined && k !== 'dog') continue;
    consider(d.id, 'dog', d.x, DOG_POINT_Y, d.z, baseRange);
  }

  const wallMax = baseRange + WALLCHAR_EXTRA_RANGE;
  const wallY = cfg.WALLCHAR.BOTTOM_Y + cfg.WALLCHAR.HEIGHT / 2;
  for (const w of wallchars) {
    if (!w) continue;
    if (w.k !== undefined && w.k !== 'wallchar') continue;
    if (w.s !== 'idle') continue;
    consider(w.id, 'wallchar', w.x, wallY, w.z, wallMax);
  }

  const pieceY = cfg.PIECES.BASE_Y + PIECE_POINT_EXTRA_Y;
  for (const p of pieces) {
    if (!p) continue;
    consider(p.id, 'piece', p.x, pieceY, p.z, baseRange);
  }

  const rabbitMax = baseRange + (cfg.RABBIT?.INTERACT_RANGE_BONUS ?? 0);
  for (const r of rabbits) {
    if (!r) continue;
    if (r.k !== undefined && r.k !== 'rabbit') continue;
    if (r.s !== 'idle') continue;
    consider(r.id, 'rabbit', r.x, RABBIT_POINT_Y, r.z, rabbitMax);
  }

  // Vending: aim at the front face of the machine (it extends DEPTH along +normal).
  const vendingMax = baseRange + VENDING_EXTRA_RANGE;
  for (const v of vendings) {
    if (!v) continue;
    if (v.k !== undefined && v.k !== 'vending') continue;
    const ry = v.ry ?? 0;
    const half = cfg.VENDING.DEPTH / 2;
    const ready = v.s === 'ready';
    consider(
      v.id,
      'vending',
      v.x + Math.sin(ry) * half,
      VENDING_POINT_Y,
      v.z + Math.cos(ry) * half,
      vendingMax,
      !ready ? `Espera… ${v.c ?? 0} s` : points < cfg.POINTS.FANTA_COST ? `Necesitas ${cfg.POINTS.FANTA_COST} puntos (tienes ${points}) — tira de los cables` : `${PROMPTS.vending} (${cfg.POINTS.FANTA_COST} puntos)`,
      !ready || points < cfg.POINTS.FANTA_COST,
    );
  }

  // Bread: aim at the loaf on the floor.
  const breadMax = baseRange + BREAD_EXTRA_RANGE;
  const breadFull = hp >= cfg.MAX_HP;
  for (const b of breads) {
    if (!b) continue;
    if (b.k !== undefined && b.k !== 'bread') continue;
    if (b.s !== 'idle') continue;
    consider(
      b.id,
      'bread',
      b.x,
      cfg.BREAD.BASE_Y,
      b.z,
      breadMax,
      breadFull ? BREAD_FULL_PROMPT : PROMPTS.bread,
      breadFull,
    );
  }

  // Clock: aim at the middle of the case. Only idle clocks can be touched.
  const clockMax = baseRange + CLOCK_EXTRA_RANGE;
  for (const c of clocks) {
    if (!c) continue;
    if (c.k !== undefined && c.k !== 'clock') continue;
    if (c.s !== undefined && c.s !== 'idle') continue;
    consider(c.id, 'clock', c.x, cfg.CLOCK.CENTER_Y, c.z, clockMax);
  }

  // Rada: a floor pickup.
  const radaMax = baseRange + RADA_EXTRA_RANGE;
  for (const r of radas) {
    if (!r) continue;
    if (r.k !== undefined && r.k !== 'rada') continue;
    if (r.s !== 'idle') continue;
    consider(r.id, 'rada', r.x, cfg.RADA.BASE_Y, r.z, radaMax, r.v === 'pieces' ? PROMPTS.radap : PROMPTS.rada);
  }

  // Lockers: aim at the door. Free ones can be entered; busy/cooling ones show why not.
  const lockerMax = baseRange + 0.5;
  for (const l of lockers) {
    if (!l) continue;
    if (l.k !== undefined && l.k !== 'locker') continue;
    const ry = l.ry ?? 0;
    const half = cfg.LOCKER.DEPTH + 0.1;
    const free = l.s === 'free';
    consider(
      l.id,
      'locker',
      l.x + Math.sin(ry) * half,
      1.1,
      l.z + Math.cos(ry) * half,
      lockerMax,
      free ? PROMPTS.locker : l.s === 'busy' ? 'Ocupado' : 'Se está enfriando…',
      !free,
    );
  }

  // Fuet / radioactive pickle jar pickups.
  for (const t of pickups) {
    if (!t || (t.s !== 'idle')) continue;
    consider(t.id, t.k, t.x, 0.5, t.z, baseRange + 0.5, t.k === 'fuet' ? 'Pulsa E para comer el fuet' : 'Pulsa E para coger los pepinillos radiactivos');
  }

  // Flashlight pickup on the floor.
  for (const t of torches) {
    if (!t || t.s !== 'idle') continue;
    consider(t.id, 'torch', t.x, cfg.TORCH.BASE_Y, t.z, baseRange + 0.5);
  }

  // Monster pickup on the floor.
  const monsterMax = baseRange + 0.5;
  for (const m of monsters) {
    if (!m) continue;
    if (m.k !== undefined && m.k !== 'monster') continue;
    if (m.s !== 'idle') continue;
    consider(m.id, 'monster', m.x, cfg.MONSTER.BASE_Y, m.z, monsterMax);
  }

  // Fallen teammates: aim at the body. With a Monster in hand E revives; without one the prompt
  // says what is missing (disabled).
  const corpseMax = baseRange + cfg.MONSTER.REVIVE_RANGE;
  for (const c of corpses) {
    if (!c) continue;
    consider(
      'rv_' + c.id,
      'corpse',
      c.x,
      0.3,
      c.z,
      corpseMax,
      hasMonster ? `Pulsa E para revivir a ${c.name ?? 'tu compañero'}` : 'Necesitas un Monster para revivirlo',
      !hasMonster,
    );
  }

  if (!best) return null;
  return { id: best.id, kind: best.kind, prompt: best.prompt, disabled: best.disabled };
}
