import { grayzerLock } from "../../shared/anim/grayzer.ts";
import { expect, test } from "bun:test";
import { CORE_CONTENT } from "../../content/core.ts";
import { inBase } from "../../server/base-rooms.ts";
import { compileContent } from "../../shared/content/registry.ts";
import { STRUCT_UNITS as U, chunkAt } from "../../shared/coords.ts";
import { limitWords } from "../../shared/net/limit-words.ts";
import { BTN_CROUCH, BTN_PRONE } from "../../shared/sim/character.ts";
import { writeRest } from "../../shared/net/place.ts";
import { CMD_PLACE, RESULT_LIMIT, RESULT_OK } from "../../shared/net/protocol.ts";
import { Found, GONE_DESTROYED, type StructureStore } from "../../shared/world/structures.ts";
import { takeInHand, wood, WOOD_SPAWN } from "../fixtures/gather.ts";
import { house, keyOf } from "../fixtures/house.ts";
import { start } from "../fixtures/slots.ts";
import { camp, creature, id, pilot, press, restart, ride, survivor, tame } from "../kit/kit.ts";

function row(store: StructureStore, ref: number) {
  const chunk = Math.floor(ref / 65536), s = ref & 65535, t = store.chunks[chunk]!;
  return { ref, chunk, x: t.x[s]!, y: t.y[s]!, z: t.z[s]!, yaw: t.yaw[s]!, kind: t.kind[s]!, hp: t.hp[s]!, k0: t.k0?.[s] ?? 0, k1: t.k1?.[s] ?? 0 };
}

test("rooms, openings and a stranger's sight follow a base across chunks", () => {
  const { h, ada } = camp({ cheats: false });
  const { structs } = h.world, { baseRooms, sight } = h.host;
  const carrier = creature(h, "dodo", { x: 96, z: 96 });
  const b = house(structs);
  b.room(0, 0, 2, { s: c => c === 0 ? "windowframe_stone" : null });
  const post = b.put("pillar_stone", 2, 2, 0, 0);
  const gid = b.frame(), f = structs.frames.get(gid)!;
  f.carrier = carrier.rec.pid;
  baseRooms.step();
  const base = baseRooms.of(gid)!, flood = base.version;
  const tag = base.roomsOf(post, []);
  const room = base.roomAt(103, 1.7, 103);
  expect([base.rooms, tag]).toEqual([1, [room]]);
  const opening = { ...base.portals[0]! };
  const floor = base.roomFloors()[0]!;
  const refs = new Found();
  const n = structs.rowsOf(gid, refs);
  const before = [...refs.refs.slice(0, n)].map(ref => row(structs, ref));
  const viewer = h.client(ada)!;
  function hidden(x: number, y: number, z: number) {
    Object.assign(viewer.body, { x, y, z });
    sight.sync(viewer);
    const ref = b.at("pillar_stone", 2, 2, 0, 0);
    return sight.withhold(viewer, Math.floor(ref / 65536), ref & 65535);
  }
  expect(hidden(101.5, 0, 120)).toBe(true);
  expect(hidden(101.5, 0, 86)).toBe(false);
  const asked = sight.stats.asked;
  const ox = f.ox / U, oz = f.oz / U;
  const shift = (x: number, y: number, z: number): [number, number, number] => [190 + z - oz, y + 7, 130 - x + ox];
  expect(structs.moveFrame(gid, 190 * U, f.oy + 7 * U, 130 * U, 16384)).toBe(true);
  baseRooms.step();
  const movedPost = b.at("pillar_stone", 2, 2, 0, 0);
  sight.withhold(viewer, Math.floor(movedPost / 65536), movedPost & 65535);
  expect(sight.stats.asked).toBe(asked + 1);
  expect([f.chunks.length > 1, structs.frames.count, f.live, base.version, baseRooms.stats.steps]).toEqual([true, 1, n, flood, 0]);
  for (const was of before) {
    const next = row(structs, structs.refAt(gid, was.k0, was.k1));
    const [x, y, z] = shift(was.x, was.y, was.z);
    expect([next.x, next.y, next.z, next.yaw, next.hp, next.kind, next.chunk]).toEqual([x, y, z, (was.yaw + 16384) & 65535, was.hp, was.kind, chunkAt(h.world.dims, x, z)]);
    expect(structs.keyedPose(next.chunk, next.kind, gid, next.k0, next.k1)?.x).toBe(x * U);
  }
  expect([base.roomAt(103, 1.7, 103), base.roomAt(...shift(103, 1.7, 103))]).toEqual([-1, room]);
  expect(base.roomsOf(b.at("pillar_stone", 2, 2, 0, 0), [])).toEqual(tag);
  const p = base.portals[0]!;
  expect(base.portals).toHaveLength(1);
  expect([p.front, p.back, p.what, p.open, p.hu, p.hv]).toEqual([opening.front, opening.back, opening.what, true, opening.hu, opening.hv]);
  expect([p.cx, p.cy, p.cz]).toEqual(shift(opening.cx, opening.cy, opening.cz));
  expect([p.nx, p.nz]).toEqual([opening.nz, -opening.nx].map(v => v || 0));
  const at = base.roomFloors()[0]!;
  expect([at.x, at.y, at.z]).toEqual(shift(floor.x, floor.y, floor.z));
  expect(hidden(...shift(101.5, 0, 86))).toBe(false);
  expect(hidden(...shift(101.5, 0, 120))).toBe(true);
  expect(structs.moveFrame(gid, -8 * U, f.oy, 0, 0)).toBe(false);
  expect([f.ox, f.oz, base.version]).toEqual([190 * U, 130 * U, flood]);
  h.host.shutdown();
});

test("the corner of a turned room can reach a chunk without any piece centres", () => {
  const { h } = camp();
  const b = house(h.world.structs);
  b.room(0, 0, 1);
  const f = h.world.structs.frames.get(b.frame())!;
  h.host.baseRooms.step();
  const base = h.host.baseRooms.of(f.gid)!, version = base.version;
  expect(h.world.structs.moveFrame(f.gid, 124 * U, f.oy, 35 * U, 8192)).toBe(true);
  h.host.baseRooms.step();
  const chunk = chunkAt(h.world.dims, 128.1, 35);
  expect(f.chunks).not.toContain(chunk);
  const at = h.host.baseRooms.pointIn(chunk, 128.1, f.oy / U + 1, 35, inBase());
  expect([at.base === base, at.rooms, base.version]).toEqual([true, [0], version]);
  h.host.shutdown();
});

test("the map cap and tame places follow each attachment and release", () => {
  const { h, ada, me } = camp({ rules: { PersonalTamedDinosSaddleStructureCost: 2 } });
  const { structs } = h.world;
  const carrier = tame(h, ada, "dodo");
  const a = start(h.world, id("foundation_wood"), 95, 1, 95, 0, me.team);
  const b = start(h.world, id("foundation_wood"), 85, 1, 85, 0, me.team);
  const fa = structs.frameAt(a), fb = structs.frameAt(b);
  const cmd = `carry ${fa} ${carrier.rec.pid}`;
  const bob = survivor(h, "bob", { cheats: false });
  expect(h.say(bob, cmd)[0]).toContain("denied");
  expect(h.host.rules.num("MaxPlatformSaddleStructureLimit")).toBe(75);
  expect(h.host.setSetting("MaxPlatformSaddleStructureLimit", "1")).toBe("");
  expect(h.host.setSetting("MaxPersonalTamedDinos", "2")).toBe("");
  expect(h.say(ada, cmd)).toEqual(["Your tribe uses 1 of 2 tame places. This platform needs 2 places."]);
  expect(structs.frames.get(fa)!.carrier).toBe(0);
  expect(h.host.setSetting("MaxPersonalTamedDinos", "3")).toBe("");
  expect(h.say(ada, cmd)[0]).toContain(`carries frame ${fa}`);
  const frame = structs.frames.get(fa)!, x = frame.ox / U, y = frame.oy / U, z = frame.oz / U;
  h.world.ents.setPosition(carrier.e, x + 15, y, z);
  expect(h.host.build.limits.words(id("wall_stone"), x, y, z, frame, me.team)).toBe("15 m from the platform, limit 9 m");
  expect(h.host.taming.count(me.team)).toEqual({ all: 3, ours: 3 });
  expect(h.host.taming.full(me.team)).toBe("Your tribe uses 3 of 3 tame places.");
  expect(h.say(ada, `carry ${fb} ${carrier.e}`)).toEqual(["1 of 1 platforms on the map"]);
  expect(h.say(ada, `carry ${fa} none`)).toEqual([`frame ${fa} is detached`]);
  expect(h.host.taming.count(me.team)).toEqual({ all: 1, ours: 1 });
  expect(h.say(ada, `carry ${fb} ${carrier.e}`)[0]).toContain(`carries frame ${fb}`);
  expect(h.host.setSetting("MaxPlatformSaddleStructureLimit", "2")).toBe("");
  expect(h.say(ada, cmd)[0]).toContain(`carries frame ${fa}`);
  expect(h.host.taming.count(me.team).ours).toBe(3);
  structs.remove(a);
  expect(h.host.taming.count(me.team).ours).toBe(3);
  structs.remove(b);
  expect([structs.frames.carried.size, h.host.taming.count(me.team).ours]).toEqual([0, 1]);
  const other = tame(h, ada, "dodo");
  const next = start(h.world, id("foundation_wood"), 90, 1, 95, 0, me.team);
  const gid = structs.frameAt(next);
  expect(h.host.setSetting("MaxPersonalTamedDinos", "4")).toBe("");
  expect(h.host.setSetting("MaxTamedDinos", "4")).toBe("");
  expect(h.say(ada, `carry ${gid} ${carrier.rec.pid}`)[0]).toContain(`carries frame ${gid}`);
  expect(h.say(ada, `carry ${gid} ${other.rec.pid}`)[0]).toContain(`carries frame ${gid}`);
  expect([structs.frames.get(gid)!.carrier, h.host.taming.count(me.team).all]).toEqual([other.rec.pid, 4]);
  h.host.shutdown();
});

test("piece, distance, gateway and storey limits name the numbers", () => {
  const { h } = camp();
  const b = house(h.world.structs);
  b.put("foundation_stone", 1, 1, 0, 0);
  const f = h.world.structs.frames.get(b.frame())!;
  f.carrier = 9000;
  const set = (name: string, value: string) => expect(h.host.setSetting(name, value)).toBe("");
  const words = (name: string, x = 0, y = 0, z = 0) => h.host.build.limits.words(id(name), f.ox / U + x, f.oy / U + y, f.oz / U + z, f, f.team);
  set("PerPlatformMaxStructuresMultiplier", "0.03125");
  expect(words("wall_stone")).toBe("1 of 1 structures on this platform");
  set("PerPlatformMaxStructuresMultiplier", "1");
  expect(words("wall_stone", 9)).toBe("");
  expect(words("wall_stone", 10)).toBe("10 m from the platform, limit 9 m");
  set("PlatformSaddleBuildAreaBoundsMultiplier", "2");
  expect(words("wall_stone", 10)).toBe("");
  expect(words("gateway_stone", 0, 3)).toBe("0 of 0 gateways on this platform");
  set("MaxGateFrameOnSaddles", "1");
  expect(words("gateway_stone", 0, 3)).toBe("");
  b.put("gateway_stone", 2, 0, 0, 0);
  expect(words("gateway_stone", 0, 3)).toBe("1 of 1 gateways on this platform");
  const form = (name: string) => h.reg.forms.def[id(name)]!;
  expect(words("ceiling_stone", 0, 3 + form("ceiling_stone").at[1])).toBe("");
  expect(words("wall_stone", 0, 3 + form("wall_stone").at[1])).toBe("storey 2 on this platform, limit 1");
  set("bAllowPlatformSaddleMultiFloors", "True");
  expect(words("wall_stone", 0, 3 + form("wall_stone").at[1])).toBe("");
  h.host.shutdown();
});

test("turrets and spikes need the override only on a carried floor", () => {
  const { registry } = compileContent([...CORE_CONTENT, { id: "test:spikes", type: "structure", class: "defence", mesh: "box", color: 3, half: [0.5, 0.5, 0.5], hp: 300 }]);
  const { h, ada, at, me } = camp({ registry: registry!, items: { piece_turret_auto: 2 } });
  const floor = start(h.world, id("foundation_wood"), at.x, at.y + 0.1875, at.z + 3, 0, me.team);
  const f = h.world.structs.frames.get(h.world.structs.frameAt(floor))!;
  const spike = h.reg.index.get("test:spikes")!;
  const words = () => h.host.build.limits.words(spike, at.x, at.y + 0.875, at.z + 3, f, me.team);
  expect(words()).toBe("");
  f.carrier = me.pid;
  const denied = "0 turrets or spike walls allowed on this platform";
  expect(words()).toBe(denied);
  takeInHand(h, ada, id("piece_turret_auto"));
  let code = -1, detail = "";
  ada.onPlaced = p => { code = p.code; detail = limitWords(p); };
  const place = () => {
    ada.command(CMD_PLACE, w => writeRest(w, 0, floor, Math.round(at.x * U), Math.round((at.z + 3) * U), 0));
    h.run(200);
    return code;
  };
  expect(place()).toBe(RESULT_LIMIT);
  expect(detail).toBe(denied);
  expect(h.host.setSetting("OverrideStructurePlatformPrevention", "True")).toBe("");
  expect(words()).toBe("");
  expect(place()).toBe(RESULT_OK);
  expect(h.world.structs.deck.at(h.host.build.last)?.fr).toBe(f.gid);
  expect(h.host.setSetting("PerPlatformMaxStructuresMultiplier", "0.0625")).toBe("");
  expect(words()).toBe("2 of 2 structures on this platform");
  h.host.shutdown();
});

test("a restart keeps the carrier, moved pieces and the goods on deck", () => {
  const { h, ada, me, at } = camp({ save: true, rules: { PersonalTamedDinosSaddleStructureCost: 3 } });
  const carrier = tame(h, ada, "dodo"), structs = h.world.structs;
  const floor = start(h.world, id("foundation_stone"), at.x + 3, at.y + 0.1875, at.z, 0, me.team);
  const f = structs.frames.get(structs.frameAt(floor))!, gid = f.gid;
  const ref = structs.add(id("storage_box"), at.x + 3.2, at.y + 1, at.z, 77, me.team, 90);
  structs.putOnDeck(ref, f);
  const box = h.host.fixtures.ensure(ref);
  h.host.items.mint(box, id("wood"), 5);
  h.host.persistence!.commit(true);
  expect(h.say(ada, `carry ${gid} ${carrier.rec.pid}`)[0]).toContain("carries frame");
  const key = row(structs, floor), local = structs.deck.at(ref)!;
  expect(structs.moveFrame(gid, 95 * U, 12 * U, 95 * U, 16384)).toBe(true);
  const place = row(structs, structs.refAt(gid, key.k0, key.k1)), cargo = row(structs, box.at);
  expect([place.ref !== floor, cargo.ref !== ref, cargo.yaw]).toEqual([true, true, 16461]);
  const next = restart(h), loaded = next.world.structs, saved = loaded.frames.get(gid)!;
  expect([saved.ox, saved.oy, saved.oz, saved.yaw, saved.carrier]).toEqual([95 * U, 12 * U, 95 * U, 16384, carrier.rec.pid]);
  expect(row(loaded, loaded.refAt(gid, key.k0, key.k1))).toEqual(place);
  expect(row(loaded, cargo.ref)).toEqual(cargo);
  expect(loaded.deck.at(cargo.ref)).toMatchObject(local);
  expect(next.host.fixtures.find(cargo.ref)?.pid).toBe(box.pid);
  expect(next.host.items.inv(next.host.fixtures.find(cargo.ref)!).total(id("wood"))).toBe(5);
  expect(next.host.taming.count(me.team)).toEqual({ all: 4, ours: 4 });
  saved.carrier = 0;
  const detached = restart(next);
  expect(detached.world.structs.frames.get(gid)?.carrier).toBe(0);
  expect(detached.world.structs.deck.at(cargo.ref)).toEqual(local);
  expect(detached.host.taming.count(me.team).ours).toBe(1);
  detached.host.shutdown();
});

function loweredDriveway() {
  const { h, ada } = camp({ tribe: "Garage", place: { map: wood([]), at: () => WOOD_SPAWN } });
  const { rec, e } = tame(h, ada, "grayzer");
  ride(h, ada, e);
  const { structs, ents } = h.world;
  const p = pilot(h, ada);
  ents.yaw[e] = p.yaw = 0;
  h.run(600);
  h.host.items.mint(rec, id("piece_foundation_metal"), 10);
  press(h, ada, BTN_CROUCH);
  h.run(1200);
  const f = [...structs.frames.carried][0]!;
  press(h, ada, BTN_PRONE);
  const ramp = [...structs.deck.of(f.gid).keys()][0]!;
  expect(row(structs, ramp).kind).toBe(id("grayzer_driveway"));
  return { h, ada, e, rec, p, f, ramp, structs, ents };
}

test("the tail stays lowered when only rear panels across a chunk edge remain", () => {
  const { h, structs, f } = loweredDriveway();
  expect(structs.moveFrame(f.gid, 160 * U, f.oy, 193 * U, 0)).toBe(true);
  for (const i of [-1, 1]) for (const j of [-5, -3, -1, 1]) {
    const ref = structs.refAt(f.gid, ...keyOf("foundation_metal", i, j, 0, 0));
    expect(structs.remove(ref, GONE_DESTROYED, h.world.tick)).toBe(true);
  }
  expect(f.mount & 1).toBe(1);
  expect(grayzerLock(structs, 160, 193)).toBe(1);
  h.host.shutdown();
});

test("losing a rear panel drops the driveway and releases the brake", () => {
  const { h, ada, f, p, ramp, structs } = loweredDriveway();
  const rear = structs.refAt(f.gid, ...keyOf("foundation_metal", -1, -7, 0, 0));
  expect(structs.remove(rear, GONE_DESTROYED, h.world.tick)).toBe(true);
  h.run(1200);
  expect(row(structs, ramp).kind).toBe(0);
  expect(f.mount & 1).toBe(0);
  expect(ada.world!.structs.frames.get(f.gid)?.mount).toBe(f.mount);
  press(h, ada, BTN_PRONE);
  expect(structs.deck.of(f.gid).size).toBe(0);
  const old = f.oz;
  p.moveZ = 1;
  h.run(1500);
  expect(f.oz - old).toBeGreaterThan(U);
  h.host.shutdown();
});

test("removing the whole platform never leaves the driveway on its own", () => {
  const { h, f, structs, ramp } = loweredDriveway();
  const box = structs.add(id("storage_box"), 161.5, f.oy / U + .5, 161.5, 0, f.team, 1);
  structs.putOnDeck(box, f);
  const found = new Found();
  const n = structs.rowsOf(f.gid, found);
  expect(structs.removeMany(found.refs, n, GONE_DESTROYED, 160, 10, 160, h.world.tick)).toBe(n);
  expect(row(structs, box).kind).toBe(0);
  h.run(500);
  expect(structs.frames.get(f.gid)).toBeUndefined();
  expect(row(structs, ramp).kind).toBe(0);
  h.host.shutdown();
});

test("detaching Grayzer clears its mount and driveway but leaves the tribe's deck", () => {
  const { h, ada, f, structs, ramp } = loweredDriveway();
  expect(h.say(ada, `carry ${f.gid} none`)).toEqual([`frame ${f.gid} is detached`]);
  h.run(500);
  expect([f.carrier, f.mount, f.live]).toEqual([0, 0, 10]);
  expect(row(structs, ramp).kind).toBe(0);
  expect(ada.world!.structs.frames.get(f.gid)?.mount).toBe(0);
  h.host.shutdown();
});

test("a blocked carrier goes back to its deck's chunk as well as its pose", () => {
  const { h, f, e, ents } = loweredDriveway();
  const original = ents.chunk[e]!;
  ents.setPosition(e, 202, ents.y[e]!, ents.z[e]!);
  expect(ents.chunk[e]).not.toBe(original);
  h.run(35);
  expect(ents.x[e]).toBeCloseTo(f.ox / U, 3);
  expect(ents.chunk[e]).toBe(original);
  h.host.shutdown();
});

test("a slide follows replacement panels without moving a reused slot", () => {
  const { h } = camp();
  const { structs } = h.world;
  const b = house(structs);
  const left = b.put("foundation_metal", 1, 1, 0, 0);
  const right = b.put("foundation_metal", 3, 1, 0, 0);
  const f = structs.frames.get(b.frame())!;
  expect(structs.slideFrame(f.gid, f.ox + U, f.oy, f.oz, 0)).toBe(true);
  expect(structs.remove(left)).toBe(true);
  const spare = structs.add(id("storage_box"), 90, 0, 90, 0, f.team, 1);
  expect(spare).toBe(left);
  const moved = b.put("foundation_metal", 3, 3, 0, 0);
  expect(structs.slideFrame(f.gid, f.ox, f.oy, f.oz + U, 16384)).toBe(true);
  expect([row(structs, spare).x, row(structs, spare).z]).toEqual([90, 90]);
  const a = row(structs, moved), c = row(structs, right);
  expect([a.x, a.z, c.x, c.z]).toEqual([105.5, 96.5, 102.5, 96.5]);
  expect([f.minX, f.maxX, f.minZ, f.maxZ]).toEqual([102.5 * U, 105.5 * U, 96.5 * U, 96.5 * U]);
  h.host.shutdown();
});

test("a lost carrier leaves the old team's deck without a rider binding", () => {
  const { h, ada, f, rec, structs, ramp } = loweredDriveway();
  const owner = f.team;
  rec.team = 0;
  h.run(500);
  expect([f.team, f.carrier, f.mount, f.live]).toEqual([owner, 0, 0, 10]);
  expect(row(structs, ramp).kind).toBe(0);
  expect(ada.world!.structs.frames.get(f.gid)?.mount).toBe(0);
  h.host.shutdown();
});
