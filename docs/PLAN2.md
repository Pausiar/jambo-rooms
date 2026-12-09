# Jambo Rooms: plan 2 (feature batch)

This plan builds on the working game (commit `d00f972`). It was written after reading the current `src/`, and file and function names match the code as it is today. Every decision below is final.

## Conventions

The `docs/PLAN.md` conventions still apply:
- 1 unit = 1 m, with y up. The floor is y=0, `WALL_H`=3, and the eye is at 1.6.
- Yaw 0 looks toward -Z. `forward=(-sin yaw, ·, -cos yaw)`. A remote avatar uses `root.rotation.y = yaw`, so **avatars face local -Z**.
- Entity `ry` follows the existing sim convention. For billboards that do not face the camera (wallchar), `rotation.y = atan2(nx, nz)` makes the plane's local +Z point along the wall normal.
- Plain ES modules with `.js` extensions on every import. Sim, world, protocol and interaction code stays pure and runs in Node.
- **All UI text is in Spanish.** Floats on the wire go through `r2`. Ids are strings.
- **Workers edit only the files they own and never make git commits.** If a worker needs a change in a file it does not own, it records a TODO in its handoff.
- Assets are loaded with `${import.meta.env.BASE_URL}assets/...`, never a leading `/assets`, because GitHub Pages serves under `/jambo-rooms/`. `audioManager` already resolves `/assets/sfx/` against BASE_URL.
- Each task's acceptance includes: `npm test` passes, `npm run build` passes, and only owned files were touched.

### Asset facts

Every image except `dog.png`, `piece-pig.png` and `piece-tajo.png` is RGB with no alpha, so they render as rectangular "photo as is" images.

| Asset | Size | Aspect |
|---|---|---|
| bond007.png | 750x500 | 1.5 |
| nutella-foot.webp | 1024² | 1.0 |
| wall-whatsapp.webp | 1469x1071 | 1.37 |
| piece-tajo | – | 3.4 |
| piece-flume | – | 1.28 |
| piece-pig | – | 2.3 |

Because the piece aspects vary this much, pieces use a **fitted** billboard: the image is scaled to fit a max-width × max-height box.

---

## (a) Contract changes: Phase 0, one worker

### A.1 `src/config.js`

Changed keys:
- `CLOCK.KILL_RADIUS: 30` (was 50).
- `CLOCK.VIEW_MAX_DIST: 25` (was 40). The clock can only trigger inside the kill radius, so escaping always takes at least 5 m and at most about 25 m (about 3.6 s at RUN_SPEED 7 against a 5 s countdown). `SPAWN_MIN/MAX` stay at 18/40; the clock spawns behind the player, so the player has to turn around and come closer before it can trigger.
- `CHASER.HIT_RADIUS: 0.7` and `CHASER.HIT_HEIGHT: 2.8` are added inside `CHASER`. They are the cushion hit cylinder; the billboard is 2.8 m tall and about 1.45 m wide.
- `SFX: ['clock','helicopter','godzilla','bark_fart','explosion','hum','whatsapp','shot','nutella']`

New top-level keys:
```js
CHAT:{ MAX_LEN:120, MIN_INTERVAL_MS:1000, LOG_MAX:8, LINE_MS:10000 },
PIECES:{ RING_MIN:25, RING_MAX:220, JITTER:10, MIN_SEP:20, PICKUP_RADIUS:1.5,
         FIT_W:1.2, FIT_H:1.0, BASE_Y:0.5, SALT:0x51ece5,
         LIST:[ {key:'hadoop',name:'Hadoop',img:'piece-hadoop.png'}, {key:'flink',name:'Flink',img:'piece-flink.png'},
                {key:'hive',name:'Hive',img:'piece-hive.png'},       {key:'hbase',name:'HBase',img:'piece-hbase.png'},
                {key:'pig',name:'Pig',img:'piece-pig.png'},          {key:'chukwa',name:'Chukwa',img:'piece-chukwa.png'},
                {key:'tajo',name:'Tajo',img:'piece-tajo.png'},       {key:'mahout',name:'Mahout',img:'piece-mahout.png'},
                {key:'tez',name:'Tez',img:'piece-tez.png'},          {key:'flume',name:'Flume',img:'piece-flume.webp'} ] },
FOOT:{ FIRST_MS:30000, INTERVAL_MS:30000, RETRY_MS:2000, SPAWN_MIN:25, SPAWN_MAX:35, SPEED:6.0, RADIUS:0.35,
       TOUCH_DIST:0.9, LIFETIME_MS:40000, LEAVE_MS:600, OVERLAY_MS:10000, REPATH_MS:500, PATH_MAX_NODES:3000, HEIGHT:1.6 },
WALLCHAR:{ MAX:2, CHECK_MS:15000, SPAWN_CHANCE:0.6, SPAWN_MIN:8, SPAWN_MAX:30, AVOID_R:20, DESPAWN_DIST:90,
           USED_MS:800, HEIGHT:2.0, BOTTOM_Y:0.5, INTERACT_SLACK:1.5 },
BOND:{ FOLLOW_DIST:2.5, SIDE:0.9, SPEED:7.5, RADIUS:0.3, TELEPORT_DIST:25, RANGE:30, LOS_Y:1.5,
       SHOT_INTERVAL_MS:260, KILL_MS:800, LIFETIME_MS:120000, LEAVE_MS:500, REPATH_MS:500, PATH_MAX_NODES:1500,
       FIT_W:2.4, FIT_H:1.9 },
```
The piece count is `PIECES.LIST.length` (10).

### A.2 `src/net/protocol.js` (additions)

```js
MSG.CHAT = 'chat'                                   // client -> host
EV.CHAT='chat'; EV.ENT_DEATH='entDeath'; EV.PIECE_COLLECTED='pieceCollected'; EV.WIN='win';
EV.NUTELLA_HIT='nutellaHit'; EV.SHOT='shot'; EV.BOND_SPAWNED='bondSpawned';
export function sanitizeChat(text, max = CFG.CHAT.MAX_LEN) -> string
export const buildChat = (text) => ({ t: MSG.CHAT, text: sanitizeChat(text) });
```

`sanitizeChat` (imports CFG):
1. `String(text ?? '')`.
2. Replace `[\u0000-\u001f\u007f-\u009f​-‏  ‪-‮]` with a space.
3. Collapse `\s+` into a single space, then trim.
4. `Array.from(s).slice(0,max).join('')`, so the string is cut on code points.
5. Trim again.

It may return `''`. HTML is **not** escaped; the UI must render with `textContent`.

`validateClientMsg`: `case MSG.CHAT: return typeof msg.text === 'string' && msg.text.length <= 1000;`

**Client → Host:**

| t | Fields |
|---|---|
| `chat` | `text` (string; the host re-sanitizes it; an empty result is dropped) |

The existing `interact.target` also accepts `'pc_<idx>'` (a piece) and a wallchar entity id.

**Events.** "→pid" marks targeted events; the rest are broadcast.

| e | Fields |
|---|---|
| `chat` | `pid, name, color, text`. Works in every state (lobby, playing, over, won), and dead players can chat. |
| `entDeath` | `id, k, x, y, z, cause:'cushion'\|'bond', by:pid\|null, byName:string\|null`. Currently only for `k==='chaser'`. |
| `pieceCollected` | `idx, pid, name, got, total` |
| `win` | `timeMs, collected:[{idx, pid, name}]`, in collection order. |
| `nutellaHit` →pid | `pid` |
| `shot` | `id` (bond ent id), `x, y, z` (muzzle), `tx, ty, tz` (target) |
| `bondSpawned` | `id, pid` |
| `gameOver` (changed) | `survivalMs, got` (pieces collected) |

**Snapshot and welcome:**
- `snap` gains `got: number[]`, the collected piece indexes.
- `welcome` gains `got: number[]`.
- Entity kinds in `snap.ents[].k`: existing `clock|chaser|ink|dog`, plus:
  - `foot`, with `s ∈ walk|leave`;
  - `wallchar`, with `s ∈ idle|used` and `ry` = wall-facing yaw;
  - `bond`, with `s ∈ follow|shoot|leave` plus an extra field **`o`** (owner pid).
- Pieces are **not** entities. Every peer computes their positions from the seed with `computePieces`; `got` carries the collected state.

**Round state:** `'lobby'|'playing'|'over'|'won'`. `restart` is accepted when the state is `over` **or** `won`.

### A.3 Stubs (exact exports, so Phase 1 workers can import)

These stubs have no-op bodies. `npm test` and `npm run build` must pass with them in place.
- `src/world/pieces.js`: `export function computePieces(world, cfg = CFG) { return []; }`
- `src/sim/entities/steer.js`: `export function steerToward(ent, tx, tz, dt, ctx, opts) { return false; }`
- `src/sim/entities/nutellaFoot.js`: `KIND='foot'`, `create`, `update` (returns true), `toSnap`, `onInteract`.
- `src/sim/entities/wallChar.js`: `KIND='wallchar'`, `create`, `update`, `toSnap`, `onInteract`.
- `src/sim/entities/bond.js`: `KIND='bond'`, `create`, `update`, `toSnap`, `onInteract`, plus `dismiss(ent)`.
- `src/ui/chat.js`: the exports listed in B.8 (no-ops).
- `src/world/mapgen.js`: add `findWallSpot` returning `null` to the returned world object. This is the only P0 edit to mapgen; W1 replaces it.

### A.4 Other Phase 0 items
- **README:**
  - Add "Objetivo" (find the 10 pieces), "Controles" (Enter chat, E interactuar/recoger), "Personajes" (Pie de Nutella, Wall WhatsApp y 007), and the sfx list (`whatsapp.mp3` exists; `shot`/`nutella` are synthesized).
  - Add a deploy note: new assets go under `public/assets/` and are referenced with `import.meta.env.BASE_URL`; nothing else changes in `pages.yml`.
- **Tests:** add `tests/unit/protocol.test.js` covering `sanitizeChat` and `validateClientMsg` for chat:
  - trim and collapse whitespace;
  - control chars removed;
  - a 200-character string gives 120;
  - emoji are not split;
  - `'<b>x</b>'` is kept verbatim (no escaping, since rendering uses textContent);
  - a non-string or a string of more than 1000 chars is rejected.

**P0 acceptance:**
- `npm test` passes. The clock tests that hard-code 45/51 m will now fail, so P0 **temporarily marks those 2 tests `test.skip`** in `tests/unit/clockChaser.test.js`; W2 restores them.
- `npm run build` passes.

---

## (b) Module interfaces

### B.1 `world/mapgen.js` (W1)

`findWallSpot(rng, cx, cz, minD, maxD, opts={tries:60, avoid:[]}) -> {x, z, nx, nz, gx, gz} | null`

**Search.** Pick a random angle and distance and snap to the cell (gx,gz). Pick a random axis normal n from (±1,0),(0,±1); try all four, starting at a random index. Accept when:
- (gx,gz) is open;
- the solid wall cell (sgx,sgz) = (gx-nx, gz-nz) is solid;
- the cell (gx+nx, gz+nz) is open (there is a corridor in front);
- both wall cells along the tangent t = (nz, nx) are solid: (sgx±tx, sgz±tz). The wall is then at least 6 m wide and the 2.74 m image fits;
- the center distance is in [minD, maxD];
- it is not within `a.r` of any `avoid` entry.

**Return value:**
- `x = cellCenter(gx) - nx*(CELL/2) + nx*0.03` and `z` likewise; this point sits on the wall face.
- `n` points from the wall into the open cell.

### B.2 `world/pieces.js` (W1)

`computePieces(world, cfg=CFG) -> [{idx, id:'pc_'+idx, key, name, img, x, z}]` (length = `LIST.length`). It is pure and deterministic for `world.seed`, and does no DOM work.

1. **Reachability grid.** Set `R = ceil((RING_MAX+JITTER)/CELL)+4`. BFS with 4-neighbour moves from the open cell nearest (0,0) over |gx|,|gz| ≤ R, using `world.isSolidCell`, into a `Uint8Array` of size (2R+1)². This is about 58k cells and takes about 30 ms or less.
2. **Placement order.** `rng = mulberry32((world.seed ^ PIECES.SALT) >>> 0)`. `sectors` = a Fisher-Yates shuffle of 0..N-1 using rng.
3. **Each piece.** For i in 0..N-1: `base = RING_MIN + (RING_MAX-RING_MIN)*i/(N-1)`. Up to 80 tries:
   - `ang = (sectors[i] + 0.15 + 0.7*rng()) * 2π/N`
   - `d = clamp(base + (rng()*2-1)*JITTER, RING_MIN, RING_MAX)`
   - snap to the cell;
   - require that the cell is reachable in the grid, its 4 neighbours are open, and it is at least MIN_SEP from earlier pieces.
4. **Fallback.** If all tries fail, scan rings of increasing Chebyshev radius (≤ 25 cells) around the target cell for the first reachable cell with open neighbours, ignoring MIN_SEP.
5. **Output.** `x,z` = cell center. The list is ordered by idx; `LIST[i]` gives key, name and img.

### B.3 `sim/entities/steer.js` (W2)

`steerToward(ent, tx, tz, dt, ctx, {speed, radius, repathMs, maxNodes, straightDist=25, losY=1}) -> boolean moved`

It copies the chaser's logic:
- Use straight movement if there is LOS and the target is within straightDist.
- Otherwise run `findPath` every `repathMs`, stored on `ent._path`/`ent._repathT`, and pop waypoints within 0.5 m.
- Move with `world.moveCircle`.
- Set `ent.ry = atan2(-ux, -uz)`.

chaser.js is **not** modified.

### B.4 Entity modules (W2)

All of them follow the existing contract: `create(id, params, ctx)`, `update(ent, dt, ctx) -> bool`, `toSnap`, `onInteract`. Ages are accumulated from dt.

**`nutellaFoot.js` (KIND `'foot'`)**
- `params {x, z, targetPid}`. Fields: `s:'walk'`, `age`, `leaveT`, `hit:false`.
- **walk:**
  - If the target is missing or dead, or `age > LIFETIME_MS`, go to `leave`.
  - Otherwise call `steerToward(target)` with the FOOT speed and radius.
  - If `dist2D < TOUCH_DIST`, then:
    - `ctx.emit({e:'nutellaHit', pid}, pid)`;
    - `ctx.emit({e:'sfx', name:'nutella', x, y:1, z})`;
    - set `hit=true` and switch to `leave`.
- **leave:** after LEAVE_MS, return false.
- The foot only touches its target, and it is never lethal.

**`wallChar.js` (KIND `'wallchar'`)**
- `params {x, z, nx, nz}` gives `ry = atan2(nx, nz)`. Fields: `s:'idle'`, `usedT`.
- **update:**
  - In `used`, `usedT += ms` and return `usedT < USED_MS`.
  - In `idle`, return false when every alive player is farther than DESPAWN_DIST.
- **`onInteract(ent, pid, ctx) -> bool`:**
  1. Return false if `s !== 'idle'`.
  2. Return false if the player is missing or dead.
  3. Return false if `ctx.entsOfKind('bond').some(b => b.owner === pid && b.s !== 'leave')` (one 007 per player; the character stays idle).
  4. Otherwise:
     - set `s = 'used'`;
     - `ctx.emit({e:'sfx', name:'whatsapp', x, y:1.5, z})`;
     - find a spot with `ctx.world.findSpawnPoint(ctx.rng, p.x, p.z, 1.5, 4)`, falling back to the player position;
     - `ctx.spawnEntity('bond', {x, z, ownerPid: pid})`;
     - `ctx.emit({e:'bondSpawned', id: bond.id, pid})`;
     - return true.
- `toSnap`: `{id, k, x, y:0, z, ry, s}`.

**`bond.js` (KIND `'bond'`)**
- `params {x, z, ownerPid}`. Fields: `owner`, `s:'follow'`, `age`, `leaveT`, `aim:{id, t, shotT}|null`.
- **update:**
  1. **leave:** `leaveT += ms`, and return `leaveT < LEAVE_MS`.
  2. If the owner is missing or dead, or `age > LIFETIME_MS`, call `dismiss(ent)`.
  3. **Teleport.** If `dist(owner) > TELEPORT_DIST`, move to `findSpawnPoint(rng, owner, 1.5, 4)` or the owner position, and clear `_path`.
  4. **Combat:**
     - The target is the nearest `chaser` ent (s !== 'leave') within RANGE that has `world.lineOfSight(x, LOS_Y, z, c.x, LOS_Y, c.z)`.
     - If there is a target: `s = 'shoot'`, face it, and keep `aim` (reset it if the target id changed).
     - Each time `shotT` reaches 0, emit `{e:'shot', id, x, y:1.4, z, tx:c.x, ty:1.4, tz:c.z}` (r2 values) and set `shotT = SHOT_INTERVAL_MS`. The first shot is immediate.
     - When `aim.t >= KILL_MS`, call `ctx.killEntity(c.id, {cause:'bond', by: owner})`.
     - With no target (lost LOS or out of range), clear `aim` and set `s = 'follow'`.
  5. **follow:**
     - The goal point is the owner position plus `-fwd(owner.yaw)*FOLLOW_DIST + right*SIDE`, where `right = (cos yaw, -sin yaw)`.
     - If the bond is more than 0.4 m from the goal, call `steerToward(goal)` with the BOND speed. Otherwise face the owner's yaw.
- `dismiss(ent)`: if not already leaving, set `s = 'leave'`, `leaveT = 0`, `aim = null`.
- `toSnap`: `{id, k, x, y:0, z, ry, s, o: owner}`.

**ctx requirement (provided by hostSim, B.5):** `ctx.killEntity(id, {cause, by}) -> bool`. Test fakes provide it.

### B.5 `sim/hostSim.js` (W3)

- **Registry:** `{clock, chaser, ink, dog, foot: footMod, wallchar: wallMod, bond: bondMod, ...entityModules}`.
- **Pieces state:**
  - `this.pieces = computePieces(this.world, cfg)` in the constructor and in `_setSeed`.
  - `this.collected = new Map()` (idx → `{pid, name, at}`), cleared in `startRound`.
  - Tests may assign `sim.pieces` directly after `startRound`.
- **ctx additions:**
  - `killEntity(id, opts)` calls `sim.killEntity(id, opts)`;
  - `getEnt(id)`;
  - `state` getter.
- **`killEntity(id, {cause, by=null}) -> bool`:**
  - Remove via `_removeEnt`.
  - Emit `{e:'entDeath', id, k, x:r2, y:0, z:r2, cause, by, byName: players.get(by)?.name ?? null}`.
  - If `k==='chaser'`, call `modules.bond.dismiss(b)` for every bond ent (the 007 disappears whether a cushion or a 007 killed the chaser).
  - Return true.
- **`step`:**
  - In the ent loop, `if (!this.ents.has(ent.id)) continue;`, since an ent may be killed mid-loop.
  - After `proj.step`: `_autoPickup()`. For each alive player and each uncollected piece with `dist2D ≤ PICKUP_RADIUS`, call `_collectPiece(p, idx)`.
  - Then, if `pieces.length > 0 && collected.size >= pieces.length`: set `state='won'` and emit `{e:'win', timeMs: round(now-startedAt), collected:[...]}`, then return.
  - Then the all-dead check, which now emits `{e:'gameOver', survivalMs, got: collected.size}`.
- **`_collectPiece(p, idx)`:** if the index is valid and not yet collected:
  - store it;
  - emit `{e:'pieceCollected', idx, pid, name: p.name, got, total}`.

  The win check happens in `step`. `_collectPiece` is also called from interact, so the win fires on the next step.
- **`handleMessage`:**
  - `MSG.CHAT`: `_onChat(p, msg.text)`, in any state.
  - `RESTART`: allowed if `state === 'over' || state === 'won'`.
- **`_onChat(p, text)`:**
  - `t = sanitizeChat(text)`; return if it is empty.
  - Return if `now - p.lastChatAt < CHAT.MIN_INTERVAL_MS`.
  - Set `p.lastChatAt = now` (the PlayerState gets `lastChatAt: -Infinity`).
  - Emit `{e:'chat', pid, name, color, text: t}`.
- **`_onInteract`:**
  - Prefix `'pc_'`: `idx = Number(rest)`; check the range `≤ INTERACT_RANGE+1`, then `_collectPiece`.
  - An entity of kind `wallchar`:
    - range `≤ INTERACT_RANGE + WALLCHAR.INTERACT_SLACK`;
    - interact cooldown as for the dog, with `p.lastInteractAt`;
    - `modules.wallchar.onInteract(ent, pid, ctx)`;
    - `p.combo = {target: ent.id, count: 1}`.
  - The dog path is unchanged.
- **`buildSnapshot`** adds `got: [...this.collected.keys()]`. **`buildWelcome`** adds `got`.
- **Debug:**
  - `debugSpawn(kind, x, z, extra={})` calls `spawnEntity(kind, {x, z, ry: 0, ...extra})`.
  - `debugCollectAll(pid)` calls `_collectPiece` for every remaining piece.
  - `debugNutella(pid)` emits `nutellaHit` to pid.

### B.6 `sim/director.js` (W3)

Add to `reset`: `footNextAt = FOOT.FIRST_MS`, `footActive = false`, `wallAcc = 0`.

**Foot cycle (each update):**
```
feet = entsOfKind('foot')
if (feet.length) footActive = true
else {
  if (footActive) { footActive = false; footNextAt = elapsed + INTERVAL_MS }
  if (elapsed >= footNextAt) spawnFoot() ? footActive = true : footNextAt = elapsed + RETRY_MS
}
```
`spawnFoot`:
- pick a random alive player p;
- `findSpawnPoint(rng, p, SPAWN_MIN, SPAWN_MAX)`;
- `spawnEntity('foot', {x, z, ry: faceYaw, targetPid: p.id})`.

**Wallchar:**
- Every CHECK_MS: if the count is below MAX and `rng() < SPAWN_CHANCE`, pick a random alive player.
- Call `world.findWallSpot?.(rng, p.x, p.z, SPAWN_MIN, SPAWN_MAX, {avoid: existing wallchars r=AVOID_R})`.
- `spawnEntity('wallchar', spot)`.

### B.7 `sim/projectiles.js` (W3)

In `resolveSegment`, for `proj.kind === 'cushion'` only:
- Also test every `ctx.entsOfKind('chaser')` with `s !== 'leave'`, using `segmentPlayerEntry(..., c.x, c.z, CHASER.HIT_RADIUS, CHASER.HIT_HEIGHT)`. The nearest t wins.
- `best.chaser = c`, and the explosion point is `o + d*s`.

`explode(x, z, ownerId)`:
- the existing player AoE, plus
- for each chaser with `dist2D ≤ AOE_RADIUS + CHASER.HIT_RADIUS`: `ctx.killEntity(c.id, {cause:'cushion', by: ownerId})`.

The `explosion` event is still emitted first. Pens ignore chasers.

### B.8 `ui/chat.js` (W5, new)

```js
initChat({ onSend(text), onOpenChange(open:boolean) })
setChatAvailable(b)  // when false, Enter does nothing (menu before a session)
openChat(); closeChat(); isChatOpen() -> bool
addChatMessage({ name, color, text })
```

**DOM:**
- `#jr-chat`: the log, left side at `bottom: 64px`, above `#jr-health` (`left: 20px`, width 380px).
- `#jr-chat-input`: `<input maxlength=120>`, hidden until open.
- Each line is `<div class="jr-chat-line"><span class="jr-chat-name" style="color:…">name</span>: <span>text</span></div>`, built with **`textContent` only**.
- Keep at most `LOG_MAX` lines. Each line fades after `LINE_MS`. While the chat is open, every line is shown at full opacity.
- `#jr-chat` is visible in the lobby too (the z-index sits above the lobby panel's bottom-left area; the log uses `pointer-events:none`).

**Keys:** chat.js adds its own `window` keydown listener.
- `Enter` while closed, with `available`, and when `document.activeElement` is not an INPUT/TEXTAREA/BUTTON: `preventDefault`, then `openChat()`.
- In the input:
  - `Enter`: send `sanitizeChat(value)` if it is non-empty, then close.
  - `Escape`: close without sending.
  - Both call `stopPropagation()`.
- On open, focus the input and call `onOpenChange(true)`. On close, blur and clear the input, then call `onOpenChange(false)`.

### B.9 `ui/hud.js`, `ui/overlays.js`, `ui/styles.css` (W5)

**hud.js:**
- `setClockWarning`: the text uses `CFG.CLOCK.KILL_RADIUS` (import CFG): `¡EL RELOJ TE HA VISTO! Aléjate ${R} m — 3.2`.
- New `setPieces(got, total)`: `#jr-pieces`, top-center under the timer, text `Piezas: n/10`. It pulses briefly when n increases.
- `feed` is unchanged.

**overlays.js:**
- `showNutella(ms)`: canvas `#jr-nutella`. It is drawn like `showInk`, but uses brown blobs (`#4a2a12`, `#6b3a1a` with glossy lighter highlights) and covers about 70–85% of the screen with larger blobs. Opacity fades linearly over ms, and a repeat call refreshes it. It is separate from the ink canvas; both can show at once.
- `showVictory({timeMs, pieces:[{name, by}], isHost, onRestart})`: screen `#jr-win` with the title `¡VICTORIA!`, `Habéis reunido las 10 piezas en mm:ss`, and a list `Hadoop — por Ana`. It has button `#jr-win-restart` with text `Nueva partida` (host) or `Esperando al anfitrión…`. `hideVictory()` hides it.
- `showGameOver({survivalMs, got, total, isHost, onRestart})`: adds the line `Piezas: got/total` when `got` is given. The title stays `FIN DE LA RONDA`, and the existing ids are unchanged.
- The pause hint text adds ` · Enter chat`.

**styles.css:** add styles for chat, pieces, nutella (z-index like `.jr-ink`) and victory (reuse `.jr-screen`/`.jr-panel`).

### B.10 `game/interaction.js` (W6)

Signature: `findInteractTarget({eye, forward, cables=[], dogs=[], wallchars=[], pieces=[], cfg})`. It is backwards compatible.

| Candidate | Point | Filter | Prompt |
|---|---|---|---|
| wallchars | `(x, BOTTOM_Y + HEIGHT/2, z)` | k==='wallchar' and s==='idle'; max distance `INTERACT_RANGE + RANGE_SLACK + 0.5` | `'Pulsa E para interactuar'` |
| pieces `[{id, x, z}]` | `(x, BASE_Y + 0.5, z)` | – | `'Pulsa E para recoger'` |

Returned kinds are `'cable'|'dog'|'wallchar'|'piece'`.

### B.11 `net/clientSession.js` (W6)

- Add `sendChat(text)`, which sends `buildChat(text)` only if the sanitized text is non-empty.
- `onEv`: `EV.WIN` sets `roundState = 'won'`.
- `welcome` passes `got` through unchanged.
- `getView` is unchanged; clientGame reads `got` from `getLatestSnapshot()`.

### B.12 `audio/synth.js` (W6)

Three new recipes:

| Name | Recipe |
|---|---|
| `whatsapp` | Two quick sine "pops": 0.06 s at 1250 Hz, gap 0.07 s, then 0.08 s at 1650 Hz; fast attack, exp decay; 0.35 s total. |
| `shot` | 0.35 s: white noise burst through a highpass at 800 Hz with decay τ=0.04, plus a 90 Hz sine thump (decay 0.08) and slight waveshaper clipping. |
| `nutella` | 0.6 s: lowpassed noise at 600→200 Hz with a wet "splat" envelope, plus a 140→60 Hz sine glide. |

`audioManager` needs no change because the names come from `CFG.SFX`.

### B.13 `render/models.js`, `render/effects.js`, `render/entityViews.js` (W4)

**models.js:**
- `buildPlayerAvatar(colorHex)`: a Group with the origin at the feet, **facing -Z**. `userData.parts = {torso, head, armL, armR, legL, legR}`.
  - Legs: box 0.16×0.8×0.18. The geometry is translated (0,-0.4,0) so the pivot is at the hip y=0.85, at x=±0.11. Material dark `0x2b2b3a`.
  - Torso: box 0.46×0.62×0.26 at y=1.16, in the player color.
  - Arms: box 0.12×0.62×0.14, pivot at the shoulder y=1.45, x=±0.30, geometry translated (0,-0.31,0), in the player color.
  - Head: box 0.3³ at y=1.65, skin `0xf1c9a5`.
  - Face: plane 0.26², a child of the head at z=-0.151 with rotation.y=π, using a canvas face texture (eyes and mouth) cached at module level.
- Sharing: geometries and the skin, legs and face materials are module-level singletons, and colour materials are cached per colour. All of them are flagged `userData.shared = true`. That gives 8 meshes per avatar.
- `animateAvatar(avatar, speed, dt, timeSec)`:
  - `amp = clamp(speed/RUN_SPEED, 0, 1) * 0.7`; `phase += dt*speed*2.4` (stored in `userData`).
  - Legs: `rotation.x = ±sin(phase)*amp`. Arms are opposite, with `0.8*amp`.
  - When `speed < 0.3`, ease the limbs back to 0, and breathe with `torso.scale.y = 1 + 0.02*sin(timeSec*2.2)` and the head y following it.
- `buildFittedBillboard(tex, maxW, maxH)`: like `buildBillboard`, but on aspect it sets `h = min(maxH, maxW/aspect)` and `w = h*aspect`. It is bottom-centred and uses `side: DoubleSide`.

**effects.js:**
- `tracer(x,y,z, tx,ty,tz)`: a `THREE.Line` with a yellow `0xffe08a` LineBasicMaterial (transparent), fading over 120 ms, plus a 0.25 m additive muzzle-flash sprite at the origin for 60 ms. It is disposed when done and included in `clearAll`.

**entityViews.js:**
- `disposeTree` must **skip any geometry, material or texture whose `userData.shared` is true**. This is required now that avatars share geometry.
- **IMG** adds `foot`, `wallchar`, `bond`, plus `piece:<key>` → `${BASE_URL}assets/img/<img>`.

| Kind | View |
|---|---|
| `foot` | Billboard `FOOT.HEIGHT`, camera-facing. Waddle: `mesh.rotation.z = 0.12*sin(age*TAU*2)` and a vertical bob. In `leave`, fade the opacity over LEAVE_MS. |
| `wallchar` | `buildFittedBillboard(tex, 2.8, WALLCHAR.HEIGHT)` with `mesh.position.y = BOTTOM_Y`. `root.rotation.y = e.ry` (**no camera facing**). In `used`, fade the opacity over USED_MS. |
| `bond` | `buildFittedBillboard(tex, BOND.FIT_W, BOND.FIT_H)`, camera-facing, slight bob. In `leave`, fade. |

**Pieces:**
- `sync(view, …)` accepts `view.pieces = [{id, idx, key, x, z}]`, the uncollected pieces only.
- Each piece is a root Group at (x, BASE_Y, z) holding `buildFittedBillboard(FIT_W, FIT_H)` and a soft additive halo Sprite (radial canvas, 1.6 m, `fog: true`, opacity 0.35).
- Bob: `y = BASE_Y + 0.12*sin(t*2 + idx)`. Spin: `rotation.y += dt*1.2` (it is double-sided).
- Pieces missing from the list are removed.

**Players:**
- Each entry keeps `prev {x, z}` and a smoothed `speed`: `speed = lerp(speed, dist/dt, 0.25)`; guard dt=0.
- Call `animateAvatar` every frame. Dead players stay hidden (existing behaviour).
- The name tag is unchanged at 2.1 m.

### B.14 `game/clientGame.js` and `main.js` (Phase 2)

**Pieces:**
- `setWorld` computes `pieces = computePieces(world, CFG)`.
- `got = new Set(latestSnap.got ?? welcome.got ?? [])` is updated each frame from the snapshot and immediately on `pieceCollected`.
- `entityViews.sync({..., pieces: uncollected})`.
- `hud.setPieces(got.size, pieces.length)` goes through `once`.

**Interaction:**
- `findInteractTarget({..., dogs: view.ents, wallchars: view.ents, pieces: uncollected})`.
- On E, call `sendInteract(target.id)`. This works for `pc_<idx>` and for wallchar ids.

**Chat:**
- `chat.initChat({onSend: t => session.sendChat(t), onOpenChange})` in `start()`, with `setChatAvailable(true)`.
- `onOpenChange(true)`: `input.setEnabled(false)` and `document.exitPointerLock()`.
- `onOpenChange(false)`: `input.setEnabled(true)`, then `if (screen === 'game' && !testMode) input.requestLock()` (it may fail silently, and the pause overlay then shows).
- `refreshPause` hides the click-to-play overlay while `chat.isChatOpen()`.
- `onWindowDown` ignores clicks inside `#jr-chat-input`.

**Events:**

| Event | Handling |
|---|---|
| `chat` | `chat.addChatMessage(ev)` |
| `entDeath` (chaser) | `effects.explosion` if the cause is `bond`. Feed `${byName} ha derribado al Godzilla` (cushion) or `El 007 de ${byName} ha derribado al Godzilla` (bond). |
| `pieceCollected` | Add the index to `got`, feed `${name} ha recogido ${LIST[idx].name}`, and play `audio.play('whatsapp', {volume: 0})`. That call is a no-op; instead, reuse `'explosion'`? **No:** play nothing. A sound is optional. |
| `win` | `screen = 'over'`, exit pointer lock, hide the prompt and crosshair, then `overlays.showVictory({timeMs, pieces: collected.map(c => ({name: LIST[c.idx].name, by: c.name})), isHost, onRestart: sendRestart})`. |
| `gameOver` | Pass `got` and `total` through. |
| `nutellaHit` | `overlays.showNutella(CFG.FOOT.OVERLAY_MS)` |
| `shot` | `effects.tracer(...)` and `audio.play('shot', {pos})` |
| `bondSpawned` | Feed `${nameOf(pid)} ha llamado al 007` |

- `sfx` already plays `whatsapp`/`nutella` by name.
- `beginRound` also calls `overlays.hideVictory()` and resets `got`.

**Debug hook:**
- `debug.spawn(kind, x, z)`:
  - `foot` adds `{targetPid: localId}`;
  - `bond` adds `{ownerPid: localId}`;
  - `wallchar`: without x,z, use `world.findWallSpot(Math.random, me.x, me.z, 2, 10)` (with Math.random as rng); with x,z, default `nx=0, nz=1`. Pass `{nx, nz}` and the spot's x,z.
- `debug.collectAll()` calls `hostSim.debugCollectAll(localId)`.
- `debug.collect(idx)` calls `_collectPiece`.
- `debug.nutella()` calls `hostSim.debugNutella(localId)`.
- `debug.pieces()` returns the pieces with their collected flag.

`main.js` adds no-op defaults for the new debug names in the initial `hook.debug`.

---

## (c) Tasks, ownership and phases

**Phase order:** P0 (1 worker) → Phase 1 (W1–W6 in parallel) → Phase 2 (1 worker) → Phase 3 (1 worker, verification).

### P0: Contracts (1 worker)
**Owns:** `src/config.js`, `src/net/protocol.js`, `README.md`, stubs (`src/world/pieces.js`, `src/sim/entities/{steer,nutellaFoot,wallChar,bond}.js`, `src/ui/chat.js`), the stub `findWallSpot` line in `src/world/mapgen.js`, `tests/unit/protocol.test.js`, and the 2 `test.skip` marks in `tests/unit/clockChaser.test.js`.
**Accept:** `npm test` and `npm run build` are green, and `grep -rn "50 m" src` shows only hud.js (W5 fixes it).

### Phase 1 (parallel; disjoint files)

| Task | Owns (exclusive) | Tests and acceptance |
|---|---|---|
| **W1 World** | `src/world/mapgen.js`, `src/world/pieces.js`, `tests/unit/mapgen.test.js` (append), `tests/unit/pieces.test.js` | See below. |
| **W2 Entities** | `src/sim/entities/{steer,nutellaFoot,wallChar,bond}.js`, `tests/unit/clockChaser.test.js`, `tests/unit/newEntities.test.js` | See below. |
| **W3 Sim core** | `src/sim/hostSim.js`, `src/sim/director.js`, `src/sim/projectiles.js`, `tests/unit/hostSim.test.js`, `tests/unit/simFeatures.test.js` | See below. |
| **W4 Render** | `src/render/models.js`, `src/render/effects.js`, `src/render/entityViews.js` | Build passes. `grep` shows no `/assets` without BASE_URL. Avatar draw calls ≤ 9 per player. |
| **W5 UI** | `src/ui/hud.js`, `src/ui/overlays.js`, `src/ui/chat.js`, `src/ui/styles.css` (`menu.js` is untouched) | Build passes. `grep "50 m" src` is empty. Chat lines contain no `innerHTML`; `grep innerHTML src/ui` is empty. |
| **W6 Net/audio/interaction** | `src/net/clientSession.js`, `src/audio/synth.js`, `src/game/interaction.js`, `tests/unit/session.test.js` (append), `tests/unit/player.test.js` (append) | See below. |

**W1 World tests:**
- `findWallSpot`: the result is open, the cell behind it is solid, the tangent wall cells are solid, the cell in front is open, the distance is in range, and it is deterministic for a fixed rng.
- `computePieces`, for seeds 1..5:
  - it returns 10 entries;
  - two calls give identical output; different seeds give different output;
  - every cell and its 4 neighbours are open;
  - the distance from the origin is within [RING_MIN-2, RING_MAX+2], and the distances mostly increase with idx;
  - pairwise ≥ MIN_SEP (unless a fallback was used);
  - each piece is **reachable** by an independent `findPath(world, 1, 1, x, z, 200000)` that is non-null;
  - it runs in < 150 ms per call.

**W2 Entities tests** (fake ctx as in clockChaser.test, plus `killEntity`, `spawnEntity`, `entsOfKind`, `rng`):
- clock tests rewritten for 30 m: staying at 25 m kills; 31 m cancels; un-skip them.
- foot: walks to a stationary target, emits `nutellaHit` targeted plus `sfx nutella`, then is removed. It is removed without a hit after LIFETIME_MS when the target is unreachable or fleeing. It leaves if the target dies.
- wallchar: interact gives `used` plus `sfx whatsapp` plus a bond spawn plus `bondSpawned`. A second interact is a no-op. A player who already has a bond gets a no-op and the wallchar stays idle. A used wallchar is removed after USED_MS.
- bond:
  - follows its owner (ends within 4 m after 5 s);
  - teleports when more than 25 m away;
  - with a chaser in LOS at 15 m: `shot` events, then `killEntity(chaser, {cause:'bond', by: owner})` at about 800 ms;
  - no shot through a wall (use the `findWallBetween` helper);
  - leaves on owner death and on lifetime;
  - `dismiss` → leave → removed.

**W3 Sim core tests:**
- chat:
  - broadcast `{pid, name, color, text}`;
  - sanitized;
  - an empty message is dropped;
  - a second message within 1 s is dropped, and one after 1 s passes;
  - works in the lobby and when dead.
- cushion:
  - a direct hit on a chaser gives `explosion` plus `entDeath{cause:'cushion', by: owner}` and the chaser is gone;
  - an AoE kill (wall hit within 4 m of the chaser);
  - a bond ent is dismissed when the chaser dies;
  - pens pass through the chaser.
- pieces:
  - E interact within range collects; out of range does not;
  - auto-pickup within 1.5 m;
  - `got` in the snapshot and welcome;
  - 10/10 gives `win` and `state 'won'`, with no `gameOver`;
  - restart from `won` gives a new seed and empty `got`;
  - the all-dead `gameOver` carries `got`.
- director: the foot spawns at 30 s; at most 1; the next one comes ≥ 30 s after removal; retry when there is no spawn point. Wallchars max 2.
- existing tests stay green: add fake modules for `foot`/`wallchar`/`bond` in `makeSim` so the existing timelines are not disturbed.

**W6 Net/audio/interaction tests:**
- `sendChat` sends a sanitized `chat` and drops empty text.
- `win` sets `roundState 'won'`.
- `findInteractTarget` picks wallchar and piece with the right prompts, and ignores a used wallchar.
- Build passes (synth).

### Phase 2: Integration (1 worker)
**Owns:** `src/game/clientGame.js`, `src/main.js`, `tests/unit/integration2.test.js`, and the README checklist section.

**Integration test** (real HostSim, real modules, manual `now`):
1. wallchar (debugSpawn with nx,nz) → interact → bond follows the owner.
2. debugSpawn a chaser at 12 m in LOS → step about 1 s → `entDeath{cause:'bond'}` → the bond is gone after LEAVE_MS.
3. A cushion throw at a real chaser → `entDeath{cause:'cushion'}`.
4. `debugCollectAll` → `win`.

**Manual run:** `npm run build && npm run preview`, then `/?offline=1&autostart=1&name=A&test=1`. The checklist is in (e).

### Phase 3: Verification (1 worker, sequential fixes; may touch any file)
- Run `npm test` and `npm run build`.
- Run `npm run e2e` if specs exist. Add `tests/e2e/features.spec.js`, which uses the debug hooks:
  - chat round-trip in BC two-tab;
  - `collectAll` makes `#jr-win` visible;
  - `spawn('foot')` in front makes `#jr-nutella` visible within 3 s;
  - `spawn('wallchar')` + E plays the `whatsapp` sfx event, and `spawn('chaser')` then gives `entDeath`.
- Fix bugs.

---

## (d) Risks

| Risk | Mitigation |
|---|---|
| Shared avatar geometry disposed by `entityViews.disposeTree` breaks other avatars | Flag `userData.shared` and skip it in disposeTree (W4 owns both files). |
| An ent killed mid-loop (bond kills chaser) is still updated | Guard `ents.has(id)` in `step`. |
| Pieces inside sealed pockets | A BFS reachability grid in `computePieces`, plus a findPath test. |
| BFS cost on every peer for each round | About 58k cells once per seed (≤ 30 ms); acceptable at round start. |
| Determinism drift between host and client pieces | A dedicated `mulberry32(seed^SALT)`, never the sim rng. Only integer cell math plus `cellCenter`. |
| The clock was unfair after the 30 m change | VIEW_MAX_DIST is 25, below KILL_RADIUS, so there is no instant cancel and escape stays possible. |
| Chat XSS or spam | `textContent` only, sanitize on both ends, a 1/s host limit, and a 120-char cap. |
| Game keys fire while typing; Space is preventDefaulted by input.js | `input.setEnabled(false)` while chat is open (its keydown returns before preventDefault). |
| Pointer lock re-request after Enter may be denied | The click-to-play overlay is the fallback. |
| Wallchar image wider than the wall (2.74 m) | `findWallSpot` requires 3 solid wall cells (6 m). |
| No alpha on new photos | Rendered as rectangles, consistent with the existing ink/chaser; this is accepted. |
| New director rng draws change existing hostSim test outcomes | W3 adds fakes and updates the expectations. The ink spawn-rate test does not depend on the director. |
| Missing `shot.mp3`/`nutella.mp3` causes 404 console noise | Expected; the synth fallback covers it, and e2e already filters sfx 404s. |
| Restart from `won` was not handled by `session.roundState` | `roundStart` already sets `'playing'`, and `beginRound` hides the victory screen. |
| Base path on Pages | Everything goes through `import.meta.env.BASE_URL`; `pages.yml` is unchanged. |

---

## (e) Manual and e2e checklist

1. Solo: the HUD shows `Piezas: 0/10`. `debug.pieces()` lists 10 pieces. Teleport next to one: the prompt `Pulsa E para recoger` shows. E: the feed says `A ha recogido Hadoop` and the counter shows 1/10. The piece is gone.
2. Walking within 1.5 m auto-collects a piece. `debug.collectAll()` shows `#jr-win` with the time and the 10 names. `Nueva partida` gives a new seed with 0/10.
3. Clock: the warning text says `30 m`. Seen at 20 m, running more than 10 m away cancels it.
4. Cushion: `giveItem()`, `spawn('chaser')` at 8 m, click: explosion and the feed `A ha derribado al Godzilla`. The helicopter loop stops.
5. Foot: `spawn('foot')`, stand still: the brown overlay covers the screen and fades over 10 s; the foot disappears. Natural cycle: the first foot comes at about 30 s, the next ≥ 30 s after it vanishes.
6. Wallchar: `spawn('wallchar')` lies flat on the wall facing the corridor. `Pulsa E para interactuar` → WhatsApp sound → a 007 follows about 2.5 m behind. `spawn('chaser')` in view: tracers and shots, the Godzilla dies within about 1 s, and the 007 vanishes. A second wallchar for the same player does nothing while the 007 is alive.
7. Chat: Enter opens it (lobby and game), Esc cancels, Enter sends. The name shows in the player's colour, and lines fade. Sending `<img src=x onerror=alert(1)>` shows the literal text. Spam is limited to 1/s. Chat still works when dead.
8. BC two-tab: remote avatars walk and swing their limbs, breathe when idle, and are hidden when dead. Pieces collected by one player vanish for the other.
9. `npm run build` with `BASE_PATH=/jambo-rooms/`: all new images and sfx load in the preview (no 404s except the optional mp3s).
