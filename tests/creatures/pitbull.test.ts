import { expect, test } from "bun:test";
import { RemoteSample } from "../../client/core/session.ts";
import { FLOOR_THICK } from "../../content/building.ts";
import { Past } from "../../server/history.ts";
import { creatureSize } from "../../server/young-move.ts";
import { sampleClip } from "../../shared/anim/clip.ts";
import { creaturePose } from "../../shared/anim/creature.ts";
import { AnimState } from "../../shared/anim/pose.ts";
import { MF_OUT, MODE_SWIM, MODE_WALK } from "../../shared/sim/character.ts";
import { F_AWAKE, F_GROUNDED } from "../../shared/sim/entities.ts";
import { ACT_NONE, ACT_SWING } from "../../shared/sim/weapon.ts";
import { STRIDER_RIG, striderClips } from "../fixtures/strider.ts";
import { DOG_BOND } from "../../server/pitbull-bond.ts";
import { CMD_COMPANION, CMD_NAME, CMD_ORDER, ORDER_ATTACK, ORDER_STAY, RESULT_BUSY, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_NOT_YOURS, RESULT_OBSTRUCTED, RESULT_OK } from "../../shared/net/protocol.ts";
import { CUE_DOG_SIT, DOG_RECALL, DOG_STATUS, DOG_TRICK_ACT, DOG_TRICK_MIRROR, DOG_TRICK_PAW, DOG_TRICK_PLAY_DEAD, DOG_TRICK_ROLL_OVER, DOG_TRICK_STAND, PITBULL_BODY, PITBULL_PUP } from "../../shared/pitbull.ts";
import { actionsOf } from "../../client/core/ui/structure.ts";
import { STRUCT_DOG_HOME } from "../../shared/world/upkeep.ts";
import { camp, clearing, count, creature, id, pos, put, restart, send, survivor, until, use } from "../kit/kit.ts";

test("a stray bonds over a meal and a pet, then answers its owner's whistle", () => {
  const { h, ada, me, at } = camp({ place: clearing(), items: { meat: 2 }, tribe: "Gables", god: true });
  const { e, rec } = creature(h, "pitbull", { x: at.x, z: at.z + 1.6 });
  expect(rec.grown).toBeGreaterThan(h.world.tick);
  expect(ada.hasCompanion).toBe(false);
  use(h, ada, e);
  expect([rec.team, count(h, ada, "meat")]).toEqual([0, 1]);
  h.run(1100);
  use(h, ada, e);
  expect([rec.team, rec.follow, rec.part(DOG_BOND)?.owner, ada.hasCompanion]).toEqual([me.team, me.pid, me.pid, true]);
  expect(count(h, ada, "meat")).toBe(1);
  expect(send(h, ada, CMD_NAME, w => { w.u32(h.world.ents.handleOf(e)); w.string("Churro"); })).toBe(RESULT_OK);
  const duck = creature(h, "dodo", { x: at.x + 3, z: at.z + 2 });
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_ATTACK); w.u32(duck.e); })).toBe(RESULT_BUSY);
  const bob = survivor(h, "bob", { tribe: "Gables", at: { x: at.x + 2, z: at.z } });
  expect(bob.hasCompanion).toBe(false);
  expect(send(h, bob, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_NOT_YOURS);
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_OK);
  expect(rec.follow).toBe(0);
  expect(send(h, ada, CMD_COMPANION, w => w.u8(DOG_STATUS))).toBe(RESULT_OK);
  expect(ada.log.some(line => line.text.includes("Churro") && line.text.includes("staying") && line.text.includes("lon"))).toBe(true);
  expect(send(h, ada, CMD_COMPANION, w => w.u8(DOG_RECALL))).toBe(RESULT_OK);
  expect(rec.follow).toBe(me.pid);
  expect(h.host.breeding.growNow(rec)).toBe(true);
  expect(rec.grown).toBe(0);
  const second = creature(h, "pitbull", { x: at.x - 0.3, z: at.z - 1.65 });
  expect(use(h, ada, second.e)).toBe(RESULT_BUSY);
  expect(count(h, ada, "meat")).toBe(1);
});

test("staying and the dog's name survive a restart and reunion", () => {
  const { h, ada, at, me } = camp({ place: clearing(), save: true, items: { meat_cooked: 1 } });
  const { e, rec } = creature(h, "pitbull", { x: at.x, z: at.z + 1.6 });
  use(h, ada, e);
  h.run(1100);
  use(h, ada, e);
  expect(send(h, ada, CMD_NAME, w => { w.u32(h.world.ents.handleOf(e)); w.string("Biscuit"); })).toBe(RESULT_OK);
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_OK);
  const next = restart(h);
  next.run(900);
  const kept = next.host.pitbull.dogOf(me.pid);
  expect([kept?.pid, kept?.name, kept?.follow]).toEqual([rec.pid, "Biscuit", 0]);
  const back = survivor(next, "ada");
  expect(back.hasCompanion).toBe(true);
  expect(kept?.follow).toBe(0);
  expect(send(next, back, CMD_COMPANION, w => w.u8(DOG_RECALL))).toBe(RESULT_OK);
  expect(kept?.follow).toBe(me.pid);
  next.host.shutdown();
});

test("a stranger needs meat and only a permanent bed offers to take the kit", () => {
  const { h, ada, at } = camp({ place: clearing() });
  const { e, rec } = creature(h, "pitbull", { x: at.x, z: at.z + 1.6 });
  expect(use(h, ada, e)).toBe(RESULT_DENIED);
  expect(rec.team).toBe(0);
  expect(actionsOf(h.reg, id("bed"), true)).toContain(STRUCT_DOG_HOME);
  expect(actionsOf(h.reg, id("sleeping_bag"), true)).not.toContain(STRUCT_DOG_HOME);
  expect(actionsOf(h.reg, id("bed"), false)).not.toContain(STRUCT_DOG_HOME);
});

test("a puppy at heel points its owner to a hunter without starting a fight", () => {
  const { h, ada, me, at } = camp({ place: clearing(), god: true });
  const { rec: dog, e } = creature(h, "pitbull", { x: at.x, z: at.z + 2 });
  expect(h.host.taming.give(dog, me, 1)).toBe(true);
  const raptor = creature(h, "raptor", { x: at.x, z: at.z + 11 });
  h.host.creatures.mind.stay(raptor.e, h.world.tick + 1000);
  h.run(1500);
  const barks = ada.log.filter(line => line.text.includes("barks to the"));
  expect(barks.map(line => line.text)).toEqual(["Your dog barks to the north."]);
  expect(h.host.creatures.mind.targetOf(e)).toBe(-1);
});

function trickCamp() {
  const [idle, , , roll] = striderClips();
  const root = roll!.root.slice();
  for (let f = 0; f < roll!.frames; f++) root[f * 3] = -.4 * Math.min(1, Math.max(0, (f - 5) / 20));
  const forward = roll!.root.slice();
  for (let f = 0; f < roll!.frames; f++) forward[f * 3 + 2] = .1 + .2 * Math.max(0, 1 - Math.abs(f - 15) / 8);
  const rigs = [PITBULL_BODY, PITBULL_PUP].map(id => ({ ...STRIDER_RIG, id }));
  const clips = rigs.flatMap(rig => [
    { ...idle!, id: rig.id + "/idle" },
    { ...roll!, root, id: rig.id + "/trick_roll_over" },
    { ...roll!, id: rig.id + "/trick_paw" },
    { ...roll!, root: forward, id: rig.id + "/trick_play_dead" },
  ]);
  const set = { clips, index: new Map(clips.map((c, i) => [c.id, i])), hash: 0 };
  const camped = camp({ place: clearing(), tribe: "Gables", host: { rigs, clips: set } });
  const { h, me, at, ada } = camped;
  const { e, rec } = creature(h, "pitbull", { x: at.x + 2, z: at.z });
  expect(h.host.taming.give(rec, me, 1)).toBe(true);
  const whistle = (which: number) => send(h, ada, CMD_COMPANION, w => w.u8(which));
  return { ...camped, e, rec, whistle };
}

test("only the owner can start a nearby, awake and grounded dog's trick", () => {
  const { h, ada, e, at, rec, whistle } = trickCamp();
  const { ents } = h.world, pitbull = h.host.pitbull, c = h.client(ada)!;
  const order = () => pitbull.whistle(c, DOG_TRICK_PAW);
  const bob = survivor(h, "bob", { tribe: "Gables", at: { x: at.x, z: at.z + 2 } });
  expect(send(h, bob, CMD_COMPANION, w => w.u8(DOG_TRICK_PAW))).toBe(RESULT_INVALID);
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_OK);
  put(h, ada, { x: at.x + 30, z: at.z });
  expect(whistle(DOG_TRICK_PAW)).toBe(RESULT_FAR);
  put(h, ada, at);
  for (const flag of [F_AWAKE, F_GROUNDED]) {
    ents.flags[e] = ents.flags[e]! & ~flag;
    expect(order()).toBe(RESULT_BUSY);
    ents.flags[e] = ents.flags[e]! | flag;
  }
  ents.mode[e] = MODE_SWIM;
  expect(order()).toBe(RESULT_BUSY);
  ents.mode[e] = MODE_WALK;
  ents.mflags[e] = ents.mflags[e]! | MF_OUT;
  expect(order()).toBe(RESULT_BUSY);
  ents.mflags[e] = ents.mflags[e]! & ~MF_OUT;
  rec.dead = true;
  expect(order()).toBe(RESULT_BUSY);
  rec.dead = false;
  ents.act[e] = ACT_SWING;
  expect(order()).toBe(RESULT_BUSY);
  ents.act[e] = ACT_NONE;
  expect(whistle(DOG_TRICK_STAND)).toBe(RESULT_INVALID);
  expect(whistle(DOG_TRICK_PAW)).toBe(RESULT_OK);
  expect(whistle(DOG_TRICK_ROLL_OVER)).toBe(RESULT_BUSY);
  h.run(1500);
  expect([rec.follow, ents.act[e], ents.cue[e]! & CUE_DOG_SIT]).toEqual([0, ACT_NONE, CUE_DOG_SIT]);
  expect(pitbull.rescue.help(rec, h.host.records.byPid.get(c.pid)!)).toBe(true);
  expect(order()).toBe(RESULT_BUSY);
  h.host.shutdown();
});

test("a pup offers its paw in place facing its owner and then heels", () => {
  const { h, ada, me, e, rec, whistle } = trickCamp();
  const { ents } = h.world;
  expect(rec.grown).toBeGreaterThan(h.world.tick);
  const spot = pos(h, e), owner = pos(h, ada);
  const facing = Math.round(Math.atan2(owner.x - spot.x, owner.z - spot.z) * 32768 / Math.PI) & 65535;
  expect(whistle(DOG_TRICK_PAW)).toBe(RESULT_OK);
  put(h, ada, { x: owner.x - 4, z: owner.z + 4 });
  h.run(350);
  expect([pos(h, e), ents.yaw[e]]).toEqual([spot, facing]);
  h.run(1800);
  expect([rec.follow, ents.act[e]]).toEqual([me.pid, ACT_NONE]);
  expect(Math.hypot(ents.x[e]! - spot.x, ents.z[e]! - spot.z)).toBeGreaterThan(1);
  h.host.shutdown();
});

test.each(["right", "left"])("a pup rolls %s and keeps its landing spot after the fade", side => {
  const { h, ada, e, rec, whistle } = trickCamp();
  const { ents, structs } = h.world;
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_OK);
  h.run(250);
  const spot = pos(h, e), owner = pos(h, ada), size = creatureSize(h.world, e);
  const facing = Math.round(Math.atan2(owner.x - spot.x, owner.z - spot.z) * 32768 / Math.PI) & 65535;
  const yaw = facing * Math.PI / 32768, rightX = -Math.cos(yaw), rightZ = Math.sin(yaw);
  const mirror = side === "left";
  if (mirror) {
    const wall = (distance: number) => structs.add(id("wall"), spot.x + distance * rightX, spot.y + 1.5,
      spot.z + distance * rightZ, (facing + 16384) & 65535, 0, 100);
    wall(.4 * size + .12);
    const left = wall(-.4 * size - .12);
    expect(whistle(DOG_TRICK_ROLL_OVER)).toBe(RESULT_OBSTRUCTED);
    expect([pos(h, e), ents.act[e]]).toEqual([spot, ACT_NONE]);
    structs.remove(left);
  }
  const sent = h.world.tick;
  expect(whistle(DOG_TRICK_ROLL_OVER)).toBe(RESULT_OK);
  expect(ents.yaw[e]).toBe(facing);
  expect(until(h, () => ents.actTicks[e]! >= 18, 1)).toBe(true);
  const start = h.world.tick - ents.actTicks[e]!;
  expect(start).toBeGreaterThanOrEqual(sent);

  const view = new RemoteSample(), past = new Past(), remote = new AnimState(), server = new AnimState();
  ada.sampleRemote(view);
  const i = view.id.subarray(0, view.count).indexOf(e);
  expect(i).toBeGreaterThanOrEqual(0);
  view.pose(remote, i);
  expect(h.world.history.sample(view.tick, e, past)).toBe(true);
  server.unpack(past.anim, past.cue);
  const hold = (DOG_TRICK_ROLL_OVER - DOG_TRICK_PAW) | (mirror ? DOG_TRICK_MIRROR : 0);
  expect([remote.action, remote.actionStart]).toEqual([DOG_TRICK_ACT | (hold << 3), start & 255]);
  expect([server.action, server.actionStart]).toEqual([remote.action, remote.actionStart]);
  const age = view.tick - start, direction = mirror ? -1 : 1;
  expect(age).toBeGreaterThan(6);
  expect(age).toBeLessThan(25);
  const anim = h.world.anims[rec.kind]!.puppy!, rig = anim.rig;
  sampleClip(rig.clips.get("trick_roll_over")!, age, rig.c);
  const travel = -rig.c.root[0]! * size * direction;
  const tilt = direction * rig.c.rot[2]!, height = rig.c.root[1]!;
  expect(past.x).toBeCloseTo(spot.x + rightX * travel, 3);
  expect(past.z).toBeCloseTo(spot.z + rightZ * travel, 3);
  expect(view.x[i]!).toBeCloseTo(past.x, 2);
  expect(view.z[i]!).toBeCloseTo(past.z, 2);
  creaturePose(anim, remote, view.tick, rig.a);
  creaturePose(anim, server, view.tick, rig.b);
  expect([rig.a.rot, rig.a.root]).toEqual([rig.b.rot, rig.b.root]);
  expect(rig.a.rot[2]).toBeCloseTo(tilt, 5);
  expect(rig.a.root[0]).toBeCloseTo(0, 6);
  expect(rig.a.root[1]).toBeCloseTo(height, 5);

  expect(until(h, () => ents.actTicks[e]! >= 32, 1)).toBe(true);
  const landed = pos(h, e);
  expect(landed.x).toBeCloseTo(spot.x + rightX * .4 * size * direction, 3);
  expect(landed.z).toBeCloseTo(spot.z + rightZ * .4 * size * direction, 3);
  expect(ents.yaw[e]).toBe(facing);
  h.run(500);
  expect(ents.act[e]).toBe(ACT_NONE);
  expect(pos(h, e)).toEqual(landed);
  h.host.shutdown();
});

test("a trick can step forward and return to its starting mark", () => {
  const { h, ada, e, rec, whistle } = trickCamp();
  const { ents } = h.world;
  expect(h.host.breeding.growNow(rec)).toBe(true);
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_OK);
  h.run(250);
  const spot = pos(h, e);
  expect(whistle(DOG_TRICK_PLAY_DEAD)).toBe(RESULT_OK);
  expect(until(h, () => ents.actTicks[e]! >= 15, 1)).toBe(true);
  const forward = .2 * (1 - Math.abs(ents.actTicks[e]! - 15) / 8);
  const yaw = ents.yaw[e]! * Math.PI / 32768;
  expect(ents.x[e]).toBeCloseTo(spot.x + Math.sin(yaw) * forward, 3);
  expect(ents.z[e]).toBeCloseTo(spot.z + Math.cos(yaw) * forward, 3);
  h.run(1000);
  expect(ents.act[e]).toBe(ACT_NONE);
  expect(ents.x[e]).toBeCloseTo(spot.x, 3);
  expect(ents.z[e]).toBeCloseTo(spot.z, 3);
  h.host.shutdown();
});

test("a pup rolls across a raised stone floor and lands on it", () => {
  const { h, ada, e, whistle } = trickCamp();
  const { ents, structs } = h.world;
  expect(send(h, ada, CMD_ORDER, w => { w.u32(e); w.u8(ORDER_STAY); })).toBe(RESULT_OK);
  const spot = pos(h, e), floor = spot.y + 3;
  structs.add(id("ceiling_stone"), spot.x, floor - FLOOR_THICK / 2, spot.z, 0, 0, 1000);
  ents.setPosition(e, spot.x, floor + .02, spot.z);
  h.run(300);
  expect(ents.y[e]).toBeCloseTo(floor, 2);
  expect(whistle(DOG_TRICK_ROLL_OVER)).toBe(RESULT_OK);
  expect(until(h, () => ents.actTicks[e]! >= 18, 1)).toBe(true);
  expect(Math.abs(ents.z[e]! - spot.z)).toBeGreaterThan(.1);
  expect(ents.y[e]).toBeCloseTo(floor, 2);
  h.run(1200);
  expect(ents.act[e]).toBe(ACT_NONE);
  expect(ents.y[e]).toBeCloseTo(floor, 2);
  h.host.shutdown();
});
