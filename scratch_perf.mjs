import { createWorld } from './src/world/mapgen.js';
const w = createWorld(3);
let t=performance.now(); for (let cx=0;cx<40;cx++) for(let cz=0;cz<40;cz++) w.getChunkData(cx,cz); console.log('chunks 40x40 ms', Math.round(performance.now()-t));
let n=0; t=performance.now(); for (let gx=-400;gx<400;gx++) for(let gz=-400;gz<400;gz++){ n+=w.cellKind(gx,gz);} console.log('cellKind 640k ms', Math.round(performance.now()-t));
