// Map frame-relative rigid instances to the drawn suspension pose after
// interpolation. The simulation continues to use level, deterministic slabs.
import { BRONTO_CENTER } from "../../../shared/grayzer.ts";
import { STRUCT_UNITS } from "../../../shared/coords.ts";
import { boneToModel } from "../../../shared/anim/skeleton.ts";
import { quatRotate } from "../../../shared/math/quat.ts";
import type { Characters } from "./characters.ts";
import type { Frame } from "./pass.ts";
import type { ChunkBatch } from "./passes/near-store.ts";
import type { FramePacket } from "./packet.ts";

export const DECK_RUNS = 8;
export const DECK_GLSL = `
uniform vec4 uDeck[${4*DECK_RUNS}];
mat3 onDeck(inout vec3 p) {
  float id = float(gl_InstanceID);
  for (int k = 0; k < ${DECK_RUNS}; k++) {
    int i = k * 4;
    if(uDeck[i+1].w==0.0) break;
    if(id>=uDeck[i].w && id<uDeck[i+1].w) {
      mat3 r = mat3(uDeck[i].xyz,uDeck[i+1].xyz,uDeck[i+2].xyz);
      p = r*p+uDeck[i+3].xyz;
      return r;
    }
  }
  return mat3(1.);
}
`;

// A single mesh draw can span multiple frames and ordinary static pieces.
// Keep the slot ranges so the frame of a neighbour never affects a house.
export function deckUniform(p: FramePacket, buffer:number, first:number, count:number, out:Float32Array):Float32Array {
  out.fill(0);
  const ids=p.deckSlots.get(buffer);
  if(!ids)return out;
  let at=0;
  for(let i=first;i<first+count && at<out.length;){
    const id=ids[i]!,begin=i;
    while(++i<first+count && ids[i]===id) { /* same frame */ }
    const m=id && p.deckPose.get(id);
    if(!m)continue;
    out.set(m,at);out[at+3]=begin-first;out[at+7]=i-first;at+=16;
  }
  return out;
}

// Split only if enough static lots and independent carriers interleave to
// overflow the fixed shader array. Shadows use the same split as geometry.
export function deckEnd(p:FramePacket,buffer:number,first:number,end:number):number {
  const ids=p.deckSlots.get(buffer);
  if (!ids || end-first<=DECK_RUNS) return end;
  let runs=0, prev=0;
  for(let i=first;i<end;i++){
    const gid=ids[i]!;
    if(gid && gid!==prev && ++runs>DECK_RUNS)return i;
    prev=gid;
  }
  return end;
}

const place=new Float64Array(5), local=new Float64Array(3), v=new Float64Array(3);
export function deckPoses(f:Frame,actors:Characters,carrier:number,bronto = -1):void{
  const p=f.packet;
  for(const id of p.deckPose.keys()){
    const frame=f.world.structs.frames.get(id);
    if(!frame?.mount)continue;
    const mount = (frame.mount >>> 2) - 1;
    const chassis = actors.drawnPlace(mount, carrier, place);
    const kind = chassis ? carrier : bronto;
    if (kind < 0) continue;
    const solved = chassis ?? actors.drawnPlace(mount, kind, place);
    const deck=actors.creature(kind)?.rig.sockets.get("deck");
    if(!solved||!deck)continue;
    const {cam}=f, m=p.deckPose.get(id)!;
    const cy=Math.cos(place[3]!),sy=Math.sin(place[3]!),scale=place[4]!;
    const a=frame.yaw*Math.PI/32768,c=Math.cos(a),s=Math.sin(a);
    const x=frame.ox/STRUCT_UNITS-cam.x,y=frame.oy/STRUCT_UNITS-cam.y,z=frame.oz/STRUCT_UNITS-cam.z;
    if(Math.hypot(place[0]!-cam.x-x,place[2]!-cam.z-z)>8)continue;
    for(let j=0;j<3;j++){
      quatRotate(solved.rot,deck.bone*4,j===0?c:j===1?0:-s,j===1?1:0,j===2?c:j===1?0:s,v,0);
      m[4*j]=scale*(cy*v[0]!+sy*v[2]!);
      m[4*j+1]=scale*v[1]!;
      m[4*j+2]=scale*(cy*v[2]!-sy*v[0]!);
    }
    boneToModel(solved,deck.bone,deck.x,deck.y,deck.z + (kind === bronto ? BRONTO_CENTER : 0),local);
    m[12]=place[0]!-cam.x+scale*(cy*local[0]!+sy*local[2]!);
    m[13]=place[1]!-cam.y+scale*local[1]!;
    m[14]=place[2]!-cam.z+scale*(cy*local[2]!-sy*local[0]!);
    for(let j=0;j<3;j++)m[12+j]!-=m[j]!*x+m[4+j]!*y+m[8+j]!*z;
  }
}

const identity=Float32Array.of(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1);
const idsByBatch=new WeakMap<ChunkBatch,Uint32Array>();
const single=new WeakMap<Float32Array,Uint32Array>();

export function registerDeck(p:FramePacket,gid:number,merged?:number):void {
  let m=p.deckPose.get(gid);
  if(!m){
    m=p.deckMatrices[p.deckPose.size]??=new Float32Array(16);
    m.set(identity);
    p.deckPose.set(gid,m);
  }
  if(merged!==undefined){
    let slot=single.get(m);
    if(!slot)single.set(m,slot=new Uint32Array(1));
    slot[0]=gid;
    p.deckSlots.set(merged,slot);
  }
}

export function deckSlots(p:FramePacket,store:Frame["world"]["structs"],id:number,b:ChunkBatch):void{
  const t=store.chunks[id]!;
  if (!t.deckId?.size && (!t.fr || !store.frames.listed(id).some(q => q.mount))) return;
  let ids=idsByBatch.get(b);
  if(!ids||ids.length<b.meshAt)idsByBatch.set(b,ids=new Uint32Array(b.meshAt));
  else ids.fill(0,0,b.meshAt);
  for(let i=0;i<b.meshAt;i++){
    const slot=b.slots[i]!,gid=t.fr?.[slot] || t.deckId?.get(slot);
    if(!gid||!store.frames.get(gid)?.mount)continue;
    ids[i]=gid;
    registerDeck(p,gid);
  }
  p.deckSlots.set(id,ids);
}
