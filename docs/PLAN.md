# Jambo Rooms: implementation plan

**Starting state:** the repo has no commits yet and only `public/` is present (untracked).

**Assets checked:**

| File | Size | Notes |
|---|---|---|
| `clock.webp` | 1024x1024 | RGB |
| `ink-thrower.png` | 200x200 | **RGB, no alpha** |
| `godzilla-chaser.webp` | 829x1600 | RGB |
| `dog.png` | 507x507 | **RGBA** |
| `cushion-explosion.webp` | 736x1419 | RGB |

**Tooling:** Node v22.23.5 and npm 10.9.9 are installed. No Playwright browsers are downloaded, but `/usr/bin/google-chrome` exists. E2E tests should use `channel:'chrome'`, or `executablePath`, with swiftshader flags.

**Global conventions** (every worker must follow them):
- 1 unit = 1 m, y is up. The floor is y=0 and the ceiling is y=`WALL_H`=3. Player feet are always at y=0; the eye is at y=1.6.
- Yaw/pitch use the three.js camera order `'YXZ'`. Yaw 0 looks toward -Z.
- `forward = (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch))`.
- Plain JS ES modules with `.js` extensions on every import.
- Every module that has no three/DOM dependency must also run in Node, so `node --test` can cover it. This includes mapgen, pathfind, sim, protocol, transport (Local), and the interp part of clientSession.
- All in-game UI text is in Spanish.
- Message ids and entity ids are strings. All floats sent over the network are rounded with `r2` (2 decimals).
- Ownership: a worker edits **only** the files it owns. Every interface below is a hard contract. If a worker needs a change, it adds a TODO note in its handoff and does not edit the other file.

---

## 1. Repo structure (all paths relative to `/home/user/jambo-rooms`)

```
package.json            deps: three, peerjs ; devDeps: vite, @playwright/test
                        scripts: dev="vite", build="vite build", preview="vite preview --port 4173 --strictPort",
                                 test="node --test tests/unit/", e2e="playwright test"
vite.config.js          { base:'/', build:{ target:'es2022', chunkSizeWarningLimit:1500 }, server:{port:5173} }
vercel.json             { "buildCommand":"npm run build", "outputDirectory":"dist", "framework":"vite" }
.gitignore              node_modules, dist, test-results, playwright-report
index.html              <canvas id="game">, <div id="ui-root">, <script type="module" src="/src/main.js">, link src/ui/styles.css
playwright.config.js
README.md
public/assets/img/*     (existing)
public/assets/sfx/.gitkeep   (user drops clock.mp3 helicopter.mp3 godzilla.mp3 bark_fart.mp3 explosion.mp3 [hum.mp3])
src/
  main.js                 URL params, screen flow, session bootstrap          [P3]
  config.js               CFG constants                                       [P0]
  util/rng.js             hash/rng                                            [P0]
  util/math.js            vector/angle helpers                                [P0]
  util/emitter.js         tiny event emitter                                  [P0]
  util/ticker.js          worker-based interval (not throttled in bg tabs)    [P0]
  net/protocol.js         message constants, builders, validators, r2         [P0]
  net/transport.js        Local pair + BroadcastChannel transports            [T3]
  net/peerTransport.js    PeerJS host/client transports                       [T3]
  net/hostSession.js      binds transports <-> HostSim, timers, ping          [T4]
  net/clientSession.js    welcome/snap/ev handling, time sync, interpolation  [T4]
  world/mapgen.js         pure procedural world + collision/raycast/spawn API [T1]
  world/pathfind.js       A* on cell grid                                     [T1]
  world/textures.js       canvas textures + image loader                      [T5]
  world/chunkRenderer.js  chunk meshes, lights, cables                        [T10]
  render/models.js        3D model builders                                   [T5]
  render/renderer.js      three setup, low-res, fog                           [T6]
  render/effects.js       decals, poops, explosions, particles                [T6]
  render/entityViews.js   enemies/dog/players/projectiles views               [T11]
  player/input.js         keyboard/mouse/pointer lock                         [T12]
  player/controller.js    FPS movement + collision                            [T12]
  player/spectator.js     follow/free cam                                     [T12]
  game/interaction.js     interact target picking (pure)                      [T12]
  game/entityAudio.js     chaser loops/roars, hum                             [T2]
  game/clientGame.js      client orchestrator, main loop, event handling      [P3]
  audio/audioManager.js   Web Audio, positional, file+fallback                [T2]
  audio/synth.js          OfflineAudioContext placeholder sounds              [T2]
  sim/hostSim.js          authoritative sim, players, round, interactions     [T7]
  sim/projectiles.js      pen/cushion ballistic + hits                        [T7]
  sim/director.js         spawn/despawn scheduling                            [T7]
  sim/entities/clock.js   [T8]   sim/entities/chaser.js [T8]
  sim/entities/inkThrower.js [T9] sim/entities/dog.js   [T9]
  ui/styles.css ui/menu.js ui/hud.js ui/overlays.js                           [T13]
tests/unit/*.test.js      (each worker owns its own test file(s))
tests/e2e/*.spec.js       [P4]
```

---

## 2. Phase 0 foundations (exact contents; one worker writes them)

### `src/config.js`
```js
export const CFG = {
  CELL:2, CHUNK_CELLS:16, WALL_H:3, ROOM_PERIOD:6, HALL_REGION:24, SAFE_RADIUS_CELLS:3,
  RENDER_RADIUS_CHUNKS:2, FOG_NEAR:6, FOG_FAR:42, FOG_COLOR:0x2b2712, RENDER_SCALE:0.4, LIGHT_POOL:6,
  PLAYER_RADIUS:0.3, EYE_H:1.6, WALK_SPEED:4, RUN_SPEED:7, MAX_HP:100, MAX_PLAYERS:8,
  MOUSE_SENS:0.0022, PITCH_LIMIT:1.45,
  SIM_HZ:30, SNAP_HZ:15, INPUT_HZ:20, INTERP_DELAY_MS:120, PING_MS:2000,
  INTERACT_RANGE:2.5, INTERACT_ANGLE_DEG:40, GRAVITY:9.8, PLAYER_HIT_RADIUS:0.45, PLAYER_HEIGHT:1.8,
  CLOCK:{MAX:3, SPAWN_INTERVAL_MS:25000, SPAWN_MIN:18, SPAWN_MAX:40, DESPAWN_DIST:120,
         VIEW_HALF_ANGLE_DEG:20, VIEW_MAX_DIST:40, KILL_RADIUS:50, COUNTDOWN_MS:5000, RETRIGGER_COOLDOWN_MS:8000, CENTER_Y:1.3},
  CABLE:{CHANCE_PER_CHUNK:0.6, CHANCE_SECOND:0.2, LENGTH:1.4, COOLDOWN_MS:3000},
  INK:{SPAWN_CHANCE:0.5, SPAWN_MIN:4, SPAWN_MAX:8, APPEAR_MS:500, AIM_MS:800, COOLDOWN_MS:1500, MAX_THROWS:3,
       LIFETIME_MS:9000, LEAVE_MS:500, RANGE:25, PEN_SPEED:14, INACCURACY:0.3, DAMAGE:10, OVERLAY_MS:8000, MAX_DECALS:64},
  CHASER:{SPEED:6.3, KILL_DIST:0.9, RADIUS:0.4, FIRST_SPAWN_MS:45000, INTERVAL_MIN_MS:60000, INTERVAL_MAX_MS:120000,
          LIFETIME_MS:75000, LEAVE_MS:1000, MAX:1, SPAWN_MIN:30, SPAWN_MAX:50, REPATH_MS:500, PATH_MAX_NODES:3000},
  DOG:{MAX:2, SPEED:1.2, WANDER_RADIUS:6, IDLE_MIN_MS:2000, IDLE_MAX_MS:4000, REACT_MS:600, SPAWN_MIN:8, SPAWN_MAX:25,
       DESPAWN_DIST:100, POOP_MAX:30, COMBO:3, INTERACT_COOLDOWN_MS:700},
  CUSHION:{SPEED:18, AOE_RADIUS:4, AOE_DAMAGE:0, AOE_KNOCKBACK:0, FX_MS:900},
  PROJ:{MAX_LIFE_MS:5000, SUBSTEP_M:0.25, OWNER_GRACE_MS:200},
  PLAYER_COLORS:['#e6194b','#3cb44b','#4363d8','#f58231','#911eb4','#42d4f4','#f032e6','#bfef45'],
  SFX:['clock','helicopter','godzilla','bark_fart','explosion','hum'],
  ICE_SERVERS:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:global.stun.twilio.com:3478'}],
};
```

### `src/util/rng.js`
- `hash32(seed:int, a:int, b:int, salt:int) -> uint32`: integer mix such as xxhash/murmur finalizer. It uses only `Math.imul` and `>>>`.
- `rand01(seed, a, b, salt) -> [0,1)`: equals `hash32(...)/2**32`.
- `mulberry32(seed) -> () => [0,1)`.
- `randomSeed() -> uint32`.

### `src/util/math.js`
- `clamp`, `lerp`
- `lerpAngle(a,b,t)` takes the shortest path.
- `dist2D(ax,az,bx,bz)`, `dist3D(...)`
- `forwardFromYawPitch(yaw,pitch) -> {x,y,z}`
- `angleBetween(v1,v2) -> rad`
- `normalize(v)`
- `mod(a,n)`: a positive modulo.

### `src/util/emitter.js`
`class Emitter { on(type,cb)->unsub; off; emit(type,data) }`

### `src/util/ticker.js`
`createTicker(hz, cb(dtSec)) -> {stop()}`. It uses an inline Blob Worker that posts at `1000/hz`. It falls back to `setInterval` when `Worker` is undefined (Node). `dt` is measured with `performance.now()` and clamped to at most 0.1.

### `src/net/protocol.js`
It exports `MSG` constants, `EV` constants, `r2(n)`, builder functions, and `validateClientMsg(msg) -> boolean`. Type checking is shallow; unknown messages are dropped. The schemas are in §4.

### Stub files and test setup
- Phase 0 creates **stub files** for every module listed in §3. Each stub has the exact export names and signatures and returns no-ops or placeholders, so `npm run build` passes from day one. Phase 1/2 workers replace the stub bodies.
- `tests/unit/smoke.test.js` imports config, rng and protocol.
- `playwright.config.js`:
  - webServer runs `npm run build && npm run preview`; baseURL is `http://localhost:4173`.
  - `use:{channel:'chrome', headless:true, launchOptions:{args:['--use-gl=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required']}}`.

**P0 acceptance:** `npm install && npm run build && npm test` all succeed. `npx vite build` produces `dist/index.html`. One initial commit on branch `claude/keen-hopper-j1sxee`.

---

## 3. Module interfaces

### 3.1 `world/mapgen.js` (pure; imports only CFG, rng, math)

`createWorld(seed:uint32, cfg=CFG) -> World`, where World has:

| Function | Description |
|---|---|
| `seed` | the seed |
| `isSolidCell(gx,gz)` | -> bool. Pure, cacheable (Map LRU ≤ 50k). |
| `isSolidAt(x,z)` | `isSolidCell(floor(x/CELL), floor(z/CELL))` |
| `cellOf(x)` | `floor(x/CELL)` |
| `cellCenter(g)` | `(g+0.5)*CELL` |
| `collideCircle(x,z,r)` | -> `{x,z}`. Pushes the circle out of solid cell AABBs; 2 iterations over a 3x3 neighbourhood. |
| `moveCircle(x,z,dx,dz,r)` | -> `{x,z}`. Axis-separated: apply dx then collide, apply dz then collide. Sub-step if \|d\| > r. |
| `raycast(ox,oy,oz,dx,dy,dz,maxDist)` | -> `{hit:bool, dist, x,y,z, nx,ny,nz, kind:'wall'\|'floor'\|'ceiling'\|null}`. Direction is normalized internally. |
| `lineOfSight(ax,ay,az,bx,by,bz)` | -> bool: `!raycast(a→b).hit \|\| hit.dist >= \|b-a\|-0.05` |
| `findSpawnPoint(rng, cx, cz, minD, maxD, opts={tries:40, avoid:[], requireLOSFrom:null, behindDir:null})` | -> `{x,z}\|null` (cell center) |
| `chunkOf(x)` | `floor(x/(CELL*CHUNK_CELLS))` |
| `getChunkData(cx,cz)` | -> `{solids:[{gx,gz}], lights:[{x,z,flicker:bool,broken:bool}], cables:[{id,x,z}]}`. Memoized. |
| `getCableById(id)` | -> `{id,x,z}\|null`. Parses `cb_<gx>_<gz>`, then checks that it exists in its chunk's data. |
| `getCablesNear(x,z,r)` | -> `[{id,x,z}]`; scans the chunks overlapping the radius. |
| `spawnPointsAroundOrigin(n)` | -> `[{x,z}]`. Player spawns in the safe zone, distinct cells. |

**`isSolidCell` algorithm.** P=ROOM_PERIOD=6, H=HALL_REGION=24. Salts are constants 1..9.
1. If `|gx|<=3 && |gz|<=3`, return false (safe spawn zone).
2. If `rand01(seed, floor(gx/H), floor(gz/H), S_HALL) < 0.15`, the cell is in a hall. Return `mod(gx,4)==0 && mod(gz,4)==0` (pillar grid only).
3. Let `px=mod(gx,P)` and `pz=mod(gz,P)`. If `px==0 && pz==0`, return true (posts).
4. If `px==0` (vertical wall line), let `seg=floor(gz/P)`:
   - `exists = rand01(seed,gx,seg,S_VW) < 0.65`
   - `door0 = 1+floor(rand01(seed,gx,seg,S_VD)*4)`
   - `w = rand01(seed,gx,seg,S_VDW)<0.5?1:2`
   - Return `exists && !(pz>=door0 && pz<door0+w)`.
5. If `pz==0`, apply the same rule with gz, `floor(gx/P)` and the H salts.
6. Otherwise return `rand01(seed,gx,gz,S_PIL) < 0.02`.

**Lights.** A light exists at a non-solid cell where `mod(gx,3)==1 && mod(gz,3)==1`. Its position is the cell center at y = WALL_H-0.02.
- `flicker = rand01(...,S_FLK) < 0.1`
- `broken = rand01(...,S_BRK) < 0.03`

**Cables.**
- First cable if `rand01(seed,cx,cz,S_CAB) < 0.6`; a second if `rand01(...,S_CAB2) < 0.2`.
- Choose a random cell in the chunk with up to 10 tries, using a hash with the try index. The cell must be non-solid.
- `id = 'cb_'+gx+'_'+gz`; position is the cell center.

**raycast.**
1. Compute the plane hit: `tPlane` = the floor t if dy<0, the ceiling t if dy>0, else Infinity. Set `limit=min(maxDist,tPlane)`.
2. Run a 2D Amanatides–Woo DDA over cells along xz up to `limit`. The first solid cell gives a `'wall'` hit at the entry t. The normal is from the crossed axis (±x or ±z).
3. If there is no wall and `tPlane<=maxDist`, return a floor (normal +y) or ceiling (normal -y) hit.
4. The ray origin starts inside a non-solid cell. If it starts inside a solid cell, return a hit at dist 0.

**findSpawnPoint.** Pick a random angle and distance in [minD,maxD], then snap to the cell center. Accept only if:
- the cell and its 4 neighbours are not solid;
- it is farther than r from every entry in `avoid`;
- if `requireLOSFrom` is set, there is LOS at y=1.2;
- if `behindDir` is set (a forward vector), the dot product with the direction to the point is < 0.

On failure, retry without `behindDir`/LOS. Return null if every try fails.

### 3.2 `world/pathfind.js`
`findPath(world, sx,sz, tx,tz, maxNodes=3000) -> [{x,z}] | null`
- A* over cells with 8 directions; diagonal moves are not allowed through solid corners.
- Octile heuristic, binary heap.
- Returns cell centers, excluding the start cell.

### 3.3 Transports (`net/transport.js`, `net/peerTransport.js`)

- **Connection:** `{ id:string, send(obj), onMessage(cb), onClose(cb), close() }`. Messages are plain JSON-able objects.
- **HostTransport:** `{ start(): Promise<roomId>, onConnection(cb(conn)), close() }`
- `connectFn(roomId): Promise<Connection>`

transport.js exports:
- `createLocalPair(idA='host-local', idB='local') -> [connA, connB]`. Synchronous `queueMicrotask` delivery; it deep-copies with `structuredClone`.
- `createBCHost(roomId?) -> HostTransport` and `bcConnect(roomId) -> Promise<Connection>`. These use BroadcastChannel `'jambo-'+roomId`. A handshake assigns per-client ids; messages are framed `{from,to,data}`. They are used for tests and same-browser multi-tab play.

peerTransport.js exports:
- `createPeerHost(cfg) -> HostTransport`: `new Peer({config:{iceServers:cfg.ICE_SERVERS}})`. The roomId is the peer id. It reconnects on the `'disconnected'` event.
- `peerConnect(roomId, cfg) -> Promise<Connection>`: `peer.connect(roomId,{serialization:'json', reliable:true})`. It times out after 15s with an Error `'No se pudo conectar'`.

### 3.4 Sessions (`net/hostSession.js`, `net/clientSession.js`)

**`createHostSession({sim, hostTransport|null, cfg}) -> { start():Promise<roomId|null>, acceptConnection(conn), stop() }`**
- When a connection arrives, wait for `hello`. If there are already ≥MAX_PLAYERS, send `reject{reason:'full'}` and close.
- Otherwise call `sim.addPlayer(conn.id, name)`, send `sim.buildWelcome(conn.id)`, and broadcast the event `playerJoined`.
- Route valid messages to `sim.handleMessage(pid,msg)`. Answer `ping` with `pong` directly (this is not a sim message).
- On close, call `sim.removePlayer(pid)` and broadcast `playerLeft`.
- Tickers:
  - `createTicker(SIM_HZ, dt=>sim.step(dt))`
  - `createTicker(SNAP_HZ, ()=>broadcast(sim.buildSnapshot()))`
- Events: `sim.onEvent((ev,toPid)=> toPid? send(toPid) : broadcast)`.
- The host's own player always connects with `acceptConnection(localPairEnd)`.

**`createClientSession(conn, {name, cfg}) -> ClientSession`**

| Member | Description |
|---|---|
| `ready: Promise<welcome>` | Rejects on `reject`/close before welcome. |
| `localId`, `hostPlayerId`, `seed`, `roundState` | Updated by `roundStart`/`gameOver`/`lobby`. |
| `sendInput({x,z,yaw,pitch,run})` | Throttled internally to INPUT_HZ; seq auto-incremented. |
| `sendInteract(targetId)`, `sendThrow(origin,dir)`, `sendStart()`, `sendRestart()` | |
| `onEvent(cb)` | Every `ev` message. |
| `onClose(cb)` | |
| `getHostNow()` | `performance.now()+offset`. The offset is the median of the last 5 ping samples: `h + rtt/2 - localNow`. |
| `getLatestSnapshot()` | |
| `getView()` | -> `{players, ents, projs}` interpolated at `getHostNow()-INTERP_DELAY_MS`. |

- The buffer holds 30 snapshots.
- Position is lerped; yaw/ry use `lerpAngle`.
- Ids missing from the newer snapshot are dropped.
- When the render time is beyond the newest snapshot, hold the newest (extrapolation limited to 100ms).
- `hp/alive/item` always come from the newest snapshot.
- The interpolation function is exported pure for tests: `interpolateSnapshots(a,b,t)`.

### 3.5 `sim/hostSim.js` (pure JS; no DOM, no three)

`new HostSim({seed, cfg=CFG, now=()=>performance.now(), rng=mulberry32(seed^0x9e37)})`

| Member | Description |
|---|---|
| `state` | `'lobby'\|'playing'\|'over'` |
| `seed`, `world` | `createWorld(seed)` |
| `players: Map<pid,PlayerState>`, `ents: Map<id,Ent>` | |
| `proj` | projectile system |
| `decals: Array` | ring buffer, MAX_DECALS |
| `poops: Array` | ring buffer, POOP_MAX |
| `addPlayer(id,name) -> PlayerState` | Assigns a color by join index and a spawn point. Alive=true if the state is `'playing'` (late joiners spawn alive). |
| `removePlayer(id)` | |
| `handleMessage(pid,msg)` | Handles input, interact, throw, start (host only), restart (host only). |
| `startRound(newSeed?)` | Resets ents/proj/decals/poops and players (hp=MAX, alive, item=null, spawn). Sets `state='playing'`, `startedAt=now()`. Emits `roundStart` (and `world` is rebuilt if the seed changed). |
| `step(dt)` | Does nothing unless `'playing'`. Order: director.update, each ent update (removed if it returns false), proj.step, check all-dead → `over` + `gameOver`. |
| `buildSnapshot()`, `buildWelcome(pid)` | |
| `onEvent(cb)` | |
| `debugSpawn(kind,x,z)` | |
| `debugGiveItem(pid,item)` | |
| `debugDamage(pid,n)` | |

**PlayerState:** `{id,name,color,x,z,yaw,pitch,run,hp,alive,item:null|'cushion',spawn:{x,z},lastPos:{x,z,t},combo:{target:null,count:0},lastInteractAt:0,deathAt:0,cause:null}`.

**Input handling:**
- Ignore the input if the player is dead.
- Set `maxD = RUN_SPEED*(t-lastPos.t)/1000*1.5+0.5`. If the move is longer than maxD, or `world.isSolidAt`, emit `setPos{x,z}` to that pid and keep the old position. Otherwise accept the move.

**Interact handling (`msg.target`):**
- Cable (`cb_...`): `world.getCableById`, then the distance check `≤ INTERACT_RANGE+1`, then the per-cable cooldown.
  - Emit `cablePulled{cableId}` (broadcast).
  - Then `combo={target:id,count:1}` (this resets the dog combo).
  - If `rng()<INK.SPAWN_CHANCE` and no inkThrower exists for that cable, spawn `inkThrower{cableId,x,z,targetPid}` using `findSpawnPoint(rng,cable.x,cable.z,SPAWN_MIN,SPAWN_MAX,{requireLOSFrom:cable})`.
- Dog: the entity exists, kind is dog, distance ≤ INTERACT_RANGE+1, and `now-lastInteractAt ≥ INTERACT_COOLDOWN`.
  - Call `dogModule.onInteract(ent,pid,ctx)`.
  - Combo: if `combo.target===ent.id`, increment `count`; otherwise set `{target:ent.id,count:1}`.
  - If `count>=COMBO`: reset count to 0, and if `!player.item`, set `item='cushion'` and emit `itemGiven{pid,item}` (broadcast).
- **Decision:** "anything else" means any other interact target, including a different dog. Throwing an item does not reset the combo.

**Throw handling:**
- Requires `player.alive && player.item==='cushion'`.
- Set `item=null`.
- `proj.spawn({kind:'cushion', x:o.x,y:o.y,z:o.z, vx:d.x*S, vy:d.y*S+1, vz:d.z*S, ownerId:pid})`. The origin is clamped to within 1m of the player's eye.

**SimContext** (passed to entities, director and projectiles):
```
{ cfg, world, rng, now():ms, players, alivePlayers():PlayerState[],
  nearestAlive(x,z):{p,dist}|null, emit(ev,toPid=null), damage(pid,amount,cause), kill(pid,cause),
  spawnEntity(kind,params):ent, newId(prefix):string, spawnProjectile(p), addDecal(d), addPoop(x,z),
  entsOfKind(kind):Ent[] }
```
- `damage`: lowers hp, emits `damage{pid,hp,amount,cause}`, and calls `kill` at 0.
- `kill`: sets `alive=false, hp=0, deathAt, cause` and emits `death{pid,cause}`.

**Entity module contract** (`sim/entities/*.js`):
```js
export const KIND = 'clock'|'chaser'|'ink'|'dog';
export function create(id, params, ctx) -> Ent   // Ent = {id, kind, x, y:0, z, ry, s:string, ...private}
export function update(ent, dt, ctx) -> boolean  // false => remove (hostSim emits nothing; disappears from snapshot)
export function toSnap(ent) -> {id, k, x, y, z, ry, s}
export function onInteract(ent, pid, ctx)        // dog only (others export no-op)
```
hostSim keeps a registry `{clock, chaser, ink, dog}` of these modules.

**`sim/director.js`:** `createDirector(ctx) -> {update(dt), reset()}`. Rules:
- **Clock:** every SPAWN_INTERVAL_MS, if the count is below MAX, pick a random alive player p. Spawn at `findSpawnPoint(..., SPAWN_MIN, SPAWN_MAX, {behindDir: forward(p), avoid: other clocks r=15})`. Initial `ry` faces p.
- **Dog:** every 2s, if there are fewer than MAX dogs and no dog is within 40m of some alive player, spawn one at 8–25m from that player.
- **Chaser:** the first spawn is at `startedAt+FIRST_SPAWN_MS`, then every rand(INTERVAL_MIN, INTERVAL_MAX), only when the count is below MAX. Spawn 30–50m from a random alive player.

**`sim/projectiles.js`:** `createProjectileSystem(ctx) -> { spawn(p), step(dt), toSnap(), clear() }`
- Projectile fields: `{id:newId('p'), kind, x,y,z, vx,vy,vz, ownerId, born}`.
- **step:**
  1. Split dt into substeps so that each moves ≤ 0.25m. In each substep: `vy -= g*dt`.
  2. Run `world.raycast` along the substep segment.
  3. Player hit test: horizontal distance to the player axis < PLAYER_HIT_RADIUS and 0<y<PLAYER_HEIGHT. Skip the owner for OWNER_GRACE_MS. Skip dead players.
  4. The first hit wins (player vs wall decided by the smaller t).
  5. Remove the projectile when `now-born > MAX_LIFE_MS` or `y < -1`.
- **Pen hit:**
  - Decal `d={id:newId('d'), x,y,z, nx,ny,nz}`. For a player hit, the decal goes on the floor at the player's feet with normal (0,1,0).
  - `addDecal(d)` and emit `inkSplat{...d}`.
  - On a player hit, also `damage(pid, INK.DAMAGE, 'ink')` and emit `inkHit{pid}` to that pid.
- **Cushion hit:** emit `explosion{x,y,z}`. For each alive player within AOE_RADIUS:
  - if `AOE_DAMAGE>0`, call `damage(...,'cushion')`;
  - if `AOE_KNOCKBACK>0`, emit `impulse{pid,vx,vz}` to that pid (direction away from the explosion, magnitude × (1-d/R)).

### 3.6 Client rendering and gameplay modules

#### `world/textures.js`
Every texture uses NearestFilter, SRGB, and RepeatWrapping where it tiles.
- `makeWallpaperTexture()`: 64px, mustard (#c9b458) with vertical stripes and stains.
- `makeCarpetTexture()`: 64px, damp brown-yellow noise.
- `makeCeilingTexture()`: 64px, off-white tiles with grid lines.
- `makeInkSplatTexture(seed=0)`: 128px, blue (#1a3cff) blob with an alpha edge.
- `makeNameTagTexture(name,color) -> {texture, aspect}`
- `loadImageTexture(url) -> THREE.Texture`: cached; when loaded, sets `texture.userData.aspect = w/h`.

#### `render/models.js`
| Function | Result |
|---|---|
| `buildClockModel(faceTex)` | Group 2.2m tall, origin at the floor center, front +Z local. Dark wood boxes; the clock face is a 0.6x0.6 plane with faceTex at y≈1.6; a pendulum window below. The clock.webp image is square. |
| `buildCableModel()` | Group, origin at the ceiling. Child `'cable'` is a cylinder r=0.015, length CABLE.LENGTH hanging along -Y. Child `'plug'` is a transparent box 0.03x0.025x0.05 with gold stripe meshes at the bottom. |
| `buildBillboard(tex, heightM)` | Mesh (PlaneGeometry), bottom-centered via geometry translate. Width = height×aspect, applied on load. `material = MeshBasicMaterial({map, transparent:true, alphaTest:0.1, fog:true, side:DoubleSide})`. |
| `buildPlayerAvatar(colorHex)` | Group: cylinder body 1.4m plus a head box; origin at the feet. |
| `buildPoopMesh()` | 3 stacked brown cones/spheres, about 0.2m. |
| `buildPenMesh()` | Thin blue cylinder of 0.15m. |
| `buildCushionMesh()` | Flattened maroon box 0.4x0.12x0.4 with tassel cubes. |
| `buildNameTag(name,color)` | Sprite 0.25m tall. |

#### `render/renderer.js`
`createRenderer(canvas, cfg) -> {renderer, scene, camera, resize(), render(), dispose()}`
- `WebGLRenderer({canvas, antialias:false})` with `setPixelRatio(cfg.RENDER_SCALE)`. Canvas CSS is 100% with `image-rendering: pixelated`.
- `scene.fog = Fog(FOG_COLOR, FOG_NEAR, FOG_FAR)`; background is the same color.
- `PerspectiveCamera(75, aspect, 0.05, 80)` with `rotation.order='YXZ'`.
- `AmbientLight(0xfff2c0, 0.45)`.
- Resizes on the window resize event.

#### `world/chunkRenderer.js`
`createChunkRenderer(scene, world, tex) -> { update(camX,camZ,dt,timeSec), animateCable(id), getLoadedCables():[{id,x,z}], nearestLight(x,z):{x,z}|null, setWorld(world), dispose() }`
- Load chunks within RENDER_RADIUS_CHUNKS of the camera chunk; unload the others (dispose geometry/instancing). Build at most 2 chunks per frame.
- Per chunk:
  - walls: InstancedMesh of `BoxGeometry(CELL,WALL_H,CELL)` with the wallpaper as MeshLambert;
  - floor plane 32x32 (carpet, repeat 16);
  - ceiling plane (repeat 16);
  - lights: InstancedMesh of 1x0.05x0.5 emissive panels with MeshBasicMaterial and instanceColor (broken lights are dark);
  - cables: `buildCableModel()` groups with a slight sway. `animateCable` stretches the cable (scale.y 1→1.4→1 over 0.4s).
- Light pool: LIGHT_POOL PointLights (warm, distance 9, decay 2), assigned every 0.25s to the nearest non-broken lights. Flicker lights get intensity noise and their panel color is modulated.

#### `render/effects.js`
`createEffects(scene, tex) -> {...}`:
- `setDecals(list)`, `addInkDecal(d)`: plane 1.0m with a random rotation around the normal, offset 0.01 along the normal, capped at MAX_DECALS (oldest removed and disposed).
- `setPoops(list)`, `addPoop(p)`
- `explosion(x,y,z)`: a cushion-explosion.webp Sprite that scales 0.5→3.5m and fades over FX_MS, plus 40 feather particles (Points, white/pink) with gravity.
- `inkBurst(x,y,z)`: small blue particles.
- `clearAll()`
- `update(dt, camera)`

#### `render/entityViews.js`
`createEntityViews(scene, tex) -> { sync(view, camera, dt), clear(), dispose() }`
- `view = {players, ents, projs, localId}`. Objects are created and destroyed by id.
- `clock`: `buildClockModel`.
- `ink`: billboard 1.8m. The image has no alpha, so it is shown as-is. State `aim` gives a scale pulse; `appear`/`leave` scale y 0↔1.
- `chaser`: billboard 2.8m. Bobbing motion; `leave` fades out the opacity.
- `dog`: billboard 0.7m. Idle bob; `react` gives a hop.
- Billboards rotate around Y only to face the camera.
- Remote alive players (not localId): avatar plus a name tag at 2.1m, positioned at x,z with yaw rotation. Dead players are hidden.
- `projs`: pen is oriented along the motion delta; cushion spins.

#### `player/input.js`
`createInput(canvas, {testMode=false}) -> { isDown(code), consumePressed(code), consumeMouseDelta()->{dx,dy}, consumeClick()->bool, requestLock(), isLocked(), onLockChange(cb), setEnabled(b) }`
- Uses KeyboardEvent.code.
- testMode: mouse/click events count even without pointer lock.
- `window.__jamboInput = this` for tests.

#### `player/controller.js`
`createController(world, cfg) -> { state:{x,z,yaw,pitch,vx,vz}, update(dt,input), teleport(x,z,yaw=0), applyImpulse(vx,vz), getEye()->{x,y,z}, getForward()->{x,y,z}, applyToCamera(cam), isRunning() }`
- WASD, Shift to run.
- Acceleration: velocity lerps to the target speed (k=12/s). Impulses decay (k=4/s).
- `world.moveCircle(..., PLAYER_RADIUS)`.
- Light head bob.

#### `player/spectator.js`
`createSpectator(world,cfg) -> { mode:'follow'|'free', targetId, update(dt,input,players,camera), cycle(players), toggleFree(), reset(x,z) }`
- Follow mode: first-person at the target's eye with the interpolated yaw/pitch. Click cycles the followed player. F toggles free cam.
- Free cam: noclip fly with WASD + mouse; Space goes up, C goes down; speed 8.
- If nobody is alive, use free cam.

#### `game/interaction.js` (pure)
`findInteractTarget({eye, forward, cables, dogs, cfg}) -> {id, kind:'cable'|'dog', prompt}|null`
- Cable point: (x, WALL_H-CABLE.LENGTH, z). Dog point: (x, 0.4, z).
- Conditions: 3D distance ≤ INTERACT_RANGE+0.3 and angle ≤ INTERACT_ANGLE_DEG.
- Choose the smallest angle.
- Prompts: cable `'Pulsa E para estirar'`, dog `'Pulsa E para interactuar'`.

#### `audio/audioManager.js`
`createAudioManager({basePath='/assets/sfx/', names=CFG.SFX}) -> AudioManager`:

| Member | Description |
|---|---|
| `unlock(): Promise` | Create/resume the AudioContext on a user gesture. |
| `preload(): Promise` | For each name: `fetch(basePath+name+'.mp3')`. If ok, `decodeAudioData`. On 404, network or decode error, use `await synthesize(name, ctx.sampleRate)` and mark it as a fallback. Never throws. |
| `play(name, {pos=null, volume=1, loop=false, refDistance=3, maxDistance=60, rolloff=1.2}) -> Handle{stop(), setPosition(x,y,z), setVolume(v)}` | With `pos`: a PannerNode (HRTF, `distanceModel:'inverse'`). Without: a direct gain. If the buffer is not loaded yet, return a no-op handle (it waits for preload). |
| `setListener(pos, fwd, up={x:0,y:1,z:0})` | |
| `setMasterVolume(v)` | |
| `isFallback(name)` | |

`audio/synth.js`: `synthesize(name, sampleRate) -> Promise<AudioBuffer>` via OfflineAudioContext:

| Name | Recipe |
|---|---|
| clock | 4 bell strikes 1s apart (sine 220 Hz plus partials 2.76x, 5.4x, exp decay) with a ticking click under them; 5s. |
| helicopter | 2s loopable: bandpassed noise × 12 Hz square-ish amplitude LFO. |
| godzilla | 2.2s: sawtooth 180→60 Hz plus noise through a waveshaper distortion, with an envelope. |
| bark_fart | 0.25s square 500→250 Hz bark with a formant bandpass, then 0.6s low-passed noise plus 70 Hz wobble. |
| explosion | 1.2s noise, lowpass sweeping 3k→200, exp decay, plus a 50 Hz thump. |
| hum | 2s loop: 60+120 Hz sines plus faint noise. |
| unknown | 0.1s beep. |

#### `game/entityAudio.js`
`createEntityAudio(audio, cfg) -> { sync(ents, listener, dt), startAmbient(), stopAll() }`
- Each chaser gets a looping `helicopter` handle (refDistance 6, maxDistance 80), whose position is updated every frame. While the chaser exists, play `godzilla` at its position every rand 6–12s. Stop when the chaser leaves the list.
- `startAmbient()`: looping `hum` at volume 0.15, non-positional.

#### UI (`ui/menu.js`, `ui/hud.js`, `ui/overlays.js`, `ui/styles.css`)
Each module builds its own DOM under `#ui-root`; ids are prefixed `jr-`.

- **menu.js:**
  - `showMenu({hasRoom, defaultName, onCreate(name), onJoin(name), onSolo(name)})`. The name input saves to localStorage `jambo.name` (max 16 characters, trimmed, default 'Jugador'). Buttons: `Crear sala`, `Unirse` (only if hasRoom), `Jugar solo`.
  - `setMenuStatus(text, isError=false)`
  - `showLobby({isHost, inviteLink, onStart})`: a readonly input with the link, `Copiar` using `navigator.clipboard` with a select() fallback, the player list, and `Empezar partida` (host) or `Esperando al anfitrión…`.
  - `updateLobbyPlayers(list)`, `hideMenus()`
- **hud.js:**
  - `initHud()`, `showHud(b)`, `setHealth(hp,max)`
  - `setHeldItem(item|null)`: shows "Cojín del jambo — Click para lanzar".
  - `setPrompt(text|null)`, `setPlayerList([{id,name,color,hp,alive,isLocal}])`, `setTimer(ms)`
  - `setClockWarning(remainingMs|null)`: big red "¡EL RELOJ TE HA VISTO! Aléjate 50 m — 3.2".
  - `flashDamage()`, `feed(text)`, `setSpectating(name|null)`, `setCrosshair(b)`
- **overlays.js:**
  - `showInk(ms)`: canvas of blue blobs whose opacity fades linearly over ms; repeated calls refresh it.
  - `showClickToPlay(b, {inviteLink, isHost})`: pause overlay with the invite link and a copy button.
  - `showDeath(cause)`: causes are clock→"El reloj te ha atrapado", chaser→"El Godzilla te ha alcanzado", ink→"Ahogado en tinta", other→"Has muerto". It shows "Espectando… (Click: siguiente, F: cámara libre)" and auto-hides after 4s.
  - `showGameOver({survivalMs, isHost, onRestart})`: shows "Sobrevivisteis mm:ss", plus the `Reiniciar ronda` button (host) or `Esperando al anfitrión…`.
  - `hideGameOver()`, `showDisconnected(msg, onBack)`
- **styles.css:**
  - Retro monospace look; HUD bottom-left health bar, bottom-right item, centered prompt, top-right player list, top-center timer.
  - All `#ui-root` children use `pointer-events:none` except menus and buttons.

---

## 4. Protocol (`net/protocol.js`)

All messages are JSON objects `{t:'<type>', ...}`.

**Client → Host:**

| t | Fields | Notes |
|---|---|---|
| `hello` | `name, v:1` | First message. |
| `input` | `seq, x, z, yaw, pitch, run:0\|1` | At 20 Hz; client-authoritative movement with a host sanity check. |
| `interact` | `target` (cable id or dog ent id) | |
| `throw` | `o:{x,y,z}, d:{x,y,z}` | d is unit length. |
| `start` | – | Host player only; lobby→playing. |
| `restart` | – | Host player only; over→playing (new seed). |
| `ping` | `c` (client ms) | |

**Host → Client:**

| t | Fields |
|---|---|
| `welcome` | `you, hostPlayerId, seed, state, startedAt, hostNow, spawn:{x,z}, players:[{id,name,color,hp,alive,item}], decals:[...], poops:[{id,x,z}]` |
| `reject` | `reason` |
| `pong` | `c, h` (host now) |
| `snap` | `tick, time, elapsed, players:[{id,x,z,yaw,pitch,hp,alive,item}], ents:[{id,k,x,y,z,ry,s}], projs:[{id,k,x,y,z}]` |
| `ev` | `e:<EV>, ...` (below) |

**Events (`t:'ev'`).** "→pid" marks targeted events; all others are broadcast.

| e | Fields |
|---|---|
| `playerJoined` | `id, name, color` |
| `playerLeft` | `id, name` |
| `lobby` | `players:[{id,name,color}]` (broadcast on join/leave while in lobby) |
| `roundStart` | `seed, startedAt, spawns:{[pid]:{x,z}}` |
| `damage` | `pid, hp, amount, cause` |
| `death` | `pid, cause` |
| `gameOver` | `survivalMs` |
| `setPos` →pid | `x, z` |
| `clockStart` →pid | `clockId, ms` |
| `clockCancel` →pid | `clockId` |
| `cablePulled` | `cableId` |
| `inkSplat` | `id, x, y, z, nx, ny, nz` |
| `inkHit` →pid | `pid` |
| `explosion` | `x, y, z` |
| `sfx` | `name, x, y, z` |
| `poop` | `id, x, z` (ring buffer: clients drop the oldest beyond POOP_MAX) |
| `itemGiven` | `pid, item` |
| `impulse` →pid | `vx, vz` |

**Rates:**
- Sim runs at 30 Hz and snapshots at 15 Hz (worker ticker). Inputs go at 20 Hz; pings every 2s.
- Size estimate: about 8 players plus about 15 entities, roughly 2 KB per snapshot, about 30 KB/s per client. This is fine for a data channel.

**Authority:**
- **Host:** hp, alive, item, all entities, projectiles, decals, poops, round state, combo counters, clock timers, all randomness.
- **Client:** its own position, yaw and pitch (sanity-checked); local visuals and audio; the interact target suggestion (validated by the host).

**Rendering rules:**
- The local player never uses its snapshot position, except through `setPos` and `roundStart` teleports.
- Remote players, entities and projectiles render at `hostNow-120ms` (interpolated).

**Late join:** if the state is `playing`, the joiner spawns alive. `welcome` carries the decals and poops.

**Host leaves:** the client conn `onClose` → `showDisconnected('El anfitrión se ha desconectado')` → back to the menu (page reload without params).

**URL params (`main.js`):**
- `room=<id>`: join.
- `transport=peer|bc` (default `peer`).
- `offline=1`: solo with a LocalTransport only.
- `autostart=1`: skips the menu.
- `name=<n>`
- `autojoin=1`
- `test=1`: input testMode, disables pointer lock gating, sets `__jambo.test=true`.

The invite link is `location.origin + location.pathname + '?room=' + roomId`, plus `&transport=bc` when bc is used.

**Debug hook (built by P3):**
```
window.__jambo = { ready:bool, mode:'host'|'client'|'solo', roomId, inviteLink, localId, world, session, sim /*host only*/,
                   eventLog:[] /*last 200 events*/,
                   debug:{ spawn(kind,x,z), giveItem(item), damage(n), teleport(x,z), lookAt(x,y,z) } }
```
- On the host, `debug.*` calls the sim directly. On clients, it is a no-op except `teleport`/`lookAt`.

---

## 5. Entity state machines (host)

### CLOCK (`clock.js`)
- `params {x,z,ry}`. State `s:'idle'` always; `ent.timers: Map<pid,{endsAt}>`; `ent.cool: Map<pid,untilMs>`.
- Each step, for each alive player p:
  - `eye=(p.x,EYE_H,p.z)`; `c=(x,CENTER_Y,z)`; `d=dist2D`.
  - **No timer and not on cooldown:** if `d ≤ VIEW_MAX_DIST`, `angleBetween(forward(p.yaw,p.pitch), c-eye) ≤ VIEW_HALF_ANGLE` and `world.lineOfSight(eye,c)`:
    - set the timer `endsAt=now+COUNTDOWN_MS`;
    - `emit({e:'clockStart',clockId,ms:COUNTDOWN_MS}, p.id)`.
  - **Timer active:**
    - if `d > KILL_RADIUS`: delete the timer, set cooldown `RETRIGGER_COOLDOWN_MS`, emit `clockCancel` →p;
    - else if `now ≥ endsAt`: `ctx.kill(p.id,'clock')` and delete the timer.
- Dead or removed players' timers are dropped.
- Return false (despawn) when no timers are active and every alive player is farther than DESPAWN_DIST.

### CHASER (`chaser.js`)
- `s ∈ chase|leave`.
- **chase:**
  - Re-pick the target (nearest alive) every 1s.
  - If `lineOfSight` at y=1 to the target and the distance is < 25, move straight. Otherwise every REPATH_MS call `findPath` (max nodes) and follow the waypoints (pop when within 0.5m). If there is no path, move straight (the slide handles it).
  - Movement: `world.moveCircle(x,z,dir*SPEED*dt,RADIUS)`; `ry` faces the direction of motion.
  - If `dist2D < KILL_DIST`, call `kill(target,'chaser')`.
  - When `age > LIFETIME_MS` or nobody is alive, switch to `leave`.
- **leave:** after LEAVE_MS, return false.

### INK THROWER (`inkThrower.js`)
- `params {x,z,cableId,targetPid}`; `throws=0`.
- `appear`(APPEAR_MS) → `aim`(AIM_MS; ry faces the target) → `throw` (instant: spawn a pen, throws++) → `cool`(COOLDOWN_MS) → `aim` …
- **Target:** targetPid if alive and within RANGE; otherwise nearest alive within RANGE; otherwise `leave`.
- If `throws ≥ MAX_THROWS` or `age ≥ LIFETIME_MS`, go to `leave`(LEAVE_MS) → false.
- **Pen launch:**
  - Origin is (x, 1.5, z) offset 0.3 toward the target. The target point is (tx±INACC, 1.2, tz±INACC).
  - With horizontal distance h: `t=h/PEN_SPEED`, `v=(dx/t, (ty-oy)/t + 0.5*g*t, dz/t)`.
  - `spawnProjectile({kind:'pen',…, ownerId:ent.id})`.

### DOG (`dog.js`)
- `s ∈ idle|walk|react`.
- **idle:** random IDLE_MIN–MAX ms, then pick a target with `findSpawnPoint(rng,x,z,1,WANDER_RADIUS)`.
- **walk:** moveCircle at SPEED; arrival within 0.3m or a 6s timeout returns to idle.
- **`onInteract(ent,pid,ctx)`:**
  - `emit({e:'sfx',name:'bark_fart',x,y:0.5,z})`
  - `ctx.addPoop(x - sin(ry)*0.5, z - cos(ry)*0.5)`, i.e. behind the dog
  - `s='react'` for REACT_MS.
- Return false when every alive player is farther than DESPAWN_DIST.

### Projectiles
`flying → hit → removed`, as in §3.5.

### Cushion item (client side)
- When `item==='cushion'` and alive, a left click with `consumeClick()` calls `sendThrow(eye + forward*0.5, forward)`.
- The HUD clears when the next snapshot shows `item:null`.
- The AoE is configurable through `CFG.CUSHION`; damage and knockback default to 0.

---

## 6. Screen flow (`main.js` / `clientGame.js`)

1. **Menu.** `Crear sala`:
   - create a peer or BC host transport;
   - `sim = new HostSim({seed: randomSeed()})`;
   - `hostSession.start()` → roomId;
   - `createLocalPair` → `acceptConnection(hostEnd)`;
   - `createClientSession(localEnd)`;
   - lobby (host).
2. `Unirse` → `peerConnect(room)` → clientSession → lobby (guest), or straight into the game if `welcome.state==='playing'`.
3. `Jugar solo` is the same as Crear sala but with `hostTransport=null`, and it immediately calls `sendStart()`.
4. On `roundStart`:
   - `startGame()`: hide menus, show the HUD and click-to-play.
   - Rebuild the world, chunkRenderer and colliders if the seed changed.
   - Teleport to the spawn.
   - `audio.unlock()` on the click that locks the pointer, then `preload()` and `entityAudio.startAmbient()`.
5. On death → spectator mode with `showDeath`. On `gameOver` → `showGameOver`. Restart → `sendRestart()`.

**`clientGame.js` loop (rAF), in order:**
1. Input.
2. Controller or spectator update.
3. `session.sendInput` if alive.
4. `view = session.getView()`.
5. Interaction prompt, then E → `sendInteract`.
6. Click → throw.
7. `entityViews.sync`, `chunkRenderer.update`, `effects.update`.
8. `entityAudio.sync`, `audio.setListener`.
9. HUD: hp, item, players, timer = `hostNow-startedAt`, clock warning = `endsAtLocal-now`.
10. `renderer.render`.

**Event handlers:**

| Event | Handling |
|---|---|
| clockStart | `audio.play('clock')`, start the HUD countdown |
| clockCancel | Hide the countdown |
| damage (self) | `flashDamage` |
| death | feed + (self: spectator + showDeath + hide countdown) |
| inkSplat | `effects.addInkDecal` + `inkBurst` |
| inkHit | `showInk(OVERLAY_MS)` |
| explosion | `effects.explosion` + `audio.play('explosion',{pos})` |
| sfx | `audio.play(name,{pos})` |
| poop | `effects.addPoop` |
| cablePulled | `chunkRenderer.animateCable` |
| itemGiven | feed "X ha recibido el Cojín del jambo" |
| impulse | `controller.applyImpulse` |
| setPos | `controller.teleport` |
| playerJoined / playerLeft | feed + lobby update |
| lobby | `updateLobbyPlayers` |
| roundStart | Reset effects (clear), set decals/poops empty, respawn |
| gameOver | `showGameOver` |

---

## 7. Work breakdown

**Phase order:** P0 (1 worker) → P1 (T1–T6, T13 in parallel) → P2 (T7–T12 in parallel) → P3 (1 worker) → P4 (1–2 workers, sequential fixes).

Every task's acceptance includes:
- `npm run build` passes;
- `npm test` passes;
- the worker modified only the files it owns;
- no new dependencies unless listed.

### P0 – Scaffold (1 worker)
**Owns:** package.json, package-lock.json, vite.config.js, vercel.json, .gitignore, index.html, README.md, playwright.config.js, src/config.js, src/util/*, src/net/protocol.js, stubs for all other src files, tests/unit/smoke.test.js.
**Acceptance:**
- `npm install`, build and test all succeed.
- `npm run dev` serves a blank page with no console errors.
- Commit.

### Phase 1 (parallel)

**T1 – World generation and pathfinding.** Owns `src/world/mapgen.js`, `src/world/pathfind.js`, `tests/unit/mapgen.test.js`, `tests/unit/pathfind.test.js`. Tests:
- Determinism: two `createWorld(42)` give identical `isSolidCell` over a 200x200 area. Different seeds differ.
- The safe zone is open.
- `raycast` from (1,1.6,1) toward +x hits a wall with normal (-1,0,0) at the expected distance on a cell chosen by search. Downward rays hit the floor at y=0.
- 10k random-walk steps with `moveCircle` never end inside a solid cell.
- `findSpawnPoint` returns open cells within [min,max].
- `getCableById` round-trips its ids.
- `findPath` finds a path in the open area and returns null within maxNodes when the target is enclosed (mock world).
- Performance: `getChunkData` for 25 chunks takes < 50 ms in Node.

**T2 – Audio.** Owns `src/audio/audioManager.js`, `src/audio/synth.js`, `src/game/entityAudio.js`. No Node tests (Web Audio).
Acceptance: build passes. The P4 e2e test checks `__jambo` audio: `isFallback('clock')===true` when there is no file, and `play` doesn't throw. Add a dev-only `window.__jamboAudioTest = ()=>…` that plays every sound in sequence.

**T3 – Transports.** Owns `src/net/transport.js`, `src/net/peerTransport.js`, `tests/unit/transport.test.js`.
Tests: the LocalPair round-trips messages in order; close propagates. BC is not testable in Node, so guard on `typeof BroadcastChannel` (Node 22 has it; test it if available).

**T4 – Sessions.** Owns `src/net/hostSession.js`, `src/net/clientSession.js`, `tests/unit/session.test.js`.
Tests:
- Use a fake sim (an object implementing addPlayer, buildWelcome, buildSnapshot, handleMessage, onEvent, step) plus a LocalPair.
- hello → welcome; the 9th player gets `reject`.
- Targeted events reach only their pid.
- `interpolateSnapshots` math, including angle wrap.
- Offset estimation with fake ping/pong.

**T5 – Textures and models.** Owns `src/world/textures.js`, `src/render/models.js`.
Acceptance: build passes. Add a dev page `models-preview.html`? **No:** keep the scope to the two files only. Visual check in P4.

**T6 – Renderer and effects.** Owns `src/render/renderer.js`, `src/render/effects.js`. Acceptance: build passes.

**T13 – UI.** Owns `src/ui/menu.js`, `src/ui/hud.js`, `src/ui/overlays.js`, `src/ui/styles.css`.
Acceptance: build passes. DOM ids follow the `jr-` prefix: `#jr-menu`, `#jr-name`, `#jr-create`, `#jr-join`, `#jr-solo`, `#jr-lobby`, `#jr-invite`, `#jr-copy`, `#jr-start`, `#jr-hud`, `#jr-health`, `#jr-prompt`, `#jr-item`, `#jr-players`, `#jr-clock`, `#jr-gameover`, `#jr-restart`, `#jr-ink`. These ids are a contract used by P4 tests.

### Phase 2 (parallel; needs T1 merged)

**T7 – Host sim core.** Owns `src/sim/hostSim.js`, `src/sim/director.js`, `src/sim/projectiles.js`, `tests/unit/hostSim.test.js`.
Tests:
- add/remove player, startRound, and the input sanity check (a teleport attempt → `setPos`).
- All dead → gameOver with survivalMs.
- Restart resets hp and decals.
- Dog combo: 3 interacts → `itemGiven` only once and only if the item slot is empty; a cable interact in between resets the combo.
- Pen fired at a wall → `inkSplat` with a wall normal; pen at a player → `damage` 10 + `inkHit` targeted.
- Cushion → `explosion`, no damage by default; with `AOE_DAMAGE:20` it damages.
- The ink spawn rate over 1000 pulls (with mocked cooldown) is 0.5±0.05.
- Until T8/T9 land, use the stub entity modules.

**T8 – Clock and chaser.** Owns `src/sim/entities/clock.js`, `src/sim/entities/chaser.js`, `tests/unit/clockChaser.test.js`. Tests use a minimal fake ctx and the real `createWorld`:
- Looking at the clock → `clockStart` targeted.
- Staying within 50m → `kill` after 5s.
- Moving more than 50m → `clockCancel` and no kill.
- Looking away → no trigger.
- A wall between → no trigger (LOS).
- The chaser closes distance on a stationary target and kills it; it leaves after its lifetime.

**T9 – Ink thrower and dog.** Owns `src/sim/entities/inkThrower.js`, `src/sim/entities/dog.js`, `tests/unit/inkDog.test.js`.
Tests:
- The thrower throws ≤ MAX_THROWS pens and then is removed.
- The pen launch velocity lands within 0.5m of the target ignoring walls (simulate the ballistic).
- Dog interact → `sfx bark_fart` + `addPoop`.
- The dog never enters solid cells while wandering.

**T10 – Chunk renderer.** Owns `src/world/chunkRenderer.js`.
Acceptance: build passes. Chunk load/unload keeps at most (2R+1)² chunks. GPU objects are disposed on unload; check `renderer.info.memory.geometries` stays stable when moving, in P4.

**T11 – Entity views.** Owns `src/render/entityViews.js`. Acceptance: build passes.

**T12 – Player.** Owns `src/player/input.js`, `src/player/controller.js`, `src/player/spectator.js`, `src/game/interaction.js`, `tests/unit/player.test.js`.
Tests: controller with a fake input and the real world moves forward with no wall penetration; `findInteractTarget` respects the angle and range limits and picks the closest.

### Phase 3 – Integration (1 worker)
**Owns:** `src/main.js`, `src/game/clientGame.js`. May patch other files only for blocking contract bugs, logged in the handoff.
**Acceptance:**
- Build passes.
- `npm run preview`, then manually or with a script open `/?offline=1&autostart=1&name=A&test=1` and confirm:
  - `__jambo.ready` is true;
  - the canvas renders;
  - HUD hp shows 100;
  - holding W moves the player;
  - `__jambo.debug.spawn('dog',x,z)` + E within range → poop appears; three times → item;
  - click → explosion event logged;
  - `debug.spawn('clock')` in front → `#jr-clock` is visible.

### Phase 4 – Verification (1 worker; then a bug-fix pass)
**Owns:** `tests/e2e/*.spec.js`; it may fix any file sequentially.

E2E specs (Chrome headless with swiftshader):
1. **smoke.spec.js:**
   - Solo load; the console has no errors. Ignore `Failed to load resource` 404s for `/assets/sfx/` and PeerJS network errors.
   - `#jr-health` is visible; `window.__jambo.world` exists.
   - FPS check: average frame time over 3s is < 100 ms, which is lenient for swiftshader.
2. **gameplay.spec.js:**
   - Movement changes position.
   - Dog combo gives an item and the HUD shows "Cojín del jambo".
   - A throw logs an `explosion` event.
   - Clock: spawn 5m ahead with lookAt → `clockStart`; wait 5.5s → `death`, then `gameOver` (solo) → `#jr-restart` visible → click → `roundStart` and hp 100.
   - Forced ink: `debug.spawn('ink',…)` → within 4s an `inkSplat` or `damage` event.
   - Chaser: spawn 6m away → the player dies within 10s.
3. **multiplayer.spec.js:**
   - Two pages in one browser context. The host uses `?transport=bc&autostart=1&name=H&test=1` and reads `__jambo.inviteLink`. The client opens the link with `&transport=bc&autojoin=1&name=C&test=1`.
   - The host clicks Start (`#jr-start`).
   - Both `#jr-players` lists show 2 names.
   - Moving the client's player changes `sim.players.get(clientId).x` on the host.
   - An ink splat triggered on the host appears in the client `eventLog`.
4. **build.spec / CI:** `npm run build` and the dist size (< 2 MB js) are recorded in the README.
5. **Manual checklist** (in the README) for real PeerJS across two machines; it cannot be automated offline.

Final: commit everything on `claude/keen-hopper-j1sxee` (no deploy).

**Dependency graph:**
- P0 → {T1, T2, T3, T4, T5, T6, T13}
- T1 → {T7, T8, T9, T10, T12}
- T5 → {T10, T11}
- T6 → T11 (effects is not needed, only textures)
- everything → P3 → P4

T4 depends only on protocol. T7 depends on the T8/T9 contracts (stubs are fine).

---

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Public PeerJS server is down or rate-limited; NAT without TURN fails | Clear error text in the menu. `ICE_SERVERS` lives in config so a TURN server can be added later. The BC transport and solo mode stay usable. Documented in the README. |
| Host tab in the background throttles timers | Worker-based `ticker.js`; rAF is used only for rendering. |
| Haiku workers diverge from the interfaces | P0 stubs hold the exact signatures; contract tests per module; the integration worker owns the glue only. |
| Headless WebGL/pointer lock in e2e | `test=1` bypasses pointer lock; swiftshader flags; `channel:'chrome'` (system Chrome present; no Playwright download needed). |
| Missing sfx files cause 404 console noise | Expected; the test filter ignores them. Audio never throws, and fallbacks are synthesized. |
| AudioContext autoplay policy | `unlock()` on the first click or pointer lock. Sounds before unlock are no-ops. |
| Performance: many chunks or lights | InstancedMesh per chunk, only 6 real PointLights, RENDER_SCALE 0.4, fog far 42 with camera far 80, at most 2 chunk builds per frame, mapgen cache. |
| Floating-point desync of world between peers | Generation is integer-hash based on cells (no float accumulation); collision uses the same `createWorld(seed)` everywhere. |
| ink-thrower.png and the chaser image have no alpha | Rendered as rectangular billboards ("photo as is"). Optional later: chroma-key white in textures.js. |
| Clock unfair (spawns in view, instant kill) | The spawn is placed behind the player; VIEW_MAX_DIST is 40, so a player at about 40m needs only 10m to escape; retrigger cooldown. |
| Chaser stuck on walls | A* fallback with a repath interval; the lifetime despawn guarantees recovery. |
| Client-authoritative movement cheating | Casual game; a speed/solid sanity check with `setPos`. |
| Late-join or restart world mismatch | `roundStart` always carries the seed; the client rebuilds the world, chunkRenderer and effects when the seed changes. |
| Decal or poop growth | Host and client ring buffers (64 and 30); meshes are disposed on eviction. |

**Test plan summary:**
- Unit tests (`node --test`): mapgen, pathfind, transport, session, hostSim, entities, player/interaction.
- E2E (Playwright + system Chrome): solo smoke, gameplay flows via the debug hooks, two-tab BC multiplayer.
- Manual: real PeerJS across devices, audio spatialization by ear, visual look (wallpaper, flicker, fog), and dropping real mp3s into `public/assets/sfx/` to confirm files override the synth fallbacks.

### Critical files for implementation
- /home/user/jambo-rooms/src/config.js
- /home/user/jambo-rooms/src/net/protocol.js
- /home/user/jambo-rooms/src/world/mapgen.js
- /home/user/jambo-rooms/src/sim/hostSim.js
- /home/user/jambo-rooms/src/game/clientGame.js
