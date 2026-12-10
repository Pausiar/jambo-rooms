import { createWorld } from './src/world/zz_legacy_probe.js';
const w = createWorld(3);
let t=performance.now(); for (let cx=0;cx<40;cx++) for(let cz=0;cz<40;cz++) w.getChunkData(cx,cz); console.log('LEGACY chunks 40x40 ms', Math.round(performance.now()-t));
t=performance.now(); let n=0; for (let gx=-400;gx<400;gx++) for(let gz=-400;gz<400;gz++){ n+=w.isSolidCell(gx,gz)?1:0;} console.log('LEGACY isSolid 640k ms', Math.round(performance.now()-t));
