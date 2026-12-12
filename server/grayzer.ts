import { poseCreatureOn } from "../shared/anim/creature.ts";
import { AnimState, bodySeed, LAYER_COLLECT } from "../shared/anim/pose.ts";
import { SEAT_FLOATS, seatFrame } from "../shared/anim/seat.ts";
import { COLLECT_POWER, COLLECT_PROFILE, COLLECT_REACH, COLLECT_TICKS, GRAYZER_ID } from "../shared/grayzer.ts";
import { TAU } from "../shared/math/scalar.ts";
import { S_EVENT, EVENT_COLLECT } from "../shared/net/protocol.ts";
import { BTN_SECONDARY, MF_OUT, MF_ROOTED, MF_DOWN } from "../shared/sim/character.ts";
import { ACT_NONE } from "../shared/sim/weapon.ts";
import { castWorld, HIT_NODE, HIT_NONE, lookDirection, rayHit } from "../shared/world/ray.ts";
import type { GameServer, Client } from "./game.ts";
import type { Creatures } from "./creatures.ts";
import type { Harvest } from "./harvest.ts";
import type { Items } from "./items.ts";
import type { EntityRecord, Records } from "./records.ts";
import type { ServerWorld } from "./world.ts";
import { statOf, STAT_WEIGHT } from "./survival.ts";

type Notice = (pid: number, text: string) => void;

/** Only a driver supplies aim. The host selects the node and charges the mount for successful pulses. */
export function wireCollector(world: ServerWorld, game: GameServer, records: Records, items: Items, harvest: Harvest, creatures: Creatures, notice: Notice): void {
  const { reg, ents } = world, kind = reg.index.get(GRAYZER_ID), shard = reg.index.get(COLLECT_POWER);
  if (kind === undefined || shard === undefined) return;
  const next = new WeakMap<EntityRecord, number>(), warned = new WeakMap<Client, number>();
  const state = new AnimState(), at = new Float64Array(SEAT_FLOATS), dir = [0,0,0];
  function warn(c: Client, text: string): void {
    if ((warned.get(c) ?? 0) > world.tick) return;
    warned.set(c, world.tick + 60);
    notice(c.pid,text);
  }
  game.players.onMountInput.on((e, c) => {
    if (ents.kind[e] !== kind || !((c.heldButtons | c.pressed) & BTN_SECONDARY) || ents.act[e] !== ACT_NONE) return;
    const rec = records.byPid.get(ents.pid[e]!), tick = world.tick;
    if (!rec || rec.dead || rec.out || !rec.team || c.drive !== e || c.apart || c.ent < 0 || c.closed || !c.active ||
        ((ents.mflags[e]! | ents.mflags[c.ent]!) & (MF_DOWN | MF_OUT | MF_ROOTED)) || (next.get(rec) ?? 0) > tick) return;
    next.set(rec,tick+COLLECT_TICKS);
    const inv = items.inv(rec);
    if (inv.total(shard) < 1) return warn(c,"Load Element shards into Grayzer to power the collector.");
    if (inv.weight(items.table) >= statOf(reg,rec,STAT_WEIGHT,0)) return warn(c,"Unload Grayzer before collecting more.");
    const x=ents.x[e]!, y=ents.y[e]!, z=ents.z[e]!, heading=ents.yaw[e]!, yaw=heading*TAU/65536;
    if (Math.abs(((c.heldYaw-heading+32768)&65535)-32768) > 11900) return;
    const anim=world.anims[kind], socket=anim?.rig.sockets.get("collector");
    if (!anim || !socket) return;
    state.unpack(ents.anim[e]!,ents.cue[e]!);
    // Refresh only the hold part of the neck motion. Releasing the button lets it ease out.
    const age = (tick - state.layerStart) & 255;
    if (state.layer !== LAYER_COLLECT || age >= 46) {
      creatures.cue(e,LAYER_COLLECT,true,state.layer === LAYER_COLLECT && age < 55 ? 30 : 0);
      state.unpack(ents.anim[e]!,ents.cue[e]!);
    }
    state.ridden=true; state.seed=bodySeed(e);
    poseCreatureOn(anim,state,tick,world,x,y,z,yaw);
    seatFrame(anim.rig.solved,socket,x,y,z,yaw,at,0);
    const a=at[0]!, b=at[1]!, d=at[2]!;
    // Check the entire boom as well as the beam so the neck cannot probe through walls.
    const sx=x+Math.sin(yaw)*4.26, sy=y+11.25, sz=z+Math.cos(yaw)*4.26;
    const len=Math.hypot(a-sx,b-sy,d-sz);
    if (!len || castWorld(world,sx,sy,sz,(a-sx)/len,(b-sy)/len,(d-sz)/len,len) !== HIT_NONE) return;
    lookDirection(c.heldYaw,c.heldPitch,dir);
    // The sight stays on the driver's mast as the animated neck dips. A second cast from
    // the intake stops the collector if the sight and the intake see different obstacles.
    const sight=castWorld(world,sx,sy,sz,dir[0]!,dir[1]!,dir[2]!,COLLECT_REACH+12);
    const range=sight===HIT_NONE ? COLLECT_REACH+12 : rayHit.t;
    const tx=sx+dir[0]!*range-a,ty=sy+dir[1]!*range-b,tz=sz+dir[2]!*range-d;
    const distance=Math.hypot(tx,ty,tz);
    if (distance<.05 || tx*Math.sin(yaw)+tz*Math.cos(yaw)<-1) return;
    const dx=tx/distance,dy=ty/distance,dz=tz/distance;
    const hit=castWorld(world,a,b,d,dx,dy,dz,Math.min(distance+.15,COLLECT_REACH)), ref=rayHit.ref;
    const t=hit===HIT_NONE ? Math.min(distance,COLLECT_REACH) : rayHit.t;
    const px=a+dx*t,py=b+dy*t,pz=d+dz*t;
    let paid=false;
    if (hit===HIT_NODE && sight!==HIT_NONE && t<=distance+.15) {
      const chunk=Math.floor(ref/65536), index=ref&65535;
      const node=world.nodeField!.standing(chunk,index), def=reg.defs[node];
      if (def?.type==="node" && def.yields.some(row=>inv.room(reg.index.get(row.item)!,0,items.table)===0)) {
        warn(c,"Grayzer needs free cargo space.");
      } else if (harvest.creature(rec,chunk,index,COLLECT_PROFILE,shard)) {
        paid=true;
        harvest.tellStrike(c,chunk,index,node,px,py,pz,false,false);
      }
    }
    for (const peer of game.clients) {
      if (!peer?.active || peer.closed || peer.ent<0 || Math.hypot(peer.body.x-a,peer.body.y-b,peer.body.z-d)>155) continue;
      const w=game.begin(S_EVENT);
      w.u8(EVENT_COLLECT); w.u32(e); w.u16(kind); w.u8(paid?1:0);
      w.f32(a); w.f32(b); w.f32(d); w.f32(px); w.f32(py); w.f32(pz);
      game.endOwn(peer);
    }
  });
}
