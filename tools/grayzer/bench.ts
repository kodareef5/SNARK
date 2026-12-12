// Isolate the moving grid, claims and keyed poses. Tall stacks are synthetic stress
// inputs and bypass play-area limits. This measures no graphics, I/O or other sim.
import { flatWorld } from "../../tests/fixtures/world.ts";
import { Claims } from "../../server/claims.ts";
import { STRUCT_UNITS as U } from "../../shared/coords.ts";
import { keyAt } from "../../shared/world/lattice/frames.ts";

for (const n of [10,128,512,1024]) {
  const {structs,reg}=flatWorld(8);
  new Claims(structs,reg.role);
  const f=structs.frames.make(160*U,10*U,160*U,0,7);
  const key={fr:f.gid,k0:0,k1:0};
  for (let i=0;i<n;i++){
    const kind=reg.index.get("core:ceiling_metal")!;
    const p=Int32Array.of((i%8)*2-7,0,0,Math.floor(i/8)%8*2-7);
    if(!keyAt(reg.forms,kind,p,0,4*Math.floor(i/64),0,key)||
      structs.place(kind,f.gid,key.k0,key.k1,7,123)<0) throw Error("placement "+i);
  }
  const times: number[]=[];
  for(let t=0;t<600;t++){
    const x=Math.round((160+Math.sin(t/70)*5)*U),z=Math.round((160+Math.cos(t/70)*5)*U);
    const t0=performance.now();
    if(!structs.slideFrame(f.gid,x,10*U,z,t*93))throw Error("slide");
    if(t>=100)times.push(performance.now()-t0);
  }
  times.sort((a,b)=>a-b);
  const cross:number[]=[];
  for(let i=0;i<40;i++){
    const t0=performance.now();
    if(!structs.moveFrame(f.gid,(i%2?160:224)*U,10*U,160*U,0))throw Error("cross");
    if(i>=10)cross.push(performance.now()-t0);
  }
  cross.sort((a,b)=>a-b);
  if(f.live!==n)throw Error("lost rows");
  console.log(n+" pieces, same-chunk p50/p95 "+times[250]!.toFixed(3)+"/"+times[475]!.toFixed(3)+" ms, full migration p50/p95 "+cross[15]!.toFixed(3)+"/"+cross[28]!.toFixed(3)+" ms");
}
