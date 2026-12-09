# Personaje: conejo "Se acabó el silencio" (spec, añadido tras PLAN2)

Imágenes: `public/assets/img/rabbit-masked.png` (estado inicial, con mascarilla) y
`public/assets/img/rabbit-unmasked.webp` (estado activo, sin mascarilla, mostrando la mascarilla en la mano).
Sonidos: `public/assets/sfx/noises/noise01.mp3 … noise11.mp3` (11 ruidos).

Comportamiento (autoridad del host):
- Entidad `rabbit` neutra, quieta, que el director hace aparecer cerca de los jugadores (máx. 1 vivo,
  cada cierto tiempo, 20-45 m del jugador, se retira si todos están a más de 120 m).
- Cerca de él se muestra "Pulsa E para interactuar". Al pulsar E (una sola vez):
  - su sprite cambia a `rabbit-unmasked`;
  - durante 20 s emite ruidos: cada 1-3 s elige uno de los 11 (noise01..11) y los reproduce
    posicionalmente en su posición (evento `sfx` con name `noise01`..`noise11`, o evento `rabbitNoise{n,x,y,z}`);
  - pasados los 20 s vuelve a `rabbit-masked` (silencio) y desaparece tras unos segundos o queda inactivo.
- No hace daño. Cada jugador puede activarlo una vez por aparición.
- Los sonidos se cargan por nombre desde `/assets/sfx/noises/noiseNN.mp3` con `import.meta.env.BASE_URL`,
  con fallback sintetizado (beep corto) si falta el archivo. No añadir los 11 al conjunto de preload
  bloqueante: precarga perezosa al activarse.
