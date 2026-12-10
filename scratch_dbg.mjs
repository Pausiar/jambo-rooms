import { createWorld } from './src/world/mapgen.js';
import { createSchool } from './src/world/school.js';
import { CFG } from './src/config.js';
const s = createSchool(2, CFG);
const L = s.layoutAt(-120, -105);
console.log(L.type, JSON.stringify(L.doors));
for (const gx of [-721,-720,-719,-718,-717]) console.log(gx, s.cellKind(gx, -624), s.isSchoolCell(gx,-624));
