import { expect, test } from "bun:test";
import { Builder } from "../../client/core/build.ts";
import { DECAY_EVERY } from "../../server/decay.ts";
import { loadConfig } from "../../server/settings/config.ts";
import { stanceEye } from "../../shared/sim/character.ts";
import { STRUCT_UNITS } from "../../shared/coords.ts";
import { PLACE_HANG, writeHang, writeNew, writeRest } from "../../shared/net/place.ts";
import { CMD_PLACE, CMD_STRUCT, RESULT_NO_SNAP, RESULT_NOT_YOURS, RESULT_OBSTRUCTED, RESULT_OK } from "../../shared/net/protocol.ts";
import { Support } from "../../shared/world/support.ts";
import { STRUCT_DEMOLISH, STRUCT_PICKUP, STRUCT_TEK_DOOR } from "../../shared/world/upkeep.ts";
import { deviceCamp, hangOn } from "../fixtures/device-kinds.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { EAST, NORTH, join, start } from "../fixtures/slots.ts";
import { restart, send, survivor } from "../kit/kit.ts";

const TV = "core:piece_tv_wall", U = STRUCT_UNITS;

function room(save = false, decay = false) {
  const host = decay ? { config: loadConfig({ gus: "[ServerSettings]\nPvPStructureDecay=True\nAutoDestroyOldStructuresMultiplier=1" }, ["-AutoDestroyStructures"]).rules } : {};
  const c = deviceCamp({ save, host, items: { [TV]: 2, "test:piece_wall_plate": 1 }, rules: { AlwaysAllowStructurePickup: true } });
  const { h, at, me } = c, kind = (name: string) => h.reg.index.get(name)!;
  const floor = start(h.world, kind("core:foundation_wood"), at.x + 2, at.y + 0.1875, at.z, 0, me.team);
  const wall = join(h.world, floor, kind("core:wall_wood"), NORTH, 0, 10000);
  const t = h.world.structs.chunks[wall >>> 16]!, slot = wall & 65535;
  return { ...c, floor, wall, kind, x: t.x[slot]!, y: t.y[slot]!, z: t.z[slot]! };
}

test("the place command admits wall fixtures on their tribe's free wall face", () => {
  const { h, ada, me, floor, wall, kind, x, y, z } = room();
  const aim = (ref: number, x: number, z: number) => send(h, ada, CMD_PLACE, w => writeHang(w, 0, ref, Math.round(x * U), Math.round(y * U), Math.round(z * U)));
  takeInHand(h, ada, kind(TV));
  expect(send(h, ada, CMD_PLACE, w => writeNew(w, 0, x * U, z * U, 0))).toBe(RESULT_NO_SNAP);
  expect(send(h, ada, CMD_PLACE, w => writeRest(w, 0, floor, x * U, z * U, 0))).toBe(RESULT_NO_SNAP);
  expect(aim(floor, x, z)).toBe(RESULT_NO_SNAP);
  const t = h.world.structs.chunks[wall >>> 16]!, slot = wall & 65535;
  t.owner[slot] = me.team + 1;
  expect(aim(wall, x, z - 0.1)).toBe(RESULT_NOT_YOURS);
  t.owner[slot] = me.team;
  expect(aim(wall, x, z - 0.1)).toBe(RESULT_OK);
  takeInHand(h, ada, kind(TV));
  expect(aim(wall, x, z - 0.1)).toBe(RESULT_OBSTRUCTED);
  h.world.ents.setPosition(h.ent(ada), x, h.world.hf.heightAt(x, z + 2), z + 2);
  const plate = hangOn(h, ada, "test:piece_wall_plate", wall, x, y, z + 0.1);
  expect(h.world.structs.chunks[plate >>> 16]!.kind[plate & 65535]).toBe(kind("test:wall_plate"));
  h.host.shutdown();
});

test("a survivor hangs a fixture only on the face visible from their side", () => {
  const { h, ada, kind, wall, x, y, z } = room();
  const face = (side: number) => send(h, ada, CMD_PLACE, w => writeHang(w, 0, wall, Math.round(x * U), Math.round(y * U), Math.round((z + side * 0.1) * U)));
  takeInHand(h, ada, kind(TV));
  expect(face(1)).toBe(RESULT_NO_SNAP);
  const blocker = h.world.structs.add(kind("core:wall_wood"), x - 1, y, z - 0.75, 0, 0, 10000);
  expect(face(-1)).toBe(RESULT_NO_SNAP);
  h.world.structs.remove(blocker);
  expect(face(-1)).toBe(RESULT_OK);
  h.host.shutdown();
});

test.each([STRUCT_PICKUP, STRUCT_DEMOLISH])("the wall returns a whole TV and salvages a damaged one (%i)", action => {
  const { h, ada, me, wall, x, y, z, kind } = room();
  const whole = hangOn(h, ada, TV, wall, x - 0.8, y, z - 0.1);
  const damaged = hangOn(h, ada, TV, wall, x + 0.8, y, z - 0.1);
  const structs = h.world.structs, inv = h.host.items.inv(me);
  structs.damage(damaged, 500, h.world.tick);
  const counts = () => [TV, "core:ingot", "core:polymer", "core:electronics", "core:crystal"].map(id => inv.total(kind(id)));
  const before = counts();
  expect(send(h, ada, CMD_STRUCT, w => { w.u32(wall); w.u8(action); })).toBe(RESULT_OK);
  h.run(500);
  for (const ref of [whole, damaged]) expect(structs.chunks[ref >>> 16]!.kind[ref & 65535]).toBe(0);
  expect(counts().map((n, i) => n - before[i]!)).toEqual([1, 20, 12, 15, 10]);
  h.host.shutdown();
});

test("taking down a wall after the pickup window salvages its TV", () => {
  const { h, ada, me, wall, x, y, z, kind } = room();
  h.say(ada, "setting AlwaysAllowStructurePickup False");
  h.say(ada, "setting StructurePickupTimeAfterPlacement 1");
  const ref = hangOn(h, ada, TV, wall, x, y, z - 0.1);
  const inv = h.host.items.inv(me), had = inv.total(kind(TV));
  h.run(1500);
  expect(send(h, ada, CMD_STRUCT, w => { w.u32(wall); w.u8(STRUCT_DEMOLISH); })).toBe(RESULT_OK);
  h.run(500);
  expect(h.world.structs.chunks[ref >>> 16]!.kind[ref & 65535]).toBe(0);
  expect([inv.total(kind(TV)), inv.total(kind("core:electronics"))]).toEqual([had, 15]);
  h.host.shutdown();
});

test("a turn across chunks and a restart keep the TV on the same wall", () => {
  const { h, ada, wall, x, y, z } = room(true);
  const ref = hangOn(h, ada, TV, wall, x, y, z - 0.1);
  const fixture = h.host.fixtures.find(ref)!;
  const store = h.world.structs, frame = store.frames.get(store.frameAt(wall))!;
  const key = { fr: 0, k0: 0, k1: 0 };
  expect(store.keyAt(wall, key)).toBe(true);
  expect(store.moveFrame(frame.gid, 95 * U, 8 * U, 95 * U, 7312)).toBe(true);
  expect(fixture.at).not.toBe(ref);
  const next = restart(h), loaded = next.world.structs;
  const tv = fixture.at, movedWall = loaded.refAt(key.fr, key.k0, key.k1);
  expect(loaded.deck.at(tv)).toMatchObject({ fr: frame.gid, k0: key.k0, k1: key.k1 });
  expect(new Support(loaded, next.reg, () => 0).standsRef(tv)).toBe(true);
  loaded.damage(movedWall, 10001);
  next.run(500);
  expect(loaded.chunks[tv >>> 16]!.kind[tv & 65535]).toBe(0);
  expect(next.host.fixtures.find(tv)).toBeNull();
  next.host.shutdown();
});

test("the builder hangs the TV at the face and yaw shown in its preview", () => {
  const { h, ada, kind, wall, x, y, z } = room();
  takeInHand(h, ada, kind(TV));
  h.run(400);
  const b = new Builder(), ox = ada.own.x, oz = ada.own.z;
  const oy = ada.own.y + stanceEye(h.reg.move[ada.ownKind]!, ada.own.stance);
  const dx = x - ox, dy = y - oy, dz = z - 0.1 - oz, distance = Math.hypot(dx, dy, dz);
  b.update(ada, ada.world!, h.reg, ox, oy, oz, dx / distance, dy / distance, dz / distance, Math.atan2(dx, dz), 0);
  expect([b.looked, b.mode, b.problem]).toEqual([wall, PLACE_HANG, RESULT_OK]);
  expect(b.place(ada, h.reg)).toBeGreaterThan(0);
  h.run(300);
  const ref = h.host.build.last, t = h.world.structs.chunks[ref >>> 16]!, slot = ref & 65535;
  expect([t.kind[slot], t.x[slot]! * U, t.y[slot]! * U, t.z[slot]! * U, t.yaw[slot]]).toEqual([kind("core:tv_wall"), b.pose.x, b.pose.y, b.pose.z, b.pose.yaw]);
  h.host.shutdown();
});

test("a wooden wall's decay destroys its still sound metal TV", () => {
  const { h, ada, me, wall, x, y, z, kind } = room(false, true);
  const tv = hangOn(h, ada, TV, wall, x, y, z - 0.1), decay = h.host.build.decay;
  const had = h.host.items.inv(me).total(kind(TV));
  const tick = Math.ceil((h.world.tick + decay.period(kind("core:wall_wood"), false)) / DECAY_EVERY) * DECAY_EVERY;
  expect([decay.expired(wall, tick), decay.expired(tv, tick)]).toEqual([true, false]);
  decay.step(tick, () => {});
  h.run(400);
  expect(h.world.structs.chunks[tv >>> 16]!.kind[tv & 65535]).toBe(0);
  expect(h.host.items.inv(me).total(kind(TV))).toBe(had);
  h.host.shutdown();
});

test("a Tek wall keeps its fixture through a restart and bars door mode", () => {
  const { h, ada, at, floor, wall, x, y, z, kind } = room(true);
  const solid = kind("core:wall_tek");
  expect(h.world.structs.swap(wall, solid)).toBe(true);
  const nextFloor = join(h.world, floor, kind("core:foundation_wood"), EAST);
  const neighbour = join(h.world, nextFloor, solid, NORTH);
  const tv = hangOn(h, ada, TV, wall, x + 0.8, y, z - 0.1);

  const next = restart(h), owner = survivor(next, "ada", { at });
  const { structs, hf } = next.world;
  expect(new Support(structs, next.reg, (x, z) => hf.heightAt(x, z)).standsRef(tv)).toBe(true);
  const setDoor = (ref: number) => send(next, owner, CMD_STRUCT, w => { w.u32(ref); w.u8(STRUCT_TEK_DOOR); });
  expect(setDoor(wall)).toBe(RESULT_OBSTRUCTED);
  expect(structs.chunks[wall >>> 16]!.kind[wall & 65535]).toBe(solid);
  expect(setDoor(neighbour)).toBe(RESULT_OK);
  expect(send(next, owner, CMD_STRUCT, w => { w.u32(tv); w.u8(STRUCT_PICKUP); })).toBe(RESULT_OK);
  expect(setDoor(wall)).toBe(RESULT_OK);
  next.host.shutdown();
});
