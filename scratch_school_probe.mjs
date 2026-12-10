import { createWorld } from './src/world/mapgen.js';
import { KIND } from './src/world/school.js';
for (const seed of [1,2,3]) {
  const w = createWorld(seed);
  let schoolRegions=0, classrooms=0, lockers=0, bad=0, unreach=0, teachers=0, tBlock=0, checked=0;
  for (let rx=-10; rx<10; rx++) for (let rz=-10; rz<10; rz++) if (w.isSchool(rx*96+1, rz*96+1)) schoolRegions++;
  for (let bx=-170; bx<170; bx++) for (let bz=-170; bz<170; bz++) {
    const x = (bx*6+3)*2, z=(bz*6+3)*2;
    const cl = w.classroomAt(x,z);
    if (w.blockKindAt(x,z)==='locker') lockers++;
    if (!cl) continue;
    classrooms++;
    if (cl.teacher) teachers++;
    // BFS from interior centre
    const sx = bx*6+3, sz = bz*6+3;
    const seen = new Set([sx+','+sz]); const q=[[sx,sz]]; let reached=false;
    const inBlock=(gx,gz)=>gx>=bx*6&&gx<bx*6+6&&gz>=bz*6&&gz<bz*6+6;
    const lim=bx*6-8, lim2=bx*6+14, lz=bz*6-8, lz2=bz*6+14;
    while(q.length){ const [gx,gz]=q.pop(); if(!inBlock(gx,gz)){reached=true;break;}
      for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) { const nx=gx+dx,nz=gz+dz; const k=nx+','+nz;
        if(seen.has(k)||nx<lim||nx>lim2||nz<lz||nz>lz2) continue; if(w.isSolidCell(nx,nz)) continue; seen.add(k); q.push([nx,nz]); } }
    checked++; if(!reached) unreach++;
    // teacher cell solid & kind
    if (cl.teacher) { const g=Math.floor(cl.teacher.x/2), h=Math.floor(cl.teacher.z/2); if(!w.isSolidCell(g,h)) bad++; }
  }
  console.log({seed, schoolRegions, classrooms, lockers, teachers, checked, unreach, teacherNotSolidBad: bad});
}
