# Jambo Rooms: plan 3 (vending machine "Fanta" + bread "bocata")

**Start this only after the PLAN2 Phase 2 worker (clientGame.js / main.js) has finished and `npm test` and `npm run build` pass.** It was written against the code on disk at commit `1114e0a` plus the in-progress Phase 2. Before editing `clientGame.js`, the Phase 2 worker of this plan must re-read it; the code there will have changed.

Every decision below is final.

## Conventions

All the `docs/PLAN.md` and `docs/PLAN2.md` conventions apply:
- 1 unit = 1 m, y up. Yaw 0 looks toward -Z. A wall-mounted entity has `ry = atan2(nx, nz)`, so with `root.rotation.y = ry` its local **+Z** is the wall normal (pointing into the corridor). This is the same as wallchar.
- Plain ES modules with `.js` on every import. Sim, protocol and interaction code stays pure and runs in Node.
- **UI text is in Spanish.** Keep these phrases exactly (they are an inside joke): `Pulsa E para comprar fanta sin querer`, `Pulsa E para bocata sin querer`, `X ha comprado fanta sin querer`, `X se ha comido un bocata sin querer`.
- Floats on the wire go through `r2`. Ids are strings.
- **Workers edit only the files they own and never make git commits.** If a worker needs a change in a file it does not own, it writes a TODO in its handoff.
- No new image or audio files. If any asset URL is ever added, it uses `${import.meta.env.BASE_URL}assets/...`.
- Acceptance for every task: `npm test` passes, `npm run build` passes, and only owned files were touched.

---

## (a) Contracts (Phase 0, one worker: C0)

### A.1 `src/config.js`

Append `'fanta','bocata'` to `SFX`, so it becomes an 11-entry list:
```js
SFX:['clock','helicopter','godzilla','bark_fart','explosion','hum','whatsapp','shot','nutella','fanta','bocata'],
```

Add two top-level keys (after `RABBIT`):
```js
VENDING:{ MAX:2, CHECK_MS:20000, SPAWN_CHANCE:0.5, SPAWN_MIN:10, SPAWN_MAX:35, AVOID_R:25, DESPAWN_DIST:100,
          COOLDOWN_MS:10000, BUFF_MS:10000, SPEED_MULT:1.5, BUFF_GRACE_MS:1000, INTERACT_SLACK:1.5,
          WIDTH:1.0, HEIGHT:1.9, DEPTH:0.75 },
BREAD:{ MAX:6, CHECK_MS:8000, SPAWN_MIN:6, SPAWN_MAX:30, AVOID_R:8, DESPAWN_DIST:90, LIFETIME_MS:180000,
        HEAL:20, LENGTH:0.9, BASE_Y:0.25, BOB_M:0.06, SPIN:0.8, INTERACT_SLACK:1 },
```

### A.2 `src/net/protocol.js`

- Add `EV.BUFF: 'buff'` and `EV.HEAL: 'heal'`.
- No new client→host message. `interact.target` already accepts any entity id, so vending and bread ids work as they are.
- Add these lines to the snapshot-kinds comment:
```
//   vending  s: ready|cooldown, ry = wall-facing yaw, c = whole seconds of cooldown left (0 when ready)
//   bread    s: idle|eaten (an eaten bread is dropped from the next snapshot)
```

**Events** (both are broadcast, because every peer writes the feed line):

| e | Fields | Client handling |
|---|---|---|
| `buff` | `pid, name, kind:'fanta', ms, mult` | Every peer: feed `${name} ha comprado fanta sin querer`. Only when `pid === localId`: apply the speed multiplier for `ms`. |
| `heal` | `pid, name, hp, amount, cause:'bocata'` | Every peer: feed `${name} se ha comido un bocata sin querer`. The HP bar updates from the snapshot. |

Sounds use the existing `sfx` event (`{e:'sfx', name:'fanta'|'bocata', x, y, z}`), broadcast and positional.

### A.3 Stubs (no-op bodies with the exact exports, so Phase 1 can import them)

- `src/sim/entities/vending.js`: `export const KIND='vending'`, `create(id, params, ctx)`, `update(ent, dt, ctx)` returning true, `toSnap(ent)`, `onInteract(ent, pid, ctx)` returning false.
- `src/sim/entities/bread.js`: the same exports with `KIND='bread'`.

### A.4 Other C0 items

- `tests/unit/smoke.test.js`: change `CFG.SFX.length` from 9 to 11.
- `README.md`:
  - "Personajes" (or a new "Objetos") section: **Máquina expendedora** (E: Fanta, velocidad ×1,5 durante 10 s; then the machine needs 10 s to recover) and **Barras de pan** (E: +20 de vida; it does nothing at full health).
  - "Sonidos": `fanta` and `bocata` have no file and are synthesized; optional `fanta.mp3` and `bocata.mp3` can be dropped in `public/assets/sfx/`.

**C0 acceptance:** `npm test` and `npm run build` pass.

---

## (b) Module interfaces

### B.1 `src/sim/entities/vending.js` (W1)

```js
export const KIND = 'vending';
export function create(id, {x, z, nx=0, nz=1}, ctx)
  // -> {id, kind, x, y:0, z, nx, nz, ry: Math.atan2(nx, nz), s:'ready', coolT:0}
export function update(ent, dt, ctx) -> boolean
  // cooldown: coolT -= dt*1000; at <= 0: s='ready', coolT=0.
  // Returns false (despawn) when every alive player is farther than DESPAWN_DIST (in any state).
export function toSnap(ent)
  // -> {id, k:'vending', x, y:0, z, ry, s, c: Math.ceil(coolT/1000)}
export function onInteract(ent, pid, ctx) -> boolean
  // false when s !== 'ready', or the player is missing or dead.
  // Else: s='cooldown', coolT=COOLDOWN_MS;
  //   ctx.applyBuff(pid, 'fanta', BUFF_MS, SPEED_MULT);
  //   ctx.emit({e:'sfx', name:'fanta', x:r2(ent.x), y:1, z:r2(ent.z)}, null); return true.
```

Read config as `(ctx && ctx.cfg) || CFG`, like `wallChar.js`. The ent x,z is the wall surface point that `findWallSpot` returns. The model extends `DEPTH` along +normal. Machines have **no collision** (no entity has collision today).

### B.2 `src/sim/entities/bread.js` (W1)

```js
export const KIND = 'bread';
export function create(id, {x, z, ry=0}, ctx) -> {id, kind, x, y:0, z, ry, s:'idle', age:0}
export function update(ent, dt, ctx) -> boolean
  // s==='eaten' -> false (removed this tick).
  // age += ms; age > LIFETIME_MS -> false; every alive player > DESPAWN_DIST -> false.
export function toSnap(ent) -> {id, k:'bread', x, y:0, z, ry, s}
export function onInteract(ent, pid, ctx) -> boolean
  // false when s !== 'idle', the player is missing or dead, or p.hp >= cfg.MAX_HP (NOT consumed).
  // Else: ctx.heal(pid, BREAD.HEAL, 'bocata'); s='eaten';
  //   ctx.emit({e:'sfx', name:'bocata', x:r2(ent.x), y:0.5, z:r2(ent.z)}, null); return true.
```

### B.3 `src/sim/hostSim.js` (W2)

- `this.modules` gains `vending: vendingMod, bread: breadMod`.
- Player object: add `buff: null` (`{kind, until, mult}`) in `addPlayer`. `startRound` and `kill` reset it to `null`.
- New public methods, both exposed on ctx (`ctx.applyBuff`, `ctx.heal`):
```js
applyBuff(pid, kind, ms, mult)
  // Alive players only. REFRESH, not stack: p.buff = {kind, until: now + ms, mult}.
  // emit({e:EV.BUFF, pid, name:p.name, kind, ms, mult}, null)
heal(pid, amount, cause)
  // Alive players only, amount > 0. p.hp = Math.min(cfg.MAX_HP, p.hp + amount).
  // emit({e:EV.HEAL, pid, name:p.name, hp:p.hp, amount:<hp actually gained>, cause}, null)
_speedMult(p, now)
  // p.buff && now < p.buff.until + cfg.VENDING.BUFF_GRACE_MS ? p.buff.mult : 1
```
- In `_onInput`, the speed check becomes `maxD = (RUN_SPEED * this._speedMult(p, now) * dtMs) / 1000 * 1.5 + 0.5`.
- In `_onInteract`, add these cases to the `switch (ent.kind)`:
  - `case 'vending'`: the player must be within `INTERACT_RANGE + VENDING.INTERACT_SLACK` and past `lastInteractAt + DOG.INTERACT_COOLDOWN_MS`. Set `p.lastInteractAt = now`, then call `modules.vending.onInteract`.
  - `case 'bread'`: the player must be within `INTERACT_RANGE + BREAD.INTERACT_SLACK`, then call `modules.bread.onInteract`.
- Debug: `debugBuff(pid)` calls `applyBuff(pid,'fanta',VENDING.BUFF_MS,VENDING.SPEED_MULT)`. `debugSpawn` stays unchanged; it already forwards `extra`, so `nx`/`nz` reach the entity.

### B.4 `src/sim/director.js` (W2)

- Add `vendAcc` and `breadAcc` accumulators, both reset in `reset()`.
- `spawnVending()` runs every `VENDING.CHECK_MS`:
  1. Return if the count is already `>= MAX`. This check comes **before any rng draw**.
  2. Return if `rng() >= SPAWN_CHANCE`.
  3. Pick a random alive player `p`.
  4. Call `findWallSpot(rng, p.x, p.z, SPAWN_MIN, SPAWN_MAX, {avoid})`. `avoid` holds the existing vendings (r = `AVOID_R`) and the wallchars (r = 4).
  5. `spawnEntity('vending', {x, z, nx, nz})`.
- `spawnBread()` runs every `BREAD.CHECK_MS` and spawns at most one per check:
  1. Return if the count is already `>= MAX` (before any rng draw).
  2. Pick a random alive player `p`.
  3. Call `findSpawnPoint(rng, p.x, p.z, SPAWN_MIN, SPAWN_MAX, {avoid: breads r=AVOID_R})`.
  4. `spawnEntity('bread', {x, z, ry: rng()*2π})`.
- `spawnWallchar` also avoids vendings (r = 4).

### B.5 `src/game/interaction.js` (W3)

New parameters: `vendings = []`, `breads = []`, `hp = cfg.MAX_HP`. The return value gains `disabled: boolean`.

| kind | Candidate filter | Aim point | Max dist | Prompt / disabled |
|---|---|---|---|---|
| `vending` | `k` is `'vending'` when given | `x + sin(ry)*DEPTH/2`, `y = 1.1`, `z + cos(ry)*DEPTH/2` | `baseRange + 0.5` | `s==='ready'`: `Pulsa E para comprar fanta sin querer`, not disabled. Otherwise `Espera… ${c} s`, disabled. |
| `bread` | `k` is `'bread'` when given, and `s==='idle'` | `x, BREAD.BASE_Y, z` | `baseRange + 0.5` | `hp < MAX_HP`: `Pulsa E para bocata sin querer`. Otherwise `Vida al máximo`, disabled. |

The existing kinds return `disabled:false`. Tie rules are unchanged; disabled candidates still compete, so the prompt shows.

### B.6 `src/player/controller.js` (W3)

- Add `let speedMult = 1`. Then `targetSpeed = (running ? RUN : WALK) * speedMult`.
- Export `setSpeedMult(m)`, which clamps `m` to [0.1, 3] (non-finite values give 1), and `getSpeedMult()`.
- `teleport` does **not** reset the multiplier. `moving` keeps dividing by `WALK_SPEED`, clamped to 1, so head-bob is unchanged.

### B.7 `src/render/models.js` (W4)

```js
export function buildVendingMachine() -> THREE.Group
```
- `name='vending'`. The origin is the floor at the wall: the back face is at z=0 and the front at z=+DEPTH. The machine is `WIDTH`×`HEIGHT`×`DEPTH` (1.0×1.9×0.75).
- Children, by name:
  - `body`: an orange-red Lambert box (0xd4431a), with a darker plinth.
  - `glass`: a `MeshBasicMaterial` plane on the front upper-left 0.62×1.25 at z=DEPTH+0.005. Its map is the shared canvas texture (`makeFantaTexture()`, module-level cached, `userData.shared=true`): an orange gradient (#ff8c00→#ffb000), 3 shelves × 4 cans drawn as orange cylinders with blue/white "FANTA" bands, and a big white-on-blue "FANTA" logo text.
  - `label`: a top band, plane 0.9×0.22, with its own shared canvas texture reading "FANTA" in white on orange with a blue outline.
  - `panel`: the right column, dark grey, with `coinSlot` (a small black box with a chrome bezel box) and two small button boxes.
  - `flap`: the dispenser at the bottom, a black box 0.6×0.22 recessed, plus a thin grey hinge bar.
- Materials are per instance (so that dimming one machine does not dim the others). The maps are shared.
- `group.userData.setLit(on)` sets `glass` and `label` `material.color` to 0xffffff when on and 0x4a4a4a when off, and `panel` buttons to a green emissive look on/off (or a color swap). There is no `THREE.Light`, to respect `LIGHT_POOL`.

```js
export function buildBreadMesh() -> THREE.Group
```
- `name='bread'`. A baguette `LENGTH` (0.9 m) long along local X, centred at the origin.
- It is a `CapsuleGeometry(0.075, 0.75, 4, 10)` rotated `z=π/2` and scaled `(1, 0.85, 1)`, golden Lambert 0xd99a4e, plus 4 diagonal score marks (thin boxes, 0xf2d6a0) on top.
- Geometry and materials are module-level cached and flagged `userData.shared = true` (up to 6 instances).

### B.8 `src/render/entityViews.js` (W4)

- `createEnt` handles two new kinds:
  - `'vending'` → `{kind, root(add buildVendingMachine()), model, lit:null, dm:false}`.
  - `'bread'` → `{kind, root(add buildBreadMesh()), dm:false}`.
  These branches go **before** the `FITTED` and `BILLBOARD_H` lookups.
- `updateEnt` is extended:
  - `vending`: `root.rotation.y = e.ry`. When `(s==='ready') !== entry.lit`, call `model.userData.setLit(...)`. Add a tiny 0.98–1.0 flicker on the glass colour while ready (optional).
  - `bread`: `root.visible = s !== 'eaten'`; `root.position.y = BASE_Y + BOB_M*sin(age*2 + hash)`; `root.rotation.y += dt*SPIN`. Here `hash` is derived from the id so the breads do not bob in sync.
- `disposeTree` already skips shared geometry, materials and maps.

### B.9 `src/audio/synth.js` (W5)

Two new recipes (exact names):
- `fanta` (0.7 s), a can opening:
  - a 0–0.02 s click: a 2.5 kHz triangle plus a noise burst;
  - a "pssht": highpassed noise (3 kHz), attack 0.01, decay tau 0.25;
  - fizz crackle: 12 random 4 ms noise ticks between 0.1 and 0.7 s, at low gain. Draw the tick times from a fixed `mulberry32(7)` so the result is deterministic.
- `bocata` (0.45 s), a bite or crunch: 3 bandpassed noise bursts (1.8 kHz, Q 1.5) at 0, 0.12 and 0.24 s, each with decay tau 0.03, plus a 110 Hz thump at t=0 (tau 0.05).

`audioManager.js` is **not** changed: `CFG.SFX` drives the preload, a 404 falls back to `synthesize(name)`, and `sfx` events play by name.

### B.10 `src/ui/hud.js` and `src/ui/styles.css` (W5)

- `export function setBuff(text)` adds a new `#jr-buff.jr-buff` element (created in `initHud` and added to `hudEl`). `null` or `''` hides it.
- Style it as an orange pill (#ff8c00 background, dark text, bold), placed just above the health bar. Add a short `jr-buff-pop` scale animation that runs when it goes from hidden to shown.
- Use `textContent` only.

### B.11 `src/game/clientGame.js` and `src/main.js` (Phase 2, W6)

- Interaction: pass `vendings: view.ents, breads: view.ents, hp: me?.hp ?? CFG.MAX_HP` to `findInteractTarget`. Send on E only when `target && pressE && !target.disabled`.
- Buff state: keep `let fantaEndsAt = null`.
  - **On `buff`:**
    - always feed `${ev.name ?? nameOf(ev.pid)} ha comprado fanta sin querer`;
    - when `ev.pid === localId`: set `fantaEndsAt = performance.now() + ev.ms` and call `controller.setSpeedMult(ev.mult)`.
  - **Every frame:**
    - when `fantaEndsAt` is set and now ≥ `fantaEndsAt`: call `setSpeedMult(1)` and set `fantaEndsAt = null`;
    - update the HUD through `once('buff', secsLeft, v => hud.setBuff(v ? \`Fanta ⚡ ${v}s\` : null))`, where `secsLeft = Math.ceil((fantaEndsAt - now)/1000)`, or `0`/null when there is no buff.
  - **Reset** `fantaEndsAt=null` and the multiplier to 1:
    - in `beginRound`;
    - on local death;
    - in `setWorld`, since it recreates the controller and a new controller starts at 1.
- On `heal` with `cause === 'bocata'`: feed `${ev.name ?? nameOf(ev.pid)} se ha comido un bocata sin querer`.
- Sounds need no new code: the existing `EV.SFX` handler plays `fanta` and `bocata` by name.
- Debug (`hook.debug`):
  - `spawn('vending')` with no x,z uses `world.findWallSpot(Math.random, me.x, me.z, 2, 10)` and passes `{nx, nz}` through `hostSim.debugSpawn(kind, spot.x, spot.z, {nx, nz})`. If no spot is found it returns null. With x,z given it defaults to `nx=0, nz=1`.
  - `spawn('bread')` keeps the default "3 m ahead" behaviour.
  - Add `debug.fanta()` → `hostSim.debugBuff(localId)`.
- `main.js`: add a no-op `fanta() {}` to the initial `hook.debug`.

---

## (c) Tasks, ownership, phases

**Order:** C0 → Phase 1 (W1–W5 in parallel) → Phase 2 (W6) → Phase 3 (W7, verification). One owner per file per phase.

| Phase | Worker | Owns (exclusive) | Acceptance |
|---|---|---|---|
| 0 | **C0 Contracts** | `src/config.js`, `src/net/protocol.js`, stubs `src/sim/entities/{vending,bread}.js`, `tests/unit/smoke.test.js`, `README.md` | Everything in A.1–A.4. `npm test` and `npm run build` green. |
| 1 | **W1 Entities** | `src/sim/entities/vending.js`, `src/sim/entities/bread.js`, new `tests/unit/vendingBread.test.js` | Tests (fake ctx in the style of `newEntities.test.js`, plus `applyBuff` and `heal` recorders): see W1 list. |
| 1 | **W2 Sim core** | `src/sim/hostSim.js`, `src/sim/director.js`, `tests/unit/hostSim.test.js`, `tests/unit/simFeatures.test.js`, new `tests/unit/fantaSim.test.js` | Add inert fakes `vending` and `bread` to `fakeEntities()` and `makeModules()` so the existing timelines stay green. If an rng-dependent expectation still shifts, pass a cfg with `VENDING.MAX:0, BREAD.MAX:0` in the affected tests. See the W2 list. |
| 1 | **W3 Client logic** | `src/game/interaction.js`, `src/player/controller.js`, `tests/unit/player.test.js` (append) | See the W3 list. |
| 1 | **W4 Render** | `src/render/models.js`, `src/render/entityViews.js` | Build passes. `grep -n "'/assets" src/render` is empty. Debug-spawning 2 vendings and 6 breads causes no console errors (checked in Phase 3). Bread shares its geometry. |
| 1 | **W5 UI/audio** | `src/ui/hud.js`, `src/ui/styles.css`, `src/audio/synth.js` | Build passes. `grep innerHTML src/ui/hud.js` is empty. `synthesize('fanta')` and `synthesize('bocata')` are recipe hits (not `unknown`), checked by reading the code since OfflineAudioContext is not in Node. |
| 2 | **W6 Integration** | `src/game/clientGame.js`, `src/main.js`, new `tests/unit/integration3.test.js`, README checklist section | See the W6 list. |
| 3 | **W7 Verify** | any file, with sequential fixes only | `npm test`, `npm run build`, the manual checklist (e), and optionally `tests/e2e/fanta.spec.js`. |

**W1 tests:**
- vending:
  - create from `nx=1,nz=0` gives `ry = π/2`;
  - interact gives `cooldown`, one `applyBuff(pid,'fanta',10000,1.5)` and `sfx fanta`, and returns true;
  - a second interact during cooldown returns false with no buff;
  - after 10 s of updates `s==='ready'` and `c===0`; `c` counts down (10→1);
  - a dead player is a no-op;
  - it despawns when every player is more than 100 m away.
- bread:
  - interact at hp 50 gives `heal(pid,20,'bocata')`, `s='eaten'`, `sfx bocata`, and the next `update` returns false;
  - at hp 100 it returns false, stays `idle`, and emits nothing;
  - a second interact on an eaten bread is false;
  - it despawns on distance and on `LIFETIME_MS`.

**W2 tests (real HostSim, manual clock):**
- `applyBuff`:
  - emits a broadcast `buff{pid,name,kind,ms,mult}`;
  - calling it twice refreshes `until` (it is `now+ms` from the 2nd call) and does not double `mult`;
  - it is cleared on `startRound` and on death.
- `heal`: 50 + 20 gives 70; 90 + 20 is capped at 100 with `amount:10`; a dead player is a no-op.
- The speed check:
  - without a buff, a 100 ms step of 1.6 m (just above `7*0.1*1.5+0.5 = 1.55`) is rejected with `setPos`;
  - with a buff the same step is accepted (limit 1.55 → `10.5*0.1*1.5+0.5 = 2.075`);
  - 500 ms after expiry it is still accepted (grace); 1500 ms after expiry it is rejected.
- Interact routing, using the real vending and bread modules through `entityModules` (W1's files may still be stubs, so use local fakes that call `ctx.applyBuff` and `ctx.heal`):
  - out of range is ignored;
  - in range reaches `onInteract`;
  - vending respects `INTERACT_COOLDOWN_MS`.
- Director (stub `findWallSpot` and `findSpawnPoint` to return fixed points):
  - vending: never more than 2 vendings over 10 min;
  - bread: never more than 6 breads;
  - at MAX, no rng is drawn (wrap `ctx.rng` with a counter);
  - bread refills after one is removed.

**W3 tests:**
- With `setSpeedMult(1.5)` and W held for 2 s, the speed is about `WALK_SPEED*1.5` (±5%). With Shift, it is about `RUN_SPEED*1.5`. Back at 1 it is normal speed. NaN gives 1.
- `findInteractTarget`:
  - a ready vending gives the exact prompt and `disabled:false`;
  - a vending in cooldown with `c:7` gives `Espera… 7 s` and `disabled:true`;
  - bread at hp 50 gives `Pulsa E para bocata sin querer`; at hp 100 it gives `Vida al máximo` and `disabled:true`;
  - an `eaten` bread is ignored;
  - non-matching `k` entries are skipped;
  - the existing tests are unchanged, with `disabled:false` added where they deep-equal.

**W6 test (`integration3.test.js`, real HostSim and real modules):**
1. `debugSpawn('vending', x, z, {nx, nz})` at a real `findWallSpot` next to the player, then interact. Expect a `buff` event, `sfx fanta`, and the snapshot ent `s:'cooldown', c:10`. A 2nd player's interact is ignored. After 10 s: `ready`.
2. Fast inputs are accepted while buffed.
3. `debugDamage(pid, 50)`, then bread interact: hp 70, a `heal` event, and the bread is gone from the next snapshot. At full HP: no `heal`, and the bread stays.
4. The director over 5 simulated minutes with 1 player: at most 2 vendings and at most 6 breads.

---

## (d) Risks

| Risk | Mitigation |
|---|---|
| The speed check rejects buffed players (10.5 m/s is exactly the old limit with jitter) | `_speedMult` in the check, plus `BUFF_GRACE_MS` after expiry for lagging inputs. Covered by the W2 test. |
| The client keeps the buff after a round restart or a new controller | Reset in `beginRound`, on death and in `setWorld`. The host also clears `p.buff`. |
| Double consumption of a bread or a double buff from rapid E presses or two players | The host is authoritative: `s` guards in `onInteract` (`eaten`, `cooldown`). The client also hides disabled targets from sending. |
| Pressing E on bread at full HP wastes it | `onInteract` checks hp before consuming; the client sends nothing when `disabled`. |
| `entDeath` misuse would print a Godzilla feed line | Bread is removed through `s='eaten'` plus `update` returning false, never through `killEntity`. |
| New director rng draws shift existing test timelines | Cap checks run before any rng draw; inert fakes; `MAX:0` cfg overrides where needed (W2). |
| Vending overlaps a wallchar or another vending on the same wall | `avoid` lists in both directions; `findWallSpot` needs 6 m of straight wall, and the machine is 1 m wide. |
| Players walk through the machine | Accepted: no entity has collision. The machine is 0.75 m deep against the wall. |
| Dimming one machine dims all of them | Per-instance materials; only the canvas maps are shared. |
| GPU leaks from canvas textures | Maps are module-level cached and flagged `userData.shared`; `disposeTree` skips them. |
| `smoke.test.js` hard-codes the SFX count | C0 updates it to 11. |
| 404 console noise for `fanta.mp3` and `bocata.mp3` | Expected; the synth fallback covers it, and e2e filters sfx 404s. |
| `clientGame.js` changed under the plan | W6 re-reads the file and integrates by behaviour (B.11), not by line numbers. |

---

## (e) Manual checklist (W7)

`npm run build && npm run preview`, then `/?offline=1&autostart=1&name=A&test=1`:
1. `__jambo.debug.spawn('vending')`: a 1.9 m orange machine sits flat on the nearest wall, facing the corridor, with the FANTA glass, label, coin slot and flap visible.
2. Walk up to it. The prompt reads exactly `Pulsa E para comprar fanta sin querer`. Press E:
   - the fizz sound plays;
   - the feed shows `A ha comprado fanta sin querer`;
   - the HUD shows `Fanta ⚡ 10s` counting down;
   - walking and running are visibly faster, with no rubber-banding (`setPos`);
   - the machine dims, and the prompt reads `Espera… N s`; E does nothing.
   After 10 s the buff ends, the HUD pill hides, and the machine relights.
3. `__jambo.debug.damage(50)`, then `spawn('bread')`. A golden baguette bobs and spins at knee height. The prompt reads `Pulsa E para bocata sin querer`. Press E:
   - the crunch sound plays;
   - the feed shows `A se ha comido un bocata sin querer`;
   - the HP is 70;
   - the bread vanishes.
   At 100 HP a bread shows `Vida al máximo`, and E leaves it in place.
4. BC two-tab: B sees A's feed lines and the bread disappearing, and does **not** get A's speed boost.
5. Let the game run for 3 minutes: breads appear near the players (never more than 6), and machines appear on walls (never more than 2).
6. `BASE_PATH=/jambo-rooms/ npm run build`: no new 404s except the optional `fanta.mp3` and `bocata.mp3`.
