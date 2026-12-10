# PLAN4 — Nivel instituto, Jaume, dimensión La Llosa, mobs nuevos

Reglas generales (todo el código nuevo):
- Vanilla ES modules, three.js r1xx ya instalado, Node 22 `node --test "tests/unit/**/*.test.js"`. Textos de cara al jugador en español.
- 1 unidad = 1 m. Yaw 0 mira hacia −Z (`forwardFromYawPitch`: x=−sin(yaw), z=−cos(yaw)). `CFG.CELL = 2` m por celda, `CFG.WALL_H = 3`.
- Los módulos de `src/sim/**` y `src/world/**` (salvo render) son PUROS: sin three, sin DOM. Los de `src/render/**` pueden usar three.
- NO edites archivos que no sean los tuyos (te los listo). Tampoco `src/config.js`: si necesitas constantes, defínelas al principio de tu módulo (yo las muevo después) o recíbelas por parámetro `cfg`.
- Cada agente escribe tests en `tests/unit/<tunombre>.test.js` y los ejecuta (`node --test tests/unit/<tunombre>.test.js`). No dejes la suite completa en rojo (`npm test`).
- No hagas commit ni push; el orquestador integra.

## Contrato del mundo (mismo interfaz que `src/world/mapgen.js` `createWorld(seed)`)
`seed, findWallSpot(rng,cx,cz,minD,maxD,opts), isSolidCell(gx,gz), isSolidAt(x,z), cellOf(x), cellCenter(g), collideCircle(x,z,r), moveCircle(x,z,dx,dz,r), raycast(...), lineOfSight(ax,az,bx,bz), findSpawnPoint(rng,cx,cz,minD,maxD,opts), chunkOf(x), getChunkData(cx,cz) -> {solids,lights,cables}, getCableById(id), getCablesNear(...), spawnPointsAroundOrigin(n)`.
Lee `src/world/mapgen.js` para copiar firmas y comportamiento exactos.

## Dimensiones
- `p.dim` ∈ `'rooms' | 'llosa'` por jugador. Las entidades llevan `ent.dim` (por defecto `'rooms'`). `ctx.alivePlayers()`, `ctx.nearestAlive()` y `ctx.world` ya devuelven SOLO lo de la dimensión de la entidad que se está actualizando (lo hace el host). Los módulos no tienen que hacer nada especial.
- `ctx.sendToLlosa(pid)` : el host envuelve al jugador con un cable RJ45 y lo teletransporta a La Llosa.
- Ayudas del `ctx` que ya existen: `emit, damage, kill, heal, applyBuff, rng, now, players, alivePlayers, nearestAlive, world, spawnEntity, entsOfKind, getEnt, collectPiece, newId`.

## Contrato de entidades (host)
Módulo con `export const KIND`, `create(id, params, ctx)`, `update(ent, dt, ctx)` (devuelve `false` para desaparecer), `toSnap(ent)` -> `{id,k,x,y:0,z,ry,s,...}`, `onInteract(ent, pid, ctx)` -> boolean (si es interactuable). Mira `src/sim/entities/vale.js`, `monster.js`, `bread.js` y `src/sim/entities/steer.js` (`steerToward`). Sonidos por `ctx.emit({e:'sfx', name, x, y:1, z}, null)` (posicional) — los nombres nuevos los registra el orquestador.

## Datos de La Llosa (`src/data/llosa.json`, ya generado desde OpenStreetMap/Nominatim)
Origen (0,0) = Ajuntament (Plaça d'Espanya). x = este, z = sur (norte = −z). `roads: [{n:nombre, c:clase, p:[[x,z],...], closed}]`, `pois: [{n,t,c,p|poly}]` (Ajuntament, Biblioteca, Piscina, Cementeri, Plaça d'Espanya). Extensión total ±1.3 km pero el juego usa solo un recuadro jugable de ±300 m.

## `info` de La Llosa (lo produce llosaWorld, lo consume llosaRenderer)
`world.info = { size: 300 /* semialto m */, spawn:{x,z,yaw}, lever:{x,z,ry}, townHall:{x,z,w,d,h,doorX,doorZ,ry}, certificate:{x,z}, roads:[{n,c,width,p:[[x,z]...]}], plazas:[{n,poly:[[x,z]...]}], buildings:[{x,z,w,d,h,ry,kind:'house'|'block'|'church'|'pool',color:0xRRGGBB,roof:0xRRGGBB}], trees:[{x,z,s}], signs:[{x,z,ry,text,kind:'ayto'|'street'}] }`. Los carteles `kind:'ayto'` (azul, flecha + "AJUNTAMENT") guían desde el spawn hasta el ayuntamiento: cada ~40 m a lo largo de la ruta de calles spawn→ayuntamiento, con flecha en el sentido de la marcha.

## Reparto de archivos
- A1 llosaWorld: `src/world/llosaWorld.js`, `tests/unit/llosaWorld.test.js`.
- A2 llosaRenderer: `src/render/llosaRenderer.js` (+ `tests/unit/llosaRenderer.test.js` con un `info` falso).
- A3 gtaCharacter + cámara: `src/render/gtaCharacter.js`, `src/player/thirdPerson.js`, `tests/unit/thirdPerson.test.js`.
- A4 instituto: `src/world/school.js`, `src/render/schoolMaterials.js`, cambios en `src/world/mapgen.js` y `src/world/chunkRenderer.js` (solo lo necesario), `tests/unit/school.test.js`.
- A5 mobs: `src/sim/entities/{jaume,gerard,moto,fuet,pepinillos}.js`, `src/render/mobViews.js`, `tests/unit/newMobs.test.js`.
- Orquestador: `hostSim.js`, `director.js`, `clientGame.js`, `entityViews.js`, `config.js`, `protocol.js`, `clientSession.js`, `hud.js`, `audio/*`, `interaction.js`, README.
