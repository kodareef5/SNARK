// Run from the SNARK root with Bun. Output is a separate pack, never the installed V1.
import { parsePack } from "../../shared/pack/pack.ts";
import { buildPack, unpackMeshes } from "../pack/write.ts";
import { join } from "node:path";
import { writeFileSync,readFileSync } from "node:fs";
import type {Clip, JointTrack} from "../../shared/anim/clip.ts";
const folder=process.argv[2]!;
const source="assets/source/core/creatures/griffin/griffin.snpk";
const pack=parsePack(new Uint8Array(readFileSync(source)));
const mesh=unpackMeshes(pack)[0]!;
const io=(s:string)=>join(folder,s);
if (process.argv[3]==='describe'){
 writeFileSync(io('native.json'),JSON.stringify({rig:pack.header.rigs[0],clips:pack.clips.clips.map(({id,frames,loop})=>({id,frames,loop}))}));
 mesh.lods.forEach((level,i)=>writeFileSync(io('original'+i),level.positions));
} else {
 const clips:Clip[]=pack.clips.clips.map(c=>{
  const name=c.id.split('/')[1]!,path=io(name+'.track');
  if(!Bun.file(path).size)return c;
  const data=new Float32Array(readFileSync(path).buffer.slice(0));
  const count=c.bones*c.frames;
  if(data.length!==count*7)throw Error(name+' invalid track size');
  const rot=data.slice(0,count*4),root=new Float32Array(3*c.frames),joints:JointTrack[]=[];
  for(let bone=0;bone<c.bones;bone++){
   const offsets=bone===0?root:new Float32Array(3*c.frames);
   for(let f=0;f<c.frames;f++)for(let k=0;k<3;k++) offsets[f*3+k]=data[count*4+3*(f*c.bones+bone)+k]!;
   if(bone&&offsets.some(x=>Math.abs(x)>0.00008))joints.push({bone,offsets});
  }
  return {...c,rot,root,joints}
 });
 // Keep the original game-specific utility actions. Fit their wing bases to the new closed pose.
 const idle=clips.find(c=>c.id==="core:griffin/idle")!;
 const wing=pack.header.rigs[0]!.names!.map((n,i)=>n.startsWith("wing_")?i:-1).filter(i=>i>=0);
 for(let i=0;i<clips.length;i++){
  const c=clips[i]!,name=c.id.split("/")[1]!;
  if(Bun.file(io(name+".track")).size)continue;
  const starts=name==="torpor_in"||name==="death", ends=name==="torpor_out";
  if(!starts&&!ends&&!name.startsWith("idle_")&&!["turn","call","startled","run","strut","stalk"].includes(name))continue;
  const tracks=(c.joints??[]).filter(t=>!wing.includes(t.bone));
  for(const bone of wing){
   const before=c.joints?.find(t=>t.bone===bone)?.offsets,after=idle.joints?.find(t=>t.bone===bone)?.offsets;
   const offsets=new Float32Array(3*c.frames);
   for(let f=0;f<c.frames;f++){
    const t=ends?c.frames-1-f:f;
    let w=starts||ends?Math.max(0,1-t/18):1;
    if(name==="idle_mantle")w=Math.max(0,1-Math.min(f,c.frames-1-f)/25);
    w=w*w*(3-2*w);
    const at=(f*c.bones+bone)*4,target=bone*4;
    let dot=0,sq=0;
    for(let k=0;k<4;k++)dot+=c.rot[at+k]!*idle.rot[target+k]!;
    for(let k=0;k<4;k++){
     const a=c.rot[at+k]!*(1-w)+idle.rot[target+k]!*w*(dot<0?-1:1);
     c.rot[at+k]=a;sq+=a*a;
    }
    for(let k=0;k<4;k++)c.rot[at+k]=c.rot[at+k]!/Math.sqrt(sq);
    for(let k=0;k<3;k++)offsets[3*f+k]=(before?.[3*f+k]??0)*(1-w)+(after?.[k]??0)*w;
   }
   tracks.push({bone,offsets});
  }
  clips[i]={...c,joints:tracks.sort((a,b)=>a.bone-b.bone)};
 }
 const lods=mesh.lods.map((l,i)=>({...l,positions:new Float32Array(readFileSync(io('shape'+i)).buffer.slice(0))}));
 const bytes=buildPack([{...mesh,lods,bounds:undefined}],pack.palette,clips,pack.header.rigs);
 const done=parsePack(bytes);
 console.log(done.clips.clips.length, "clips",done.clips.hash,"pack bytes",bytes.length);
 writeFileSync(io("griffin-v2.snpk"),bytes);
}
