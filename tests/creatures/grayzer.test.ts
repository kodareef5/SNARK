import { expect } from "bun:test";
import { test } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { takeInHand, wood, WOOD_SPAWN, woodNode } from "../fixtures/gather.ts";
import { camp, id, pilot, ride, tame, press, pos, restart, screen, tap, look } from "../kit/kit.ts";
import { BTN_PRONE, BTN_MOD, BTN_SECONDARY, BTN_CROUCH, BTN_USE } from "../../shared/sim/character.ts";
import { writeJoin, writeRest } from "../../shared/net/place.ts";
import { poseOf } from "../../shared/world/lattice/frames.ts";
import { keyOf } from "../fixtures/house.ts";
import { CMD_PLACE, RESULT_OK, EVENT_COLLECT } from "../../shared/net/protocol.ts";

test("Grayzer has five game meshes, a driver and an articulated harvester",()=>{
  const {header,clips}=corePack(), name="core:grayzer";
  expect(header.meshes.find(m=>m.id===name)!.lods.map(l=>l.indexCount/3)).toEqual([59468,21868,5568,1566,476]);
  const rig=header.rigs.find(r=>r.id===name)!;
  for(const key of ["seat","deck","collector","hind_foot_l","fore_foot_r"])expect(rig.sockets!.some(s=>s.name===key)).toBe(true);
  for(const key of ["idle","walk","run","beam","attack","death"])expect(clips.index.has(name+"/"+key)).toBe(true);
});

test("a powered collector gathers real ore only while a driver has shards",()=>{
  const {h,ada}=camp({tribe:"Survey",place:{map:wood([{kind:"core:metal_rock",x:160,z:190,variant:0}]),at:()=>WOOD_SPAWN}});
  const {rec,e}=tame(h,ada,"grayzer");
  ride(h,ada,e);
  const p=pilot(h,ada), ents=h.world.ents, bag=h.host.items.inv(rec);
  ents.yaw[e]=0;p.yaw=0;p.pitch=-.38;
  h.run(1000);
  const target=woodNode(h,0);
  p.buttons=BTN_SECONDARY;
  h.run(500);
  const hits=h.host.harvest!.hits;
  expect(hits).toBe(0);
  const shard=id("element_shard");
  h.host.items.mint(rec,shard,2);
  p.pitch=0;
  h.run(650);
  expect(bag.total(shard)).toBe(2);
  const rock=h.world.nodeField!.store.chunks[target.chunk]!.hp;
  const before=rock[target.index]!;
  p.pitch=-.38;
  let flashes=0;
  h.run(1700,()=>{
    for(const ev of ada.events) if(ev.kind===EVENT_COLLECT) flashes+=ev.reason??0;
  });
  expect(rock[target.index]!).toBeLessThan(before);
  expect(h.host.harvest!.hits).toBe(2);
  expect(bag.total(shard)).toBe(0);
  expect(bag.total(id("ore"))).toBeGreaterThan(0);
  expect(flashes).toBeGreaterThan(0);
});

test("the driver pays once for a replicated deck and can stand on its moving foundations",()=>{
  const {h,ada}=camp({tribe:"Survey",place:{map:wood([]),at:()=>WOOD_SPAWN}});
  const {rec,e}=tame(h,ada,"grayzer");
  ride(h,ada,e);
  const {ents,structs}=h.world,p=pilot(h,ada), bag=h.host.items.inv(rec);
  ents.yaw[e]=0;p.yaw=0;
  h.run(600);
  press(h,ada,BTN_CROUCH);
  expect(structs.frames.carried.size).toBe(0);
  const plates=h.reg.pieceItem[id("foundation_metal")]!;
  h.host.items.mint(rec,plates,20);
  expect(bag.total(plates)).toBe(20);
  h.run(1200);
  press(h,ada,BTN_CROUCH);
  expect(structs.frames.carried.size).toBe(1);
  const f=[...structs.frames.carried][0]!;
  expect(f.live).toBe(10);
  expect(f.carrier).toBe(rec.pid);
  expect(bag.total(plates)).toBe(10);
  const old=f.oz;
  p.moveZ=1;
  h.run(1800);
  p.moveZ=0;
  h.run(700);
  expect(f.oz-old).toBeGreaterThan(500);
  expect(f.oz).toBe(Math.round(512*ents.z[e]!));
  expect(ada.world!.structs.frames.get(f.gid)?.oz).toBe(f.oz);
  press(h,ada,BTN_CROUCH);
  expect(bag.total(plates)).toBe(10);
  press(h,ada,BTN_USE);
  h.run(900);
  expect(ada.driving).toBe(-1);
  expect(pos(h,ada).y).toBeCloseTo(f.oy/512,1);
  p.pitch=.3;
  press(h,ada,BTN_USE);
  h.run(900);
  expect(ada.driving).toBe(e);
});

test("a refused build rolls back every panel and charges nothing",()=>{
  const {h,ada}=camp({tribe:"Survey",place:{map:wood([]),at:()=>WOOD_SPAWN},rules:{PerPlatformMaxStructuresMultiplier:.01}});
  const {rec,e}=tame(h,ada,"grayzer");
  ride(h,ada,e);
  h.run(550);
  const s=h.world.structs, count=s.count, plates=h.reg.pieceItem[id("foundation_metal")]!, bag=h.host.items.inv(rec);
  h.host.items.mint(rec,plates,10);
  press(h,ada,BTN_CROUCH);
  expect(s.count).toBe(count);
  expect(s.frames.carried.size).toBe(0);
  expect(bag.total(plates)).toBe(10);
  h.host.shutdown();
});

test("normal building, cargo and the moving frame survive a border and a save",()=>{
  const {h,ada,me}=camp({save:true,tribe:"Survey",place:{map:wood([]),at:()=>WOOD_SPAWN},items:{piece_wall_metal:1,piece_storage_box:1}});
  const {rec,e}=tame(h,ada,"grayzer");
  ride(h,ada,e);
  const {ents,structs}=h.world,p=pilot(h,ada);
  ents.yaw[e]=0;p.yaw=0;
  h.run(600);
  h.host.items.mint(rec,id("piece_foundation_metal"),10);
  press(h,ada,BTN_CROUCH);
  const f=[...structs.frames.carried][0]!;
  expect(f?.live).toBe(10);
  press(h,ada,BTN_USE);
  h.run(700);
  expect(h.host.balls.refusal(me,e,0)).toContain("deck");
  const got:number[]=[];
  ada.onPlaced=a=>{got.push(a.code);};
  const [k0,k1]=keyOf("wall_metal",1,0,0,0);
  takeInHand(h,ada,id("piece_wall_metal"));
  ada.command(CMD_PLACE,w=>writeJoin(w,0,f.gid,k0,k1));
  h.run(300);
  expect(got).toEqual([RESULT_OK]);
  expect(f.live).toBe(11);
  const [b0,b1]=keyOf("foundation_metal",-1,1,0,0);
  const floor=structs.refAt(f.gid,b0,b1);
  takeInHand(h,ada,id("piece_storage_box"));
  ada.command(CMD_PLACE,w=>writeRest(w,0,floor,f.ox-768,f.oz+768,0));
  h.run(400);
  expect(got).toEqual([RESULT_OK,RESULT_OK]);
  const ref=[...structs.deck.of(f.gid).keys()][0]!;
  expect(ref).toBeGreaterThan(0);
  const box=h.host.fixtures.ensure(ref);
  h.host.items.mint(box,id("wood"),5);
  p.pitch=.35;
  press(h,ada,BTN_USE);h.run(900);
  expect(ada.driving).toBe(e);
  p.moveZ=1;
  h.run(17600);
  p.moveZ=0;
  h.run(800);
  expect(f.oz/512).toBeGreaterThan(193);
  expect(ref).not.toBe(box.at);
  expect(structs.deck.at(box.at)?.fr).toBe(f.gid);
  const remote=ada.world!.structs;
  expect(remote.frames.get(f.gid)?.oz).toBe(f.oz);
  expect(remote.refAt(f.gid,k0,k1)).toBe(structs.refAt(f.gid,k0,k1));
  expect(remote.chunks[box.at>>>16]!.z[box.at&65535]).toBeCloseTo(f.oz/512+1.5,1);
  const next=restart(h),loaded=next.world.structs.frames.get(f.gid)!;
  expect([loaded.oz,loaded.carrier,loaded.live]).toEqual([f.oz,rec.pid,11]);
  const kept=next.host.fixtures.find(box.at)!;
  expect(kept.pid).toBe(box.pid);
  expect(next.host.items.inv(kept).total(id("wood"))).toBe(5);
  next.host.shutdown();
});

test("the whole app renders the powered boom with a fitted platform and clears it at death",()=>{
  const {h,ada}=camp({tribe:"Survey",screen:true,place:{map:wood([{kind:"core:metal_rock",x:160,z:190,variant:0}]),at:()=>WOOD_SPAWN}});
  const {rec,e}=tame(h,ada,"grayzer");
  const view=screen(h,ada),{app}=view;
  tap(h,view,"Escape");
  look(h,ada,e);
  tap(h,view,"KeyE");h.run(650);
  expect(ada.driving).toBe(e);
  const p=pilot(h,ada);
  h.world.ents.yaw[e]=0;
  p.yaw=0;p.pitch=-.38;
  h.host.items.mint(rec,id("element_shard"),4);
  h.host.items.mint(rec,id("piece_foundation_metal"),10);
  h.run(600);
  expect(app.hud.prompt).toContain("C fit deck");
  tap(h,view,"KeyC");
  expect(h.world.structs.frames.carried.size).toBe(1);
  let peak=0, motion=0;
  app.mouseButton(2,true);
  h.run(1200,()=>{
    peak=Math.max(peak,app.scene!.collector.count);
    for (const m of app.scene!.packet.deckPose.values()) {
      motion=Math.max(motion,Math.abs(m[13]!),Math.abs(m[1]!),Math.abs(m[9]!));
    }
  });
  expect(motion).toBeGreaterThan(.001);
  app.mouseButton(2,false);
  expect(peak).toBeGreaterThan(2);
  expect(h.host.items.inv(rec).total(id("ore"))).toBeGreaterThan(0);
  h.run(700);
  expect(app.scene!.collector.count).toBe(0);
  h.host.survival.hurt(rec,1e7,0);
  h.run(300);
  expect(h.world.structs.frames.carried.size).toBe(0);
  expect(ada.world!.structs.count).toBe(0);
  h.host.shutdown();
});

test("the boom cannot collect through a wall, and a high obstruction stops the deck",()=>{
  const {h,ada,me}=camp({tribe:"Survey",place:{map:wood([{kind:"core:metal_rock",x:160,z:190,variant:0}]),at:()=>WOOD_SPAWN}});
  const {rec,e}=tame(h,ada,"grayzer");
  const {ents,structs}=h.world,p=pilot(h,ada);
  ride(h,ada,e);
  ents.yaw[e]=0;
  p.yaw=0;p.pitch=-.38;
  h.run(600);
  h.host.items.mint(rec,id("piece_foundation_metal"),10);
  press(h,ada,BTN_CROUCH);
  const f=[...structs.frames.carried][0]!,y=ents.y[e]!;
  expect(f.live).toBe(10);
  const wall=structs.add(id("wall_metal"),160,y+5,181,0,me.team,1200);
  h.host.items.mint(rec,id("element_shard"),3);
  p.buttons=BTN_SECONDARY;
  h.run(1150);
  expect(h.host.harvest!.hits).toBe(0);
  expect(h.host.items.inv(rec).total(id("element_shard"))).toBe(3);
  p.buttons=0;
  structs.remove(wall);
  const beam=structs.add(id("ceiling_metal"),160,y+13,169,0,me.team,1200);
  const before=f.oz;
  p.moveZ=1;
  h.run(3300);
  expect(f.oz-before).toBeLessThan(5*512);
  expect(f.oz).toBe(Math.round(ents.z[e]!*512));
  const stopped=f.oz;
  structs.remove(beam);
  h.run(1200);
  expect(f.oz-stopped).toBeGreaterThan(512);
  h.host.shutdown();
});

import { COMPACT } from "../../content/vehicles/compact.ts";
import { createVehicle, stepVehicle } from "../../shared/sim/vehicle-chassis.ts";
import { StaticVehicleWorld } from "../../shared/world/vehicle.ts";
import { castWorld, HIT_STRUCTURE, rayHit } from "../../shared/world/ray.ts";
import { vehicleSurfaceAt } from "../../shared/world/vehicle-surface.ts";
import { DECK_TOP, DRIVE_RUN } from "../../shared/grayzer.ts";

test("X unfolds a continuous two-lane driveway, holds the brake, stows and stays out of inventory",()=>{
  const {h,ada}=camp({tribe:"Ramp",place:{map:wood([]),at:()=>WOOD_SPAWN}});
  const {rec,e}=tame(h,ada,"grayzer");
  ride(h,ada,e);
  const {ents,structs}=h.world,p=pilot(h,ada);
  ents.yaw[e]=0;p.yaw=0;
  h.run(600);
  h.host.items.mint(rec,id("piece_foundation_metal"),10);
  press(h,ada,BTN_CROUCH);h.run(1200);
  const f=[...structs.frames.carried][0]!, ground=f.oy/512-DECK_TOP;
  expect(f.mount).toBe((e+1)*4);
  const drive=id("grayzer_driveway");
  expect(h.reg.pieceItem[drive]).toBe(0);
  press(h,ada,BTN_PRONE);h.run(1200);
  expect(f.mount&1).toBe(1);
  expect(ada.world!.structs.frames.get(f.gid)?.mount).toBe(f.mount);
  const ramp=[...structs.deck.of(f.gid).keys()][0]!;
  expect(structs.chunks[ramp>>>16]!.kind[ramp&65535]).toBe(drive);
  for(const world of [h.world,ada.world!])for(const lane of [-2.6,-1.5,0,1.5,2.6])for(let n=1;n<84;n++){
    const u=n/84,px=f.ox/512+lane,pz=f.oz/512-12-u*DRIVE_RUN;
    const hit=castWorld(world,px,ground+12,pz,0,-1,0,14);
    expect(hit).toBe(HIT_STRUCTURE);
    expect(rayHit.ref).toBe(ramp);
    expect(vehicleSurfaceAt(world,hit,rayHit.ref).id).toBe("grayzer_tread");
    expect(rayHit.t).toBeCloseTo(12-DECK_TOP*(1-u),2);
  }
  const car=createVehicle(COMPACT,f.ox/512-1.5,ground,f.oz/512-49);
  const road=new StaticVehicleWorld(h.world);
  let best=0;
  // Approach at garage speed and brake once all four wheels clear the crest.
  for(let i=0;i<360;i++){
    const stop=car.z>=f.oz/512-8;
    stepVehicle(car,{throttle:!stop&&car.vz<6?1:0,steer:0,brake:stop?1:0,handbrake:stop},COMPACT,road);
    best=Math.max(best,car.y-ground);
  }
  expect(best).toBeGreaterThan(9.9);
  expect(car.z-f.oz/512).toBeGreaterThan(-8);
  expect(car.z-f.oz/512).toBeLessThan(0);
  expect(Math.abs(car.vz)).toBeLessThan(.1);
  expect(Math.abs(car.pitch)).toBeLessThan(.12);
  expect(car.y-ground).toBeCloseTo(DECK_TOP,1);
  const old=f.oz;
  p.moveZ=1;h.run(900);p.moveZ=0;h.run(500);
  expect(f.oz).toBe(old);
  expect(h.host.setSetting("GrayzerDriveway","False")).toBe("");
  press(h,ada,BTN_PRONE);h.run(1200);
  expect(structs.deck.of(f.gid).size).toBe(0);
  press(h,ada,BTN_PRONE);h.run(1250);
  expect(structs.deck.of(f.gid).size).toBe(0);
  p.moveZ=1;h.run(1200);
  expect(f.oz-old).toBeGreaterThan(512);
  h.host.shutdown();
});

test("the head post costs one pillar and an admin may raise the build ceiling from five to ten storeys",()=>{
  const {h,ada}=camp({tribe:"Crown",place:{map:wood([]),at:()=>WOOD_SPAWN},rules:{bAllowPlatformSaddleMultiFloors:true,GrayzerMaxFloors:5}});
  const {rec,e}=tame(h,ada,"grayzer");
  ride(h,ada,e);
  const {ents,structs}=h.world,p=pilot(h,ada);
  ents.yaw[e]=0;p.yaw=0;h.run(600);
  const pillar=id("piece_pillar_metal");
  h.host.items.mint(rec,id("piece_foundation_metal"),10);
  h.host.items.mint(rec,pillar,2);
  press(h,ada,BTN_CROUCH);h.run(1200);
  const f=[...structs.frames.carried][0]!;
  press(h,ada,BTN_MOD);h.run(1200);
  expect(f.live).toBe(11);
  expect(f.mount&2).toBe(2);
  press(h,ada,BTN_MOD);h.run(1200);
  expect(h.host.items.inv(rec).total(pillar)).toBe(1);
  const check=(floor:number)=>h.host.build.limits.words(id("ceiling_metal"),f.ox/512+1.5,f.oy/512+3*floor-.125,f.oz/512-1.5,f,rec.team);
  expect(check(5)).toBeFalsy();
  expect(check(6)).toBeTruthy();
  expect(h.host.setSetting("GrayzerMaxFloors","10")).toBe("");
  expect(check(10)).toBeFalsy();
  expect(check(11)).toBeTruthy();

  // The full-width approach uses ordinary parts. Exchange the forward
  // foundations for slopes where their low edges share a cell.
  const support=h.host.build.support;
  const fit=(part:string,i:number,j:number,lvl:number)=>{
    const kind=id(part),[k0,k1]=keyOf(part,i,j,lvl,0),pt={x:0,y:0,z:0,yaw:0,tw:0};
    poseOf(f,k0,k1,h.reg.forms,kind,pt);
    expect(h.host.build.limits.words(kind,pt.x/512,pt.y/512,pt.z/512,f,rec.team)).toBeFalsy();
    expect(support.stabilityAt(kind,f.gid,k0,k1)).toBeGreaterThanOrEqual(0);
    const ref=structs.place(kind,f.gid,k0,k1,rec.team,h.reg.maxHp[kind]!);
    expect(ref).toBeGreaterThanOrEqual(0);
    return ref;
  };
  for (const i of [-1,1]) {
    for (const j of [-3,-1,1]) structs.remove(structs.refAt(f.gid,...keyOf("foundation_metal",i,j,0,0)));
    fit("ceiling_metal",i,9,12);
    for (const step of [0,1,2,3,5,4]) fit("roof_metal",i,2*step-3,2*step);
  }
  h.run(1100);
  expect(f.live).toBe(19);
  press(h,ada,BTN_PRONE);h.run(1200);
  expect(f.mount&1).toBe(1);
  const car=createVehicle(COMPACT,f.ox/512-1.5,f.oy/512-DECK_TOP,f.oz/512-52);
  const road=new StaticVehicleWorld(h.world);
  for(let i=0;i<420 && car.z<f.oz/512+16;i++){
    stepVehicle(car,{throttle:1,steer:0,brake:0,handbrake:false},COMPACT,road);
  }
  expect(car.z-f.oz/512).toBeGreaterThan(15);
  expect(car.y-f.oy/512).toBeGreaterThan(9.5);
  expect(car.grounded).toBe(false);
  h.host.shutdown();
});
