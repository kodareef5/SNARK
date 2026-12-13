import { listener } from "../fixtures/module.ts";
import { fieldsModule, strangerShell } from "../fixtures/fields.ts";
import { skyEye } from "../fixtures/eye.ts";
import { expect } from "bun:test";
import { test } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { wood, WOOD_CHUNK, WOOD_SPAWN, woodNode } from "../fixtures/gather.ts";
import { V_HEALTH } from "../../shared/sim/vitals.ts";
import { camp, creature, id, pilot, ride, tame, press, pos, restart, survivor, put, type CampOptions } from "../kit/kit.ts";
import { BTN_PRONE, BTN_MOD, BTN_SPRINT, BTN_SECONDARY, BTN_CROUCH, BTN_USE } from "../../shared/sim/character.ts";
import { EVENT_COLLECT } from "../../shared/net/protocol.ts";
import { STRUCT_UNITS as U } from "../../shared/coords.ts";
import { DECK_COST, DECK_TOP, DRIVE_BACK, DRIVE_RUN } from "../../shared/grayzer.ts";
import { castWorld, HIT_STRUCTURE, rayHit } from "../../shared/world/ray.ts";
import { vehicleSurfaceAt } from "../../shared/world/vehicle-surface.ts";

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
  h.host.shutdown();
});

function collector() {
  const mod = fieldsModule(), gain = listener("harvest", ["item.gain"]);
  const ore = { kind: "core:metal_rock", x: 160, z: 190, variant: 0 };
  const { h, ada, me } = camp({
    tribe: "Survey", host: { modules: [mod.def, gain.def] },
    place: { map: wood([ore, { kind: "core:tree", x: 156, z: 190, variant: 2 }]), at: () => WOOD_SPAWN },
  });
  const { rec, e } = tame(h, ada, "grayzer");
  ride(h, ada, e);
  const p = pilot(h, ada), shard = id("element_shard");
  h.world.ents.yaw[e] = p.yaw = 0;
  p.pitch = -.38;
  h.run(1000);
  h.host.items.mint(rec, shard, 3);
  const bag = h.host.items.inv(rec);
  const fire = () => {
    p.buttons = BTN_SECONDARY;
    h.run(170);
    p.buttons = 0;
    h.run(500);
  };
  return { h, ada, me, e, rec, shard, bag, fire, fields: mod.heard.m!.fields, gain: gain.heard };
}

test("a driver aiming beside a tree cannot collect it as the head swings", () => {
  const { h, ada, e, bag, shard } = collector();
  const rider = h.client(ada)!;
  rider.heldYaw = 65536 - 1800;
  rider.heldPitch = -3950;
  rider.heldButtons = BTN_SECONDARY;
  h.server.players.onMountInput.emit(e, rider);
  expect(bag.total(shard)).toBe(3);
  expect(h.host.harvest!.hits).toBe(0);
  h.host.shutdown();
});

test("a full Grayzer leaves the node and charge alone", () => {
  const { h, fire, rec, bag, shard } = collector();
  h.host.items.mint(rec, id("waterskin"), bag.bag);
  expect(bag.free()).toBe(-1);
  fire();
  expect(bag.total(shard)).toBe(3);
  expect(h.host.harvest!.hits).toBe(0);
  h.host.shutdown();
});

test("a hostile shell stops the collector before it spends a shard", () => {
  const { h, fields, fire, me, bag, shard } = collector();
  const shield = strangerShell(160, 2, 190, 6);
  const barrier = fields.raise(shield) as number;
  h.run(400);
  fire();
  expect(h.host.harvest!.hits).toBe(0);
  expect(bag.total(shard)).toBe(3);
  expect(h.host.fieldEngine.view(barrier)!.left).toBe(shield.pool);
  fields.remove(barrier);
  fields.raise({ ...shield, owner: me.team });
  h.run(400);
  fire();
  expect(h.host.harvest!.hits).toBe(1);
  expect(bag.total(shard)).toBe(2);
  h.host.shutdown();
});

test("a sky eye sees a collector beam only when both ends are visible", () => {
  const { h, ada, fields, fire, me, e } = collector();
  const bob = survivor(h, "bob", { at: { x: 180, z: 160 } });
  const watcher = h.client(bob)!;
  watcher.admin = false;
  const eye = skyEye(h, { x: 160, y: 80, z: 160 });
  expect(h.server.eyes.claim(watcher, eye)).toBeNull();
  const p = pilot(h, ada);
  const intake = fields.raise(strangerShell(160, 14, 175, 5, { owner: me.team })) as number;
  p.pitch = 0;
  h.run(600);
  expect(h.host.skySight.maySee(watcher, e)).toBe(true);
  fire();
  expect(ada.events.some(ev => ev.kind === EVENT_COLLECT && !ev.reason)).toBe(true);
  expect(bob.events.some(ev => ev.kind === EVENT_COLLECT)).toBe(false);
  fields.remove(intake);
  const barrier = fields.raise(strangerShell(160, 2, 190, 6, { owner: me.team })) as number;
  p.pitch = -.38;
  h.run(600);
  expect(h.host.skySight.maySee(watcher, e)).toBe(true);
  fire();
  expect(ada.events.some(ev => ev.kind === EVENT_COLLECT && ev.reason)).toBe(true);
  expect(bob.events.some(ev => ev.kind === EVENT_COLLECT)).toBe(false);
  fields.remove(barrier);
  h.run(400);
  fire();
  expect(bob.events.some(ev => ev.kind === EVENT_COLLECT && ev.reason)).toBe(true);
  h.server.eyes.release(watcher, eye);
  h.host.shutdown();
});

test("a driver who lost tribe rights cannot start a pulse before dismount", () => {
  const { h, ada, me, e, bag, shard } = collector();
  const rider = h.client(ada)!;
  const team = me.team;
  me.team = 0;
  rider.heldButtons = BTN_SECONDARY;
  h.server.players.onMountInput.emit(e, rider);
  expect(bag.total(shard)).toBe(3);
  expect(h.host.harvest!.hits).toBe(0);
  me.team = team;
  h.server.players.onMountInput.emit(e, rider);
  expect(bag.total(shard)).toBe(2);
  expect(h.host.harvest!.hits).toBe(1);
  h.host.shutdown();
});

test("a zero yield pulse leaves shards, node health and XP untouched", () => {
  const { h, fire, rec, bag, shard } = collector();
  expect(h.host.rules.assign("HarvestAmountMultiplier", "0", "console")).toBe("");
  const target = woodNode(h, 0);
  const hp = h.world.nodeField!.store.chunks[target.chunk]!.hp;
  const before = hp[target.index]!, xp = rec.xp;
  fire();
  expect(bag.total(shard)).toBe(3);
  expect(hp[target.index]).toBe(before);
  expect(rec.xp).toBe(xp);
  expect(h.host.harvest!.hits).toBe(0);
  h.host.shutdown();
});

test("a module that vetoes every drop also refuses the charge", () => {
  const { h, fire, bag, shard, gain } = collector();
  gain.each = ev => { if (ev.data.why === "harvest") ev.refuse("harvest paused"); };
  fire();
  expect(bag.total(id("ore"))).toBe(0);
  expect(bag.total(shard)).toBe(3);
  expect(h.host.harvest!.hits).toBe(0);
  h.host.shutdown();
});

test("the driver pays once for the deck and can stand on its foundations",()=>{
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
  expect(f.oz).toBe(Math.round(U * ents.z[e]!));
  expect(ada.world!.structs.frames.get(f.gid)?.oz).toBe(f.oz);
  press(h,ada,BTN_CROUCH);
  expect(bag.total(plates)).toBe(10);
  press(h,ada,BTN_USE);
  h.run(900);
  expect(ada.driving).toBe(-1);
  expect(pos(h,ada).y).toBeCloseTo(f.oy / U, 1);
  p.pitch=.3;
  press(h,ada,BTN_USE);
  h.run(900);
  expect(ada.driving).toBe(e);
  h.host.shutdown();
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
  expect(f.oz - before).toBeLessThan(5 * U);
  expect(f.oz).toBe(Math.round(ents.z[e]! * U));
  const stopped=f.oz;
  structs.remove(beam);
  h.run(1200);
  expect(f.oz - stopped).toBeGreaterThan(U);
  h.host.shutdown();
});

function parked(options: CampOptions = {}) {
  const { h, ada } = camp({ tribe: "Survey", place: { map: wood([]), at: () => WOOD_SPAWN }, ...options });
  const { rec, e } = tame(h, ada, "grayzer");
  ride(h, ada, e);
  const p = pilot(h, ada);
  h.world.ents.yaw[e] = p.yaw = 0;
  h.run(600);
  h.host.items.mint(rec, id("piece_foundation_metal"), DECK_COST);
  press(h, ada, BTN_CROUCH);
  h.run(1200);
  const f = [...h.world.structs.frames.carried][0]!;
  expect(f.mount).toBe((e + 1) * 4);
  return { h, ada, rec, p, f };
}

test("the driveway locks the brake and can still stow after an admin disables it", () => {
  const { h, ada, p, f } = parked();
  const { structs } = h.world;
  const drive = id("grayzer_driveway");
  expect(h.reg.pieceItem[drive]).toBe(0);
  press(h, ada, BTN_PRONE);
  h.run(1200);
  expect(f.mount & 1).toBe(1);
  expect(ada.world!.structs.frames.get(f.gid)?.mount).toBe(f.mount);
  const ramp = [...structs.deck.of(f.gid).keys()][0]!;
  expect(structs.chunks[ramp >>> 16]!.kind[ramp & 65535]).toBe(drive);
  for (const world of [h.world, ada.world!]) {
    const hit = castWorld(world, f.ox / U, f.oy / U + 2, f.oz / U - DRIVE_BACK, 0, -1, 0, 14);
    expect(hit).toBe(HIT_STRUCTURE);
    expect(rayHit.ref).toBe(ramp);
    expect(vehicleSurfaceAt(world, hit, ramp).id).toBe("grayzer_tread");
    expect(rayHit.t).toBeCloseTo(2 + DECK_TOP / 2, 2);
  }
  const old = f.oz;
  p.moveZ = 1;
  h.run(500);
  const waiting = ada.stats.corrections;
  h.run(900);
  expect(ada.stats.corrections).toBe(waiting);
  p.moveZ = 0;
  h.run(500);
  expect(f.oz).toBe(old);
  expect(h.host.setSetting("GrayzerDriveway", "False")).toBe("");
  press(h, ada, BTN_PRONE);
  h.run(1200);
  expect(structs.deck.of(f.gid).size).toBe(0);
  expect(f.mount & 1).toBe(0);
  press(h, ada, BTN_PRONE);
  h.run(1250);
  expect(structs.deck.of(f.gid).size).toBe(0);
  p.moveZ = 1;
  h.run(1200);
  expect(f.oz - old).toBeGreaterThan(U);
  h.host.shutdown();
});

test("the deck counts its foundations and checks both edges against live limits", () => {
  const { h, rec, f } = parked({ rules: { GrayzerMaxStructures: DECK_COST, GrayzerDeckWidth: 6 } });
  const refusal = (side: number) => h.host.build.limits.words(
    id("ceiling_metal"), f.ox / U + side, f.oy / U + 3 - .125, f.oz / U - 1.5, f, rec.team);
  expect(f.live).toBe(DECK_COST);
  expect(refusal(1.5)).toBeTruthy();
  expect(h.host.setSetting("GrayzerMaxStructures", String(DECK_COST + 1))).toBe("");
  expect(refusal(1.5)).toBeFalsy();
  expect(refusal(-4.5)).toBeTruthy();
  expect(refusal(4.5)).toBeTruthy();
  expect(h.host.setSetting("GrayzerDeckWidth", "12")).toBe("");
  expect(refusal(-4.5)).toBeFalsy();
  expect(refusal(4.5)).toBeFalsy();
  h.host.shutdown();
});

test("a disabled head support leaves the pillar in the cargo", () => {
  const { h, ada, rec, f } = parked({ rules: { bAllowPlatformSaddleMultiFloors: true, GrayzerHeadSupport: false } });
  const pillar = id("piece_pillar_metal"), before = f.live;
  h.host.items.mint(rec, pillar, 1);
  press(h, ada, BTN_MOD);
  h.run(1200);
  expect(f.live).toBe(before);
  expect(f.mount & 2).toBe(0);
  expect(h.host.items.inv(rec).total(pillar)).toBe(1);
  expect(h.host.setSetting("GrayzerHeadSupport", "True")).toBe("");
  press(h, ada, BTN_MOD);
  h.run(1200);
  expect(f.live).toBe(before + 1);
  expect(f.mount & 2).toBe(2);
  expect(h.host.items.inv(rec).total(pillar)).toBe(0);
  h.host.shutdown();
});

test("the head post costs one pillar and the floor cap changes live", () => {
  const { h, ada, rec, f } = parked({ rules: { bAllowPlatformSaddleMultiFloors: true, GrayzerMaxFloors: 5 } });
  const pillar = id("piece_pillar_metal"), before = f.live;
  h.host.items.mint(rec, pillar, 2);
  press(h, ada, BTN_MOD);
  h.run(1200);
  expect(f.live).toBe(before + 1);
  expect(f.mount & 2).toBe(2);
  press(h, ada, BTN_MOD);
  h.run(1200);
  expect(h.host.items.inv(rec).total(pillar)).toBe(1);
  const refusal = (floor: number) => h.host.build.limits.words(
    id("ceiling_metal"), f.ox / U + 1.5, f.oy / U + 3 * floor - .125, f.oz / U - 1.5, f, rec.team);
  expect(refusal(5)).toBeFalsy();
  expect(refusal(6)).toBeTruthy();
  expect(h.host.setSetting("GrayzerMaxFloors", "10")).toBe("");
  expect(refusal(10)).toBeFalsy();
  expect(refusal(11)).toBeTruthy();
  h.host.shutdown();
});

test("a passenger on foot holds the brake and Shift+E exits to ground", () => {
  const { h, ada, p, f } = parked();
  const bob = survivor(h, "bob", { tribe: "Survey" });
  h.say(bob, `tp ${f.ox / U + 1.5} ${f.oy / U + .1} ${f.oz / U - 4.5}`);
  h.run(500);
  expect(pos(h, bob).y).toBeCloseTo(f.oy / U, 1);
  const before = f.oz;
  p.moveZ = 1;
  h.run(1600);
  expect(f.oz).toBe(before);
  put(h, bob, { x: 133, z: 150 });
  h.run(1500);
  expect(f.oz - before).toBeGreaterThan(U);
  p.moveZ = 0;
  h.run(850);
  expect(bob.world!.structs.frames.get(f.gid)?.oz).toBe(f.oz);
  press(h, ada, BTN_SPRINT | BTN_USE);
  h.run(700);
  expect(ada.driving).toBe(-1);
  const { x, y, z } = pos(h, ada);
  expect(y).toBeCloseTo(h.world.hf.heightAt(x, z), 1);
  h.host.shutdown();
});

test("a pedestrian blocks both ramp motions and a lowered ramp survives restart", () => {
  const { h, ada, rec, f } = parked({ save: true });
  const toe = { x: f.ox / U + 1, z: f.oz / U - DRIVE_BACK - DRIVE_RUN / 2 - 1 };
  const clear = { x: 128, z: 133 };
  const bob = survivor(h, "bob", { at: toe });
  function toggle() {
    h.run(400);
    press(h, ada, BTN_PRONE);
    h.run(1200);
    for (const client of [ada, bob]) expect(client.world!.structs.frames.get(f.gid)?.mount).toBe(f.mount);
    return f.mount & 1;
  }
  expect(toggle()).toBe(0);
  put(h, bob, clear);
  expect(toggle()).toBe(1);
  put(h, bob, toe);
  expect(toggle()).toBe(1);
  put(h, bob, clear);
  h.run(800);
  const next = restart(h);
  next.run(700);
  const { structs } = next.world;
  const loaded = structs.frames.get(f.gid)!;
  expect([loaded.carrier, loaded.live, loaded.mount & 1]).toEqual([rec.pid, DECK_COST, 1]);
  const ramps = [...structs.deck.of(f.gid).keys()];
  expect(ramps).toHaveLength(1);
  const ref = ramps[0]!;
  expect(structs.chunks[ref >>> 16]!.kind[ref & 65535]).toBe(id("grayzer_driveway"));
  next.host.shutdown();
});

function walker(options: CampOptions = {}) {
  const { h, ada, me } = camp({ tribe: "Survey", place: { map: wood([]), at: () => WOOD_SPAWN }, ...options });
  const { rec, e } = tame(h, ada, "grayzer");
  ride(h, ada, e);
  const p = pilot(h, ada);
  h.world.ents.yaw[e] = p.yaw = 0;
  h.run(500);
  return { h, ada, me, rec, e, p, a: h.world.ents };
}

test("Grayzer fells a tree, brakes at a tribe wall and backs out", () => {
  const { h, ada, e, p, a, me } = walker({ place: { map: wood([
    { kind: "core:tree", x: 160, z: 171, variant: 2 },
    { kind: "core:tree", x: 166, z: 171, variant: 2 },
  ]), at: () => WOOD_SPAWN } });
  try {
    const t = h.world.structs;
    const wall = t.add(id("wall_metal"), 160, 1.5, 177, 0, me.team, 1200);
    p.moveZ = 1;
    h.run(5600);
    expect(h.host.harvest!.cut(WOOD_CHUNK, 0) || h.host.harvest!.crushed(WOOD_CHUNK, 0)).toBeTruthy();
    expect(h.host.harvest!.cut(WOOD_CHUNK, 1)).toBe(0);
    expect(h.host.harvest!.crushed(WOOD_CHUNK, 1)).toBe(false);
    expect(h.host.harvest!.hits).toBe(0);
    expect(t.chunks[wall >>> 16]!.hp[wall & 65535]).toBe(1200);
    expect(a.z[e]!).toBeGreaterThan(169);
    expect(a.z[e]!).toBeLessThan(171);
    const count = ada.stats.corrections;
    h.run(800);
    expect(ada.stats.corrections).toBe(count);
    p.moveZ = -1;
    h.run(1600);
    expect(a.z[e]!).toBeLessThan(169);
  } finally { h.host.shutdown(); }
});

test("a bare deck holds still under a foot passenger and lets go on exit", () => {
  const { h, ada, e, p, a } = walker();
  try {
    const bob = survivor(h, "bob", { tribe: "Survey" });
    h.say(bob, "tp 161 9.9 153");
    h.run(600);
    expect(pos(h, bob).y).toBeCloseTo(9.625, 2);
    p.moveZ = 1;
    p.yaw = .7;
    h.run(500);
    const count = ada.stats.corrections;
    h.run(1200);
    expect([a.z[e], a.yaw[e], pos(h, bob).y]).toEqual([160, 0, 9.625]);
    expect(ada.stats.corrections).toBe(count);
    put(h, bob, { x: 133, z: 150 });
    h.run(1000);
    expect(a.z[e]!).toBeGreaterThan(161);
  } finally { h.host.shutdown(); }
});

test("a grounded stride crushes an empty car, leaving a car beside it alone", () => {
  const { h, e, p, a } = walker();
  try {
    const car = h.host.spawnVehicle("core:compact", 160, 173, 0, 0, { y: .05 });
    const side = h.host.spawnVehicle("core:compact", 167, 173, 0, 0, { y: .05 });
    expect(Math.min(car, side)).toBeGreaterThanOrEqual(0);
    const carId = a.handleOf(car), sideId = a.handleOf(side);
    h.run(600);
    expect(a.resolve(carId)).toBe(car);
    p.moveZ = 1;
    h.run(4800);
    expect(a.resolve(carId)).toBe(-1);
    expect(a.resolve(sideId)).toBe(side);
    expect(a.z[e]!).toBeGreaterThan(170);
  } finally { h.host.shutdown(); }
});

test("Grayzer hurts a wild creature in its path but cannot farm idle hits", () => {
  const { h, e, p, a } = walker();
  try {
    const target = creature(h, "trike", { x: 160, z: 172 }, 60);
    h.host.creatures.mind.stay(target.e, 0xffffffff);
    const hp = () => h.host.survival.value(target.rec, V_HEALTH);
    const start = hp();
    p.moveZ = 1;
    h.run(2700);
    expect(hp()).toBeLessThan(start);
    expect(a.z[e]!).toBeLessThan(169);
    p.moveZ = 0;
    h.run(500);
    const rest = hp();
    h.run(1200);
    expect(hp()).toBeGreaterThanOrEqual(rest);
  } finally { h.host.shutdown(); }
});

test("the bare deck takes a dismount and lets the driver back in", () => {
  const { h, ada, p, e, a } = walker();
  try {
    press(h, ada, BTN_USE);
    h.run(900);
    expect(ada.driving).toBe(-1);
    expect(pos(h, ada).y).toBeCloseTo(9.625, 2);
    const yaw = a.yaw[e]!;
    h.host.creatures.mind.face(e, 150, 160);
    h.run(600);
    expect(a.yaw[e]).toBe(yaw);
    p.pitch = .3;
    press(h, ada, BTN_USE);
    h.run(900);
    expect(ada.driving).toBe(e);
  } finally { h.host.shutdown(); }
});

test("a stride cannot fell a tree behind a hostile field", () => {
  const fields = fieldsModule();
  const { h, p } = walker({
    host: { modules: [fields.def] },
    place: { map: wood([{ kind: "core:tree", x: 160, z: 174, variant: 2 }]), at: () => WOOD_SPAWN },
  });
  try {
    const api = fields.heard.m!.fields;
    const barrier = api.raise(strangerShell(160, 2, 177, 5)) as number;
    h.run(500);
    p.moveZ = 1;
    h.run(4500);
    expect(h.host.harvest!.cut(WOOD_CHUNK, 0)).toBe(0);
    expect(h.host.harvest!.crushed(WOOD_CHUNK, 0)).toBe(false);
    api.remove(barrier);
    h.run(2500);
    expect(h.host.harvest!.cut(WOOD_CHUNK, 0) || h.host.harvest!.crushed(WOOD_CHUNK, 0)).toBeTruthy();
  } finally { h.host.shutdown(); }
});
