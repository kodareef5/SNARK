// Export only the ordinary SNARK parts in the yard. The core pack stays on the development server.
import { readFileSync, writeFileSync } from "node:fs";
import { lodVertices, parsePack, readIndices, VERTEX_BYTES } from "../../shared/pack/pack.ts";
const pack = parsePack(readFileSync(process.argv[2]!));
const pieces: Record<string, unknown> = {};
for(const name of ["foundation_metal","ceiling_metal","wall_metal","doorframe_metal","windowframe_metal","pillar_metal","roof_metal","patrol_jeep","grayzer_driveway","storage_large","forge_lit","smithy","metal_rock_1"]){
  const m=pack.header.meshes.find(v=>v.id==="core:"+name)!;
  const l=m.lods[name==="patrol_jeep"?Math.min(2,m.lods.length-1):0]!, data=lodVertices(pack,l), view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const p:number[]=[],c:number[]=[];
  for(let v=0;v<l.vertexCount;v++){
    for(let k=0;k<3;k++) p.push(+(m.center[k]!+m.half[k]!*view.getInt16(v*VERTEX_BYTES+k*2,true)/32767).toFixed(5));
    const i=data[v*VERTEX_BYTES+6]!*4;
    if (i >= 960) c.push(...([[110,131,140],[52,68,76],[207,149,65],[77,105,111],[55,84,98],[81,203,194]][i/4-240] ?? [90,106,116]));
    else c.push(...pack.palette.subarray(i,i+3));
  }
  pieces[name]={p,c,f:Array.from(readIndices(pack,l))};
}
writeFileSync(process.argv[3]!,JSON.stringify(pieces));
