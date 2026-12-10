// Client orchestrator (plan §6): owns the render loop, the local player (controller
// or spectator), the lobby/game screens, the audio unlock and event handling for
// one session. main.js builds the session (host, local pair or guest) and hands it here.
import { CFG } from '../config.js';
import { createRenderer } from '../render/renderer.js';
import { createEntityViews } from '../render/entityViews.js';
import { createEffects } from '../render/effects.js';
import { createChunkRenderer } from '../world/chunkRenderer.js';
import * as tex from '../world/textures.js';
import { createWorld } from '../world/mapgen.js';
import { createLlosaWorld } from '../world/llosaWorld.js';
import { createLlosaRenderer } from '../render/llosaRenderer.js';
import { createMinimap } from '../ui/minimap.js';
import { createThirdPersonCamera } from '../player/thirdPerson.js';
import { computePieces, piecesNear } from '../world/pieces.js';
import { createController } from '../player/controller.js';
import { createSpectator } from '../player/spectator.js';
import { createInput } from '../player/input.js';
import { createAudioManager } from '../audio/audioManager.js';
import { createEntityAudio } from './entityAudio.js';
import { findInteractTarget } from './interaction.js';
import { EV, r2 } from '../net/protocol.js';
import { clamp, forwardFromYawPitch } from '../util/math.js';
import * as hud from '../ui/hud.js';
import * as overlays from '../ui/overlays.js';
import * as menu from '../ui/menu.js';
import * as chat from '../ui/chat.js';

const DEFAULT_COLOR = '#c9b458';
const UNKNOWN_NAME = '???';
const EVENT_LOG_MAX = 200;
const MAX_FRAME_DT = 0.1;
const CUSHION = 'cushion';

/**
 * opts:
 *   hook        window.__jambo object; this module fills ready/world/session/sim/localId/eventLog/debug
 *   canvas      the #game canvas
 *   session     ClientSession (already welcomed)
 *   welcome     the welcome message (from session.ready)
 *   mode        'host' | 'client' | 'solo'
 *   hostSim     HostSim when this page hosts (host or solo), else null
 *   inviteLink  room link shown in the lobby and the pause overlay, or null
 *   testMode    input test mode (no pointer lock gating)
 *   onBack      called when the session is lost and the player presses "Volver al menú"
 */
export function createClientGame({
  hook,
  canvas,
  session,
  welcome,
  mode = 'client',
  hostSim = null,
  inviteLink = null,
  testMode = false,
  onBack = () => {},
} = {}) {
  const isHost = mode !== 'client';
  const localId = session.localId;

  // pid -> {name, color}. Snapshots carry no names, so this roster is built from
  // welcome.players, playerJoined/playerLeft and lobby events.
  const roster = new Map();
  const addRoster = (list) => {
    for (const p of list ?? []) roster.set(p.id, { name: p.name, color: p.color });
  };
  const nameOf = (id) => roster.get(id)?.name ?? UNKNOWN_NAME;
  const colorOf = (id) => roster.get(id)?.color ?? DEFAULT_COLOR;
  const rosterList = () => [...roster.entries()].map(([id, p]) => ({ id, name: p.name, color: p.color }));
  const namedPlayers = (list) => (list ?? []).map((p) => ({ ...p, name: nameOf(p.id), color: colorOf(p.id) }));

  // ---- rendering and input ----
  const rend = createRenderer(canvas, CFG);
  const scene = rend.scene;
  const camera = rend.camera;
  const input = createInput(canvas, { testMode });
  let torchOn = false;
  // La Llosa dimension (GTA 3 style, third person).
  let dimLlosa = false;
  let dimLockUntil = 0;
  let llosaWorld = null;
  let llosaR = null;
  let minimap = null;
  const chase = createThirdPersonCamera();
  const LLOSA_PROMPTS = { lever: 'Pulsa E para tirar de la palanca', cert: 'Pulsa E para coger el certificado de prácticas' };

  // Switches the local player between the backrooms and La Llosa.
  function switchDim(toLlosa, x, z, yaw) {
    if (toLlosa === dimLlosa) return;
    dimLlosa = toLlosa;
    torchOn = false;
    if (toLlosa) {
      llosaWorld ??= createLlosaWorld(CFG);
      llosaR ??= createLlosaRenderer(scene, llosaWorld.info);
      llosaR.setActive(true, rend);
      chunks?.setActive?.(false);
      controller = createController(llosaWorld, CFG);
      camera.far = 700;
      camera.updateProjectionMatrix();
    } else {
      llosaR?.setActive(false, rend);
      chunks?.setActive?.(true);
      controller = createController(world, CFG);
      camera.far = CFG.FOG_FAR + 60;
      camera.updateProjectionMatrix();
    }
    controller.teleport(x ?? 0, z ?? 0, yaw ?? 0);
    chase.reset();
    dimLockUntil = performance.now() + 800;
  }
  const audio = createAudioManager();
  const entityAudio = createEntityAudio(audio, CFG);
  const entityViews = createEntityViews(scene, tex);
  const effects = createEffects(scene, tex);
  const chunkTex = {
    wallpaper: tex.makeWallpaperTexture(),
    carpet: tex.makeCarpetTexture(),
    ceiling: tex.makeCeilingTexture(),
  };
  const spectator = createSpectator(null, CFG);

  // ---- state ----
  let screen = 'lobby'; // 'lobby' | 'game' | 'over' | 'disc'
  let world = null;
  let worldSeed = null;
  let chunks = null;
  let controller = null;
  // Pieces are not entities: every client computes them from the seed. `gotSet` holds the
  // collected indexes; it only grows within a round (snapshots are merged, never replaced).
  let pieces = [];
  let gotSet = new Set();
  // Host-clock time from which snapshots belong to the current round. A snapshot built before
  // the round started still carries the old `got` and must not refill the set.
  let gotSince = -Infinity;
  let localDead = false;
  let roundStartedAt = null; // host clock (performance.now based), from roundStart.startedAt
  let clockEndsAt = null;    // local performance.now() ms when the clock countdown ends
  let fantaEndsAt = null;    // local performance.now() ms when the local fanta speed buff ends
  let audioReady = false;
  let disposed = false;
  let last = 0;

  // Cache for HUD writes that happen every frame.
  const shown = {};
  const once = (key, value, write) => {
    if (shown[key] === value) return;
    shown[key] = value;
    write(value);
  };

  // ---- audio ----
  function unlockAudio() {
    if (audioReady) return;
    audioReady = true;
    audio.unlock();
    audio.preload();
    entityAudio.startAmbient();
  }

  // ---- world ----
  function setWorld(seed) {
    worldSeed = seed;
    world = hostSim && hostSim.seed === seed ? hostSim.world : createWorld(seed, CFG);
    hook.world = world;
    pieces = computePieces(world, CFG);
    frontierKey = null;
    if (chunks) chunks.setWorld(world);
    else chunks = createChunkRenderer(scene, world, chunkTex);
    controller = createController(world, CFG);
    // A new controller starts at speed x1, so the old buff is gone too.
    fantaEndsAt = null;
    hideBuffHud();
  }

  // Hides the fanta pill and forgets its cached text, so a later buff always shows.
  function hideBuffHud() {
    delete shown.buff;
    hud.setBuff(null);
  }

  // Local fanta buff: ends the speed multiplier and hides the HUD pill. Safe to call anytime.
  function clearBuff() {
    fantaEndsAt = null;
    controller?.setSpeedMult(1);
    hideBuffHud();
  }

  // First-ring pieces plus frontier copies near the player (cached per 3x3 region block).
  let frontierKey = null;
  let frontier = [];
  const uncollectedPieces = () => {
    const out = pieces.filter((p) => !gotSet.has(p.idx));
    if (world && controller) {
      const regM = CFG.PIECES.REGION;
      const key = Math.floor(controller.state.x / regM) + ',' + Math.floor(controller.state.z / regM);
      if (key !== frontierKey) {
        frontierKey = key;
        frontier = piecesNear(world, controller.state.x, controller.state.z, CFG);
      }
      for (const q of frontier) if (!gotSet.has(q.idx)) out.push(q);
    }
    return out;
  };

  function resetEffects() {
    effects.clearAll();
    effects.setDecals([]);
    effects.setPoops([]);
    entityViews.clear();
    hud.setRadar(null);
    hud.setPieceRadar(null);
    hud.setHidden(false);
  }

  // ---- screens ----
  function refreshPause() {
    const want = screen === 'game' && !testMode && !input.isLocked() && !chat.isChatOpen();
    overlays.showClickToPlay(want, { inviteLink });
  }

  function showLobbyScreen() {
    screen = 'lobby';
    menu.showLobby({ isHost, inviteLink, onStart: () => session.sendStart() });
    menu.updateLobbyPlayers(rosterList());
  }

  function refreshLobby() {
    if (screen === 'lobby') menu.updateLobbyPlayers(rosterList());
  }

  // Starts (or continues into) a round: world, spawn, screens. Effects are reset by the caller.
  function beginRound(seed, startedAt, spawn) {
    if (!world || seed !== worldSeed) setWorld(seed);
    clearBuff();
    localDead = false;
    clockEndsAt = null;
    hud.setClockWarning(null);
    roundStartedAt = startedAt;
    if (spawn) {
      controller.teleport(spawn.x, spawn.z, 0);
      spectator.reset(spawn.x, spawn.z);
    }
    overlays.hideGameOver();
    overlays.hideVictory();
    // The death overlay only hides on its own 4 s timer; clear it when a new round starts.
    const deathEl = document.getElementById('jr-death');
    if (deathEl) deathEl.hidden = true;
    menu.hideMenus();
    hud.showHud(true);
    screen = 'game';
    if (!hook.ready) hook.ready = true;
    if (testMode) unlockAudio();
    refreshPause();
  }

  function onRoundStart(ev) {
    resetEffects();
    gotSet = new Set();
    gotSince = ev.startedAt;
    beginRound(ev.seed, ev.startedAt, ev.spawns?.[localId] ?? null);
  }

  function onDeath(ev) {
    if (ev.pid !== localId) {
      hud.feed(`${nameOf(ev.pid)} ha muerto`);
      return;
    }
    localDead = true;
    clockEndsAt = null;
    hud.setClockWarning(null);
    clearBuff();
    overlays.showDeath(ev.cause);
    if (controller) spectator.reset(controller.state.x, controller.state.z);
  }

  // A Monster brought somebody back. Everybody gets a feed line; the revived player's own client
  // leaves the death/spectator state and stands up where it fell.
  function onRevive(ev) {
    hud.feed(`${ev.byName ?? nameOf(ev.by)} ha revivido a ${ev.name ?? nameOf(ev.pid)} con un Monster Mango Loco`);
    if (ev.pid !== localId) return;
    localDead = false;
    const deathEl = document.getElementById('jr-death');
    if (deathEl) deathEl.hidden = true;
    if (controller) controller.teleport(ev.x, ev.z, controller.state.yaw);
    refreshPause();
  }

  // Shared end-of-round cleanup for gameOver and win.
  function endRoundScreen() {
    screen = 'over';
    clockEndsAt = null;
    hud.setClockWarning(null);
    hud.setRadar(null);
    clearBuff();
    hud.setPrompt(null);
    hud.setCrosshair(false);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    overlays.showClickToPlay(false);
  }

  function onGameOver(ev) {
    endRoundScreen();
    overlays.showGameOver({
      survivalMs: ev.survivalMs,
      got: ev.got ?? gotSet.size,
      total: pieces.length,
      isHost,
      onRestart: () => session.sendRestart(),
      scores: ev.scores,
    });
  }

  function onWin(ev) {
    endRoundScreen();
    overlays.showVictory({
      timeMs: ev.timeMs,
      pieces: (ev.collected ?? []).map((c) => ({
        name: pieces[c.idx]?.name ?? UNKNOWN_NAME,
        by: c.name ?? nameOf(c.pid),
      })),
      isHost,
      onRestart: () => session.sendRestart(),
      scores: ev.scores,
    });
  }

  // `buff` is broadcast to everyone; only the owner's client changes its own speed.
  function onBuff(ev) {
    hud.feed(`${ev.name ?? nameOf(ev.pid)} ha comprado fanta sin querer`);
    if (ev.pid !== localId) return;
    fantaEndsAt = performance.now() + ev.ms;
    controller?.setSpeedMult(ev.mult);
  }

  // `heal` is broadcast too. Only the bread heal gets a feed line.
  function onHeal(ev) {
    if (ev.cause !== 'bocata') return;
    hud.feed(`${ev.name ?? nameOf(ev.pid)} se ha comido un bocata sin querer`);
  }

  function onPieceCollected(ev) {
    gotSet.add(ev.idx);
    const piece = pieces[ev.idx]?.name ?? UNKNOWN_NAME;
    hud.feed(`${ev.name ?? nameOf(ev.pid)} ha recogido ${piece}`);
  }

  // Only chasers die this way. A bond kill gets an explosion; a cushion kill only a feed line.
  function onEntDeath(ev) {
    if (ev.k !== 'chaser') return;
    const by = ev.byName ?? (ev.by != null ? nameOf(ev.by) : UNKNOWN_NAME);
    if (ev.cause === 'bond') {
      effects.explosion(ev.x, ev.y, ev.z);
      hud.feed(`El 007 de ${by} ha derribado al Godzilla`);
    } else {
      hud.feed(`${by} ha derribado al Godzilla`);
    }
  }

  // Chat open/close: the game keeps keys and the pointer out of the way while typing.
  function onChatOpenChange(open) {
    input.setEnabled(!open);
    if (open) {
      if (document.pointerLockElement === canvas) document.exitPointerLock();
    } else if (screen === 'game' && !testMode) {
      input.requestLock();
    }
    refreshPause();
  }

  // ---- events ----
  function onEvent(ev) {
    hook.eventLog.push(ev);
    if (hook.eventLog.length > EVENT_LOG_MAX) hook.eventLog.shift();

    switch (ev.e) {
      case EV.PLAYER_JOINED:
        roster.set(ev.id, { name: ev.name, color: ev.color ?? colorOf(ev.id) });
        hud.feed(`${ev.name} se ha unido`);
        refreshLobby();
        break;
      case EV.PLAYER_LEFT:
        roster.delete(ev.id);
        hud.feed(`${ev.name ?? UNKNOWN_NAME} se ha ido`);
        refreshLobby();
        break;
      case EV.LOBBY:
        roster.clear();
        addRoster(ev.players);
        refreshLobby();
        break;
      case EV.ROUND_START:
        onRoundStart(ev);
        break;
      case EV.DAMAGE:
        if (ev.pid === localId) hud.flashDamage();
        break;
      case EV.DEATH:
        onDeath(ev);
        break;
      case EV.GAME_OVER:
        onGameOver(ev);
        break;
      case EV.SET_POS:
        if (controller) controller.teleport(ev.x, ev.z, controller.state.yaw);
        break;
      case EV.CLOCK_START:
        clockEndsAt = performance.now() + ev.ms;
        break;
      case EV.CLOCK_CANCEL:
        clockEndsAt = null;
        hud.setClockWarning(null);
        break;
      case 'points':
        hud.feed(`+${ev.n} puntos (${ev.total})`);
        break;
      case 'noPoints':
        hud.feed(`Necesitas ${ev.cost} puntos para la fanta (tienes ${ev.have})`);
        break;
      case EV.CABLE_PULLED:
        chunks?.animateCable(ev.cableId);
        break;
      case EV.INK_SPLAT:
        effects.addInkDecal(ev);
        effects.inkBurst(ev.x, ev.y, ev.z);
        break;
      case EV.CLOCK_RESULT:
        hud.feed(
          ev.res === 'piece'
            ? `El reloj le ha dado una pieza a ${nameOf(ev.pid)}`
            : `El reloj ha despertado: ${nameOf(ev.pid)} tiene que correr`,
        );
        break;
      case 'dimension':
        if (ev.pid === localId) {
          switchDim(ev.dim === 'llosa', ev.x, ev.z, ev.yaw);
          hud.feed(ev.dim === 'llosa' ? 'Estás en La Llosa. Sigue las señales hasta el Ayuntamiento' : 'De vuelta en las backrooms');
        }
        break;
      case 'laughMiss':
        hud.feed(`-${ev.hp} de vida por no reírte (R)`);
        break;
      case 'jaumeAppears':
        hud.feed(`${ev.name ?? nameOf(ev.pid)} se ha reído en clase… ha aparecido Jaume`);
        break;
      case 'wrap':
        hud.feed(`Jaume ha enrollado a ${ev.name ?? nameOf(ev.pid)} con un cable RJ45`);
        break;
      case 'lever':
        llosaR?.setLeverPulled(true);
        hud.feed(`${ev.name ?? nameOf(ev.pid)} ha tirado de la palanca: Jaume enrolla a todos`);
        break;
      case 'certificate':
        hud.feed(`${ev.name ?? nameOf(ev.pid)} ha conseguido el certificado de prácticas. Vuelta a las backrooms`);
        break;
      case 'pickleStart':
        hud.feed(`${ev.name ?? nameOf(ev.pid)} ha abierto los pepinillos radiactivos: ¡todos los mobs!`);
        break;
      case 'pickleDone':
        hud.feed(`${ev.name ?? nameOf(ev.pid)} aguantó 30 s: ¡pieza para el equipo!`);
        break;
      case 'pickleFail':
        hud.feed(`${ev.name ?? nameOf(ev.pid)} no aguantó los pepinillos`);
        break;
      case 'torchTaken':
        hud.feed(`${ev.name ?? nameOf(ev.pid)} ha cogido una linterna`);
        break;
      case EV.MONSTER_TAKEN:
        hud.feed(`${ev.name ?? nameOf(ev.pid)} ha cogido un Monster Mango Loco`);
        break;
      case EV.REVIVE:
        onRevive(ev);
        break;
      case EV.HIDE:
        if (ev.pid === localId && controller) controller.teleport(ev.x, ev.z, controller.state.yaw);
        break;
      case EV.UNHIDE:
        break;
      case EV.RADA_TAKEN:
        hud.feed(`${ev.name ?? nameOf(ev.pid)} ha cogido el radar${ev.v === 'pieces' ? ' de piezas' : ''}`);
        break;
      case EV.INK_HIT:
        if (ev.pid === localId) overlays.showInk(CFG.INK.OVERLAY_MS);
        break;
      case EV.EXPLOSION:
        effects.explosion(ev.x, ev.y, ev.z);
        audio.play('explosion', { pos: { x: ev.x, y: ev.y, z: ev.z } });
        break;
      case EV.SFX:
        audio.play(ev.name, { pos: { x: ev.x, y: ev.y, z: ev.z } });
        break;
      case EV.POOP:
        effects.addPoop(ev);
        break;
      case EV.ITEM_GIVEN:
        hud.feed(`${nameOf(ev.pid)} ha recibido el Cojín del jambo`);
        break;
      case EV.IMPULSE:
        // Targeted to this player, so no pid check is needed.
        controller?.applyImpulse(ev.vx, ev.vz);
        break;
      case EV.CHAT:
        chat.addChatMessage(ev);
        break;
      case EV.ENT_DEATH:
        onEntDeath(ev);
        break;
      case EV.PIECE_COLLECTED:
        onPieceCollected(ev);
        break;
      case EV.WIN:
        onWin(ev);
        break;
      case EV.NUTELLA_HIT:
        if (ev.pid === localId) overlays.showNutella(CFG.FOOT.OVERLAY_MS);
        break;
      case EV.VEIL_HIT:
        if (ev.pid === localId) overlays.showVeil(CFG.PREACHER.OVERLAY_MS);
        break;
      case EV.SHOT:
        effects.tracer(ev.x, ev.y, ev.z, ev.tx, ev.ty, ev.tz);
        audio.play('shot', { pos: { x: ev.x, y: ev.y, z: ev.z } });
        break;
      case EV.BOND_SPAWNED:
        hud.feed(`${nameOf(ev.pid)} ha llamado al 007`);
        break;
      case EV.BUFF:
        onBuff(ev);
        break;
      case EV.HEAL:
        onHeal(ev);
        break;
      default:
        break;
    }
  }

  // ---- input helpers ----
  function onWindowDown(e) {
    unlockAudio();
    if (screen !== 'game' || testMode || input.isLocked() || chat.isChatOpen()) return;
    const t = e.target;
    if (t instanceof Element && t.closest('button, input, a, textarea')) return;
    input.requestLock();
  }

  function throwCushion(eye, fwd) {
    session.sendThrow(
      { x: eye.x + fwd.x * 0.5, y: eye.y + fwd.y * 0.5, z: eye.z + fwd.z * 0.5 },
      fwd,
    );
  }

  // ---- frame ----
  function updateGame(dt, tSec) {
    const snap = session.getLatestSnapshot();
    const view = session.getView();
    // r2 matches the rounding of snap.time, so a snapshot from before the round never passes.
    if (snap && Array.isArray(snap.got) && snap.time > r2(gotSince)) {
      for (const idx of snap.got) gotSet.add(idx);
    }
    const uncollected = uncollectedPieces();
    const me = snap ? (snap.players.find((p) => p.id === localId) ?? null) : null;
    const alive = screen === 'game' && session.roundState === 'playing' && !localDead && (me ? me.alive : true);
    const canPlay = alive && (testMode || input.isLocked());
    const hiddenMe = alive && me?.hd === 1;
    // Dimension sync (the snapshot is the truth; events switch early, so ignore stale snapshots briefly).
    if (me && (me.dm === 1) !== dimLlosa && performance.now() > dimLockUntil) switchDim(me.dm === 1, me.x, me.z, me.yaw);
    const entsHere = view.ents.filter((e) => (e.d === 1) === dimLlosa);
    const playersHere = view.players.filter((p) => (p.dm === 1) === dimLlosa);
    const others = playersHere.filter((p) => p.id !== localId);

    // Flashlight: F toggles it while the player owns one.
    const hasTorch = alive && (me?.tl ?? 0) >= 1;
    if (!hasTorch) torchOn = false;
    else if (canPlay && input.consumePressed('KeyF')) torchOn = !torchOn;
    if (alive && canPlay && !hiddenMe && input.consumePressed('KeyR')) session.sendLaugh();
    rend.torch.intensity = hasTorch && torchOn && !hiddenMe && !dimLlosa ? 24 : 0;

    if (alive) {
      if (canPlay && !hiddenMe) {
        controller.update(dt, input);
        session.sendInput({
          x: controller.state.x,
          z: controller.state.z,
          yaw: controller.state.yaw,
          pitch: controller.state.pitch,
          run: controller.isRunning(),
          tl: torchOn ? 1 : 0,
        });
      } else {
        input.consumeMouseDelta();
      }
      if (dimLlosa) chase.update(dt, controller.state, camera, llosaWorld);
      else controller.applyToCamera(camera);
    } else {
      // Dead, between rounds, or the round is over: the spectator camera takes over.
      spectator.update(dt, input, others, camera);
    }

    const clicked = input.consumeClick();
    const pressE = input.consumePressed('KeyE');
    const pressF = input.consumePressed('KeyF');
    const heldItem = alive ? (me?.item ?? null) : null;

    if (!alive) {
      if (pressF) spectator.toggleFree();
      if (clicked && screen === 'game') spectator.cycle(others);
    }

    // Fanta buff expiry (checked every frame, whatever the screen).
    if (fantaEndsAt !== null && performance.now() >= fantaEndsAt) clearBuff();

    let prompt = null;
    if (canPlay && hiddenMe) {
      // Inside a locker: the only action is getting out.
      prompt = 'Pulsa E para salir';
      const mine = entsHere.find((x) => x.k === 'locker' && x.o === localId);
      if (mine && pressE) session.sendInteract(mine.id);
    } else if (canPlay && dimLlosa) {
      // La Llosa: no aiming, just the closest thing within reach.
      const c = controller.state;
      const near = (x, z, r) => Math.hypot(x - c.x, z - c.z) <= r;
      const info = llosaWorld.info;
      let t = null;
      if (near(info.lever.x, info.lever.z, 3.6)) t = { id: 'lever', prompt: LLOSA_PROMPTS.lever };
      else if (near(info.certificate.x, info.certificate.z, 3.4)) t = { id: 'cert', prompt: LLOSA_PROMPTS.cert };
      else {
        for (const e of entsHere) {
          if (e.s !== 'idle' || !near(e.x, e.z, 3)) continue;
          if (e.k === 'fuet') t = { id: e.id, prompt: 'Pulsa E para comer el fuet' };
          else if (e.k === 'pepinillos') t = { id: e.id, prompt: 'Pulsa E para coger los pepinillos radiactivos' };
          else if (e.k === 'rabbit') t = { id: e.id, prompt: 'Pulsa E' };
          if (t) break;
        }
      }
      prompt = t ? t.prompt : null;
      if (t && pressE) session.sendInteract(t.id);
    } else if (canPlay) {
      const eye = controller.getEye();
      const fwd = controller.getForward();
      const target = findInteractTarget({
        eye,
        forward: fwd,
        cables: chunks ? chunks.getLoadedCables() : [],
        dogs: entsHere,
        wallchars: entsHere.filter((e) => e.k === 'wallchar'),
        pieces: uncollected,
        rabbits: entsHere.filter((e) => e.k === 'rabbit' && e.s === 'idle'),
        vendings: entsHere.filter((e) => e.k === 'vending'),
        breads: entsHere.filter((e) => e.k === 'bread'),
        clocks: entsHere.filter((e) => e.k === 'clock' && e.s === 'idle'),
        radas: entsHere.filter((e) => e.k === 'rada'),
        monsters: entsHere.filter((e) => e.k === 'monster'),
        torches: entsHere.filter((e) => e.k === 'torch'),
        pickups: entsHere.filter((e) => e.k === 'fuet' || e.k === 'pepinillos'),
        lockers: entsHere.filter((e) => e.k === 'locker'),
        corpses: namedPlayers(others).filter((q) => q.alive === false),
        hasMonster: me?.mn === 1,
        points: me?.pt ?? 0,
        hp: me?.hp ?? CFG.MAX_HP,
        cfg: CFG,
      });
      prompt = target ? target.prompt : null;
      // Pieces use 'pc_<idx>' ids and wallchars use entity ids; the host accepts both.
      // Disabled targets (vending on cooldown, bread at full HP) send nothing.
      if (target && pressE && !target.disabled) session.sendInteract(target.id);
      if (clicked && heldItem === CUSHION) throwCushion(eye, fwd);
    }

    // World entities and effects.
    entityViews.sync(
      {
        players: namedPlayers(
          dimLlosa
            ? playersHere.map((p) => (p.id === localId && alive ? { ...p, x: controller.state.x, z: controller.state.z, yaw: controller.state.yaw } : p))
            : playersHere,
        ),
        ents: entsHere,
        projs: dimLlosa ? [] : view.projs,
        pieces: dimLlosa ? [] : uncollected,
        localId: dimLlosa ? null : localId,
      },
      camera,
      dt,
    );
    // Spectators (dead / between rounds) see much farther than players.
    const spectating = !alive && !dimLlosa;
    const far = spectating ? CFG.SPECTATOR_FOG_FAR : CFG.FOG_FAR;
    if (!dimLlosa) rend.ambient.intensity = spectating ? CFG.SPECTATOR_AMBIENT : CFG.AMBIENT;
    if (!dimLlosa && scene.fog && scene.fog.far !== far) {
      scene.fog.far = far;
      scene.fog.near = spectating ? CFG.SPECTATOR_FOG_NEAR : CFG.FOG_NEAR;
      camera.far = far + 60;
      camera.updateProjectionMatrix();
    }
    if (dimLlosa) {
      llosaR?.update(dt, tSec);
      minimap ??= createMinimap(document.body);
      minimap.setVisible(screen === 'game' && alive);
      if (llosaWorld) minimap.update(llosaWorld.info, controller.state.x, controller.state.z, camera.rotation.y);
    } else {
      minimap?.setVisible(false);
      chunks.update(camera.position.x, camera.position.z, dt, tSec, spectating ? CFG.SPECTATOR_RADIUS_CHUNKS : undefined);
    }
    effects.update(dt, camera);
    entityAudio.sync(entsHere, null, dt);
    const fwdCam = forwardFromYawPitch(camera.rotation.y, camera.rotation.x);
    audio.setListener(
      { x: camera.position.x, y: camera.position.y, z: camera.position.z },
      fwdCam,
    );

    // HUD.
    if (screen === 'game' || screen === 'over') {
      once('points', me?.pt ?? 0, (v) => hud.setPoints(v));
      const notices = [];
      if (alive && me) {
        if (me.dm !== 1 && me.lq >= 0) {
          notices.push({ text: `Instituto: ríete con R (${me.lq} s) o pierdes 10 de vida`, tone: me.lq <= 5 ? 'red' : 'info' });
        }
        if (me.pk > 0) notices.push({ text: `Pepinillos radiactivos: aguanta ${me.pk} s`, tone: 'green' });
        if (me.dm === 1) notices.push({ text: 'La Llosa: llega al Ayuntamiento y coge el certificado de prácticas' });
        const jau = entsHere.find((e) => e.k === 'jaume');
        if (jau) notices.push({ text: jau.s === 'wait' ? `Jaume sale en ${jau.w ?? 0} s…` : '¡Jaume te persigue! Corre', tone: 'red' });
      }
      hud.setNotices(notices);
      once('torch', hasTorch ? (torchOn ? 2 : 1) : 0, (v) => hud.setTorch(v));
      once('hp', me ? me.hp : CFG.MAX_HP, (v) => hud.setHealth(v, CFG.MAX_HP));
      once('item', heldItem, (v) => hud.setHeldItem(v));
      once('monster', alive && me?.mn === 1, (v) => hud.setMonster(v));
      once('hidden', hiddenMe, (v) => hud.setHidden(v));
      once('prompt', prompt, (v) => hud.setPrompt(v));
      once('cross', canPlay && !dimLlosa, (v) => hud.setCrosshair(v));
      once('pieces', gotSet.size, (n) => hud.setPieces(n, pieces.length));

      const list = namedPlayers(view.players).map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        hp: p.hp,
        alive: p.alive,
        isLocal: p.id === localId,
      }));
      once('players', JSON.stringify(list), () => hud.setPlayerList(list));

      if (screen === 'game' && roundStartedAt !== null) {
        const secs = Math.floor(Math.max(0, session.getHostNow() - roundStartedAt) / 1000);
        once('timer', secs, (s) => hud.setTimer(s * 1000));
      }
      if (clockEndsAt !== null) hud.setClockWarning(Math.max(0, clockEndsAt - performance.now()));
      updateRadar(snap, view);
      updatePieceRadar(snap, uncollected);

      const spectating =
        !alive && screen === 'game' && spectator.mode === 'follow' && spectator.targetId
          ? nameOf(spectator.targetId)
          : null;
      once('spectate', spectating, (v) => hud.setSpectating(v));
    }

    const buffSecs = fantaEndsAt === null ? null : Math.max(1, Math.ceil((fantaEndsAt - performance.now()) / 1000));
    once('buff', buffSecs, (v) => hud.setBuff(v ? `Fanta ⚡ ${v}s` : null));
  }

  // Radar bar: visible to everybody while anyone carries the rada. Each other alive player is a dot
  // in their colour; the bar maps bearing relative to where you look (centre = ahead, edges = behind).
  function updateRadar(snapNow, view) {
    const on = screen === 'game' && snapNow && Array.isArray(snapNow.rada) && snapNow.rada.length > 0 && controller;
    if (!on) {
      hud.setRadar(null);
      return;
    }
    const st = controller.state;
    const fx = -Math.sin(st.yaw);
    const fz = -Math.cos(st.yaw);
    const dots = [];
    for (const p of namedPlayers(view.players)) {
      if (p.id === localId || p.alive === false) continue;
      const dx = p.x - st.x;
      const dz = p.z - st.z;
      const ahead = dx * fx + dz * fz;
      const side = dx * -fz + dz * fx;
      dots.push({ id: p.id, pos: 0.5 + Math.atan2(side, ahead) / (2 * Math.PI), color: p.color, dist: Math.hypot(dx, dz) });
    }
    const holders = snapNow.rada.map((id) => nameOf(id)).join(', ');
    hud.setRadar({ dots, holders });
  }

  // Piece radar: white dots, one per missing piece within PIECE_RADAR_RANGE m, same bearing mapping.
  const PIECE_RADAR_RANGE = 180;
  function updatePieceRadar(snapNow, missing) {
    const on = screen === 'game' && snapNow && Array.isArray(snapNow.radap) && snapNow.radap.length > 0 && controller;
    if (!on) {
      hud.setPieceRadar(null);
      return;
    }
    const st = controller.state;
    const fx = -Math.sin(st.yaw);
    const fz = -Math.cos(st.yaw);
    const dots = [];
    for (const q of missing) {
      const dx = q.x - st.x;
      const dz = q.z - st.z;
      const dist = Math.hypot(dx, dz);
      if (dist > PIECE_RADAR_RANGE) continue;
      const ahead = dx * fx + dz * fz;
      const side = dx * -fz + dz * fx;
      dots.push({ id: q.id, pos: 0.5 + Math.atan2(side, ahead) / (2 * Math.PI), color: '#ffffff', dist });
    }
    hud.setPieceRadar({ dots, holders: snapNow.radap.map((id) => nameOf(id)).join(', ') });
  }

  function frame(now) {
    if (disposed) return;
    requestAnimationFrame(frame);
    const dt = clamp((now - last) / 1000, 0, MAX_FRAME_DT);
    last = now;
    if (world && controller) updateGame(dt, now / 1000);
    rend.render();
  }

  function onClosed() {
    if (disposed) return;
    screen = 'disc';
    overlays.showClickToPlay(false);
    // Closing the chat re-enables input; the disconnected screen stays up.
    chat.setChatAvailable(false);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    overlays.showDisconnected(
      isHost ? 'Se ha perdido la conexión.' : 'El anfitrión se ha desconectado',
      onBack,
    );
  }

  // ---- debug hook (window.__jambo.debug, plan §4) ----
  function installDebug() {
    hook.debug = {
      // Host only: spawns an entity. Without x,z it spawns in front of the player (3 m, bread
      // 2 m), except wallchar and vending, which go on a wall near the player.
      spawn(kind, x, z) {
        if (!hostSim || !controller) return null;
        const extra = {};
        if (kind === 'foot' || kind === 'preacher' || kind === 'vale') extra.targetPid = localId;
        if (kind === 'bond') extra.ownerPid = localId;
        if (kind === 'wallchar' || kind === 'vending' || kind === 'locker') {
          if (x === undefined || z === undefined) {
            const spot = world.findWallSpot(Math.random, controller.state.x, controller.state.z, 2, 10);
            if (!spot) return null;
            ({ x, z } = spot);
            extra.nx = spot.nx;
            extra.nz = spot.nz;
          } else {
            extra.nx = 0;
            extra.nz = 1;
          }
        }
        if (x === undefined || z === undefined) {
          const eye = controller.getEye();
          const f = controller.getForward();
          const h = Math.hypot(f.x, f.z) || 1;
          const dist = kind === 'bread' ? 2 : 3;
          x = eye.x + (f.x / h) * dist;
          z = eye.z + (f.z / h) * dist;
        }
        const ent = hostSim.debugSpawn(kind, x, z, extra);
        // Clocks face the player, like the director's spawns.
        if (ent && kind === 'clock') ent.ry = Math.atan2(controller.state.x - x, controller.state.z - z);
        return ent ? ent.id : null;
      },
      // Host only: the local player collects every piece (the host emits win on its next step).
      collectAll() {
        if (hostSim) hostSim.debugCollectAll(localId);
      },
      // Host only: collects one piece by index, like a pickup.
      collect(idx) {
        const p = hostSim?.players.get(localId);
        if (p) hostSim._collectPiece(p, idx);
      },
      // Host only: the nutella foot hits the local player.
      nutella() {
        if (hostSim) hostSim.debugNutella(localId);
      },
      // Pieces with their collected flag, as this client sees them.
      pieces() {
        return pieces.map((p) => ({
          idx: p.idx,
          id: p.id,
          key: p.key,
          name: p.name,
          x: p.x,
          z: p.z,
          collected: gotSet.has(p.idx),
        }));
      },
      giveItem(item = CUSHION) {
        if (hostSim) hostSim.debugGiveItem(localId, item);
      },
      // Host only: applies the fanta buff to the local player (same as a machine).
      fanta() {
        if (hostSim) hostSim.debugBuff(localId);
      },
      damage(n) {
        if (hostSim) hostSim.debugDamage(localId, n);
      },
      // On the host this also moves the sim player. On clients it only moves the local
      // view, and the host will reject the jump with setPos.
      teleport(x, z) {
        if (hostSim) {
          const p = hostSim.players.get(localId);
          if (p) {
            p.x = x;
            p.z = z;
            p.lastPos = { x, z, t: hostSim.now() };
          }
        }
        controller?.teleport(x, z, controller.state.yaw);
      },
      lookAt(x, y, z) {
        if (!controller) return;
        const e = controller.getEye();
        const dx = x - e.x;
        const dy = y - e.y;
        const dz = z - e.z;
        const h = Math.hypot(dx, dz);
        controller.state.yaw = Math.atan2(-dx, -dz);
        controller.state.pitch = clamp(Math.atan2(dy, h), -CFG.PITCH_LIMIT, CFG.PITCH_LIMIT);
      },
    };
  }

  // ---- lifecycle ----
  function start() {
    hud.initHud();
    installDebug();
    hook.session = session;
    hook.localId = localId;
    hook.sim = hostSim;
    hook.mode = mode;
    hook.test = testMode;

    session.onEvent(onEvent);
    session.onClose(onClosed);
    input.onLockChange(() => refreshPause());
    window.addEventListener('mousedown', onWindowDown);

    chat.initChat({ onSend: (text) => session.sendChat(text), onOpenChange: onChatOpenChange });
    chat.setChatAvailable(true);

    addRoster(welcome?.players);
    gotSet = new Set(welcome?.got ?? []);
    gotSince = welcome?.state === 'playing' ? welcome.startedAt : -Infinity;

    if (welcome?.state === 'playing') {
      // Late join: spawn alive, with the decals and poops from the welcome.
      beginRound(welcome.seed, welcome.startedAt, welcome.spawn ?? null);
      effects.setDecals(welcome.decals ?? []);
      effects.setPoops(welcome.poops ?? []);
    } else if (mode === 'solo') {
      // Solo has no lobby: the local host starts the round right away.
      screen = 'lobby';
      session.sendStart();
    } else {
      // Lobby, or a late join to a round that is already 'over' or 'won': a client has no
      // way to start or restart, so the lobby shows its "Esperando al anfitrión" state
      // (roster included) until the host's next roundStart. The host is never a late joiner.
      showLobbyScreen();
    }

    last = performance.now();
    requestAnimationFrame(frame);
  }

  function stop() {
    disposed = true;
    window.removeEventListener('mousedown', onWindowDown);
    input.dispose();
  }

  return { start, stop };
}
