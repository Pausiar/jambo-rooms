# Jambo Rooms

Juego cooperativo en primera persona por habitaciones infinitas de pasillos amarillos. Hasta 8 jugadores por sala.

## Objetivo

Encontrad las 10 piezas (Hadoop, Flink, Hive, HBase, Pig, Chukwa, Tajo, Mahout, Tez y Flume) repartidas por el laberinto. Cada pieza se recoge al pasar a menos de 1,5 m o pulsando E cerca de ella. Cuando el equipo reúne las 10 se gana la partida.

## Controles

- `WASD`: moverse; `Shift`: correr; ratón: mirar.
- `E`: interactuar y recoger piezas.
- `Enter`: abrir el chat. `Enter` envía y `Esc` cancela.
- `F`: modo espectador (al estar eliminado).

## Personajes

- **Reloj**: ya no mata por mirarlo. Acércate y pulsa E: la manecilla gira mientras suena el audio (8 s) y, cuando suena la parte fuerte del final, 50 % te da una pieza que aún no tengáis o 50 % te avisa de que corras: 15 s para alejarte 25 m del reloj o mueres.
- **Godzilla** (perseguidor): con un cojín lo derribas.
- **Pie de Nutella**: aparece cerca y, si te toca, te cubre la pantalla de nutella durante unos segundos. No hace daño.
- **Wall WhatsApp**: en una pared; pulsa E para que aparezca un **007** que te sigue y dispara al Godzilla cercano. El 007 desaparece si mueres o si el Godzilla cae.
- **Conejo "Se acabó el silencio"**: aparece a distancia de los jugadores. Pulsa E una vez para que se quite la mascarilla y emita ruidos durante 20 s. No hace daño.

## Objetos

- **Máquina expendedora** (pegada a una pared): pulsa E para comprar Fanta. Te da velocidad ×1,5 durante 10 s. Después la máquina necesita 10 s para recuperarse.
- **Radar**: objeto en el suelo (E para coger), de dos tipos al azar. El radar normal: mientras lo lleva alguien (45 s), a TODOS les sale arriba una barra con un punto del color de cada jugador según la dirección en la que está (centro = delante, extremos = detrás). El radar de piezas: igual, pero la barra marca en blanco las piezas que faltan (hasta 180 m).
- **Monster Mango Loco**: lata en el suelo (E para coger, una por jugador). Con ella en la mano, pulsa E junto al cuerpo de un compañero caído para revivirlo con 60 de vida. Los cuerpos se quedan tumbados en el suelo. Aparece más a menudo cuando hay alguien caído.
- **Taquillas** (escondites) en las paredes: E para meterte. Mientras estás dentro (máx. 12 s, o E para salir) los enemigos te pierden y no te alcanzan los bolígrafos, pero no puedes moverte. Una taquilla ocupada tiembla y luego se enfría 15 s.
- **Marcador final**: al terminar la ronda o ganar sale una tabla con piezas, revivires, muertes, cuándo cayó cada uno y escondites, más premios.
- **Barras de pan** (bocatas en el suelo): pulsa E para comer. Te dan +20 de vida. Si tienes la vida al máximo, no hacen nada.

## Requisitos

- Node.js 22 o superior
- Chrome o Chromium para las pruebas e2e

## Cómo ejecutar

```sh
npm install
npm run dev        # servidor de desarrollo en http://localhost:5173
npm run build      # genera dist/
npm run preview    # sirve dist/ en http://localhost:4173
npm test           # pruebas unitarias (node --test)
npm run e2e        # pruebas end-to-end con Playwright (requiere Chrome)
```

## Parámetros de URL

- `room=<id>`: entra en una sala existente.
- `transport=peer|bc`: `peer` (por defecto) usa PeerJS; `bc` usa BroadcastChannel (mismo navegador, varias pestañas).
- `offline=1`: partida en solitario con transporte local.
- `autostart=1`: salta el menú.
- `name=<nombre>`: nombre del jugador.
- `autojoin=1`: se une a la sala automáticamente.
- `test=1`: modo de pruebas (input sin bloqueo de puntero, `__jambo.test = true`).

## Sonidos

Los archivos de audio van en `public/assets/sfx/` con estos nombres (mp3):

- `clock.mp3`
- `helicopter.mp3`
- `godzilla.mp3`
- `bark_fart.mp3`
- `explosion.mp3`
- `hum.mp3` (opcional)
- `whatsapp.mp3` (ya incluido)

`shot`, `nutella`, `fanta` y `bocata` no tienen archivo: se sintetizan en el navegador. Opcionalmente se pueden añadir `fanta.mp3` y `bocata.mp3` en `public/assets/sfx/`.

Los ruidos del conejo son `public/assets/sfx/noises/noise01.mp3` … `noise11.mp3`. Se cargan de forma perezosa al activarse (no forman parte de la precarga) y se referencian como `noises/noiseNN`.

Si falta un archivo, el juego usa un sonido sintetizado de respaldo.

## Despliegue de assets nuevos

Los assets nuevos van bajo `public/assets/` y se referencian con `import.meta.env.BASE_URL` (nunca con `/assets` a secas), porque GitHub Pages sirve bajo `/jambo-rooms/`. `pages.yml` no cambia.

## Multijugador con PeerJS

El host crea una sala con PeerJS (servidor público de señalización y STUN). Si la conexión falla por NAT sin TURN, el menú muestra un error. El modo `bc` y la partida en solitario no dependen de PeerJS.

Lista de comprobación manual para dos equipos:

- [ ] Crear sala en el equipo A y copiar el enlace de invitación.
- [ ] Unirse desde el equipo B con el enlace.
- [ ] Ver a los dos jugadores en la lista de ambos.
- [ ] Iniciar partida y moverse en ambos equipos.
- [ ] Comprobar el audio posicional con cascos.

Lista de comprobación de la fase 2 (`/?offline=1&autostart=1&name=A&test=1`, con `window.__jambo.debug`):

- [ ] Solo: el HUD muestra `Piezas: 0/10`. `debug.pieces()` lista 10 piezas. Junto a una, aparece `Pulsa E para recoger`; al pulsar E, el registro dice `A ha recogido <nombre>` y el contador sube.
- [ ] Andar a menos de 1,5 m recoge una pieza sola. `debug.collectAll()` muestra `#jr-win` con el tiempo y los 10 nombres.
- [ ] Reloj: `debug.spawn('clock')`, E: la manecilla gira 8 s y al acabar el audio sale `El reloj le ha dado una pieza` o el aviso `¡CORRE! Aléjate 25 m del reloj`.
- [ ] Radar: `debug.spawn('rada')`, E: aparece la barra verde (jugadores) o blanca (piezas) arriba durante 45 s.
- [ ] Cojín: `giveItem()`, `spawn('chaser')` a 8 m y clic: explosión y `A ha derribado al Godzilla`.
- [ ] Pie de Nutella: `spawn('foot')` y quedarse quieto: la capa marrón cubre la pantalla y se desvanece en 10 s.
- [ ] Wall WhatsApp: `spawn('wallchar')`, `Pulsa E para interactuar`, sonido de WhatsApp y un 007 que sigue a unos 2,5 m. Un chaser en vista lo derriba en ~1 s (`El 007 de A ha derribado al Godzilla`).
- [ ] Conejo: `spawn('rabbit')`, E: suenan ruidos posicionales durante 20 s.
- [ ] Chat: Enter abre el chat (lobby y partida), Esc cancela, Enter envía. El nombre sale en el color del jugador. `<img src=x onerror=alert(1)>` se muestra como texto.
- [ ] Dos pestañas: las piezas que recoge uno desaparecen para el otro.

Lista de comprobación de la fase 3 (`/?offline=1&autostart=1&name=A&test=1`, con `window.__jambo.debug`):

- [ ] `debug.spawn('vending')`: una máquina de 1,9 m de Fanta queda pegada a una pared cercana, con el cristal, la etiqueta, la ranura y la bandeja visibles.
- [ ] Junto a la máquina, el aviso dice `Pulsa E para comprar fanta sin querer`. Al pulsar E: suena el sonido de lata, el registro dice `A ha comprado fanta sin querer` y el HUD muestra `Fanta ⚡ 10s` contando. Se anda y corre más rápido sin tirones (`setPos`).
- [ ] Durante el enfriamiento la máquina se apaga, el aviso dice `Espera… N s` y E no hace nada. Tras 10 s el efecto acaba, la pastilla del HUD se oculta y la máquina vuelve a encenderse.
- [ ] `debug.damage(50)`, luego `spawn('bread')`: un bocata dorado gira y flota a la altura de la rodilla. El aviso dice `Pulsa E para bocata sin querer`. Al pulsar E suena el mordisco, el registro dice `A se ha comido un bocata sin querer`, la vida pasa a 70 y el bocata desaparece.
- [ ] Con la vida al máximo, el bocata dice `Vida al máximo` y E no lo gasta.
- [ ] Dos pestañas: B ve las líneas del registro de A, pero no recibe su velocidad extra.
- [ ] Un partido de 3 minutos: aparecen bocatas cerca (nunca más de 6) y máquinas en las paredes (nunca más de 2).

## Despliegue

El despliegue en GitHub Pages lo hace `.github/workflows/pages.yml` (al hacer push a `main`), compilando con `BASE_PATH=/jambo-rooms/`. Hay que activar Pages en Settings → Pages → Source: GitHub Actions.

## Linterna, oscuridad y puntos

- El mapa es más oscuro. Hay zonas con luces apagadas y zonas con luces que parpadean (nunca en la zona de aparición).
- La **linterna** es un objeto muy común en el suelo; se enciende y apaga con **F** y los demás ven el haz.
- Tirar de un cable da **10 puntos**; la **fanta** de la máquina expendedora cuesta **50 puntos**.
- El **Monster Mango Loco** se bebe solo si hay un compañero muerto: uno al azar reaparece a tu lado.

## Instituto, Jaume y La Llosa

- **Zonas de instituto** dentro de las backrooms: paredes de azulejos (1 fila azul, 5 amarillas, 1 azul) y beige liso, techo de cuadrados, taquillas de colores y aulas con mesas, sillas y mesa del profesor. Ahí debes pulsar **R** (reír) cada 20 s o pierdes 10 de vida (aviso rojo arriba a la derecha).
- Si te ríes **dentro de un aula**, aparece **Jaume** en la mesa del profesor: 4 s quieto y luego te persigue. Si te pilla, te enrolla con un cable RJ45 (lo ven todos) y te lleva a **La Llosa**.
- **La Llosa**: pueblo low poly estilo GTA 3 en tercera persona, con las calles reales de OpenStreetMap. Hay una **palanca** al llegar (si la tiras, Jaume enrolla al instante a todos). Sigue las señales hasta el **Ayuntamiento** y coge el **certificado de prácticas** para volver todos a las backrooms. Solo hay perro (bark fart), conejo, **mocete moto** (50 de daño, se cala) y **fuet** (cura todo y te ralentiza 2 s).
- **Gerard** (trompeta, 15 s, sin daño, cooldown 30 s), **pepinillos radiactivos** (todos los mobs aparecen cerca; aguanta 30 s y ganas una pieza) y el easter egg **67** en el chat (cooldown 2 s).
- Sonidos pendientes de archivos reales: `67`, `trompeta`, `moto_rev`, `moto_stall`, `moto_hit`, `jaume`, `risa` (ahora suenan sintéticos; pon `public/assets/sfx/<nombre>.mp3` para sustituirlos).
