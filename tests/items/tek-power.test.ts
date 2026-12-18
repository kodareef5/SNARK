// Element and the Tek Generator (content/items/tek-power.ts, server/tekpower.ts): what powers a device, when the power
// turns, and the content behind it.

import { expect, test } from "bun:test";
import { artTest } from "../fixtures/needs-art.ts";
import { corePack } from "../fixtures/pack.ts";
import { Camera } from "../../client/core/render/camera.ts";
import { GeneratorMotes } from "../../client/core/render/generator-motes.ts";
import { DETAIL_FLOATS, FramePacket } from "../../client/core/render/packet.ts";
import { generatorSound } from "../../client/core/sound/generator.ts";
import type { OwnedLoop } from "../../client/core/sound/sounds.ts";
import { soundView } from "../../client/core/sound/view.ts";
import { generatorNear } from "../../client/core/tek-near.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { starterBook } from "../../content/supply/starter.ts";
import { lodVertices, VERTEX_BYTES } from "../../shared/pack/pack.ts";
import { TICK_RATE, STRUCT_UNITS as U } from "../../shared/coords.ts";
import type { ItemDef, StructureDef } from "../../shared/content/defs.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, CMD_PLACE, CMD_STRUCT, MOVE_AUTO, OWN_TEK_HUM, RESULT_INVALID, RESULT_OK, RESULT_SHORT, S_OWN } from "../../shared/net/protocol.ts";
import { writeNew } from "../../shared/net/place.ts";
import { tableKey } from "../../shared/supply/book.ts";
import { NO_PIN, STRUCT_DEMOLISH, STRUCT_LIGHT, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { takeInHand } from "../fixtures/gather.ts";
import { house } from "../fixtures/house.ts";
import type { Harness } from "../fixtures/net.ts";
import { start } from "../fixtures/slots.ts";
import { coreRegistry } from "../fixtures/world.ts";
import tekshield from "../../modules/tekshield.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import { camp, id, put, restart, send, survivor, type CampOptions } from "../kit/kit.ts";
import { pond } from "../kit/places.ts";

/** Hours an element burns in these tests: 36 s. */
const HOURS = 0.01;
const BURN = Math.round(HOURS * 3600 * TICK_RATE);

/** A camp with a Tek Generator ada set down 4 m north of her, and the element given to it. */
function generator(o: CampOptions = {}, elements = 1) {
  const c = camp({ ...o, rules: { TekGeneratorElementHours: HOURS, ...o.rules }, items: { piece_tek_generator: 1, ...o.items } });
  const { h, ada, at } = c;
  takeInHand(h, ada, id("piece_tek_generator"));
  expect(send(h, ada, CMD_PLACE, (w) => writeNew(w, 0, Math.round(at.x * U), Math.round((at.z + 4) * U), 0))).toBe(RESULT_OK);
  const ref = h.host.build.last;
  const rec = h.host.fixtures.ensure(ref);
  if (elements > 0) h.host.items.mint(rec, id("element"), elements);
  const t = h.world.structs.chunks[Math.floor(ref / 65536)]!;
  return { ...c, ref, rec, gx: t.x[ref & 0xffff]!, gz: t.z[ref & 0xffff]! };
}

const light = (h: Harness, s: ClientSession, ref: number): number => send(h, s, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_LIGHT)));

/** Every onPower the generator's tek power emits, as [id, on]. */
function told(h: Harness): [number, boolean][] {
  const out: [number, boolean][] = [];
  h.host.tekPower.onPower.on((dev, on) => void out.push([dev, on]));
  return out;
}

function humChanges(h: Harness, s: ClientSession): boolean[] {
  const conn = h.client(s)!.conn, write = conn.send.bind(conn);
  const bits: boolean[] = [];
  conn.send = (ch, bytes) => {
    if (bytes[0] === S_OWN && bytes[1] === OWN_TEK_HUM) {
      expect(bytes.length).toBe(3);
      bits.push(bytes[2] !== 0);
    }
    write(ch, bytes);
  };
  return bits;
}

/** The server alone, ticking. */
const skip = (h: Harness, ticks: number, each?: () => void): void => {
  for (let i = 0; i < ticks; i++) {
    h.server.tick();
    each?.();
  }
};

test("a survivor fuels an open Tek generator from the bag and switches it on and off", () => {
  const { h, ada, ref } = generator({ items: { element: 2 } }, 0);
  const fuel = id("element"), off = id("tek_generator");
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_USE), w.u16(NO_PIN)))).toBe(RESULT_OK);
  h.run(200);
  expect(ada.station).toMatchObject({ ref, kind: off, out: 0 });
  expect(ada.open!.inventory.total(fuel)).toBe(0);
  expect(light(h, ada, ref)).toBe(RESULT_SHORT);
  const slot = ada.inventory!.item.indexOf(fuel);
  expect(send(h, ada, CMD_MOVE, (w) => {
    w.bits(BOX_SELF, 1);
    w.varint(slot);
    w.bits(BOX_OPEN, 1);
    w.varint(MOVE_AUTO);
    w.u16(0);
    w.u16(fuel);
  })).toBe(RESULT_OK);
  h.run(200);
  expect([ada.inventory!.total(fuel), ada.open!.inventory.total(fuel)]).toEqual([0, 2]);
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.run(200);
  expect(ada.station).toMatchObject({ ref, kind: id("tek_generator_lit") });
  expect(ada.station!.out).toBeGreaterThan(ada.serverTick);
  expect([ada.open!.inventory.total(fuel), h.host.tekPower.count]).toEqual([1, 1]);
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.run(200);
  expect(ada.station).toMatchObject({ ref, kind: off, out: 0 });
  expect([ada.open!.inventory.total(fuel), h.host.tekPower.count]).toEqual([1, 0]);
  expect(h.host.items.audit()).toEqual([]);
  h.host.shutdown();
});

test("an element burns its hours whether its generator is read every tick or never", () => {
  const { h, ada, me, at } = camp({ rules: { TekGeneratorElementHours: HOURS }, items: { piece_tek_generator: 2 } });
  const refs: number[] = [];
  for (const dx of [-3, 3]) {
    takeInHand(h, ada, id("piece_tek_generator"));
    expect(send(h, ada, CMD_PLACE, (w) => writeNew(w, 0, Math.round((at.x + dx) * U), Math.round((at.z + 4) * U), 0))).toBe(RESULT_OK);
    refs.push(h.host.build.last);
  }
  const recs = refs.map((ref) => h.host.fixtures.ensure(ref));
  for (const rec of recs) h.host.items.mint(rec, id("element"), 3);
  const changes = humChanges(h, ada);
  const lit = new Map<number, number>();
  const out = new Map<number, number>();
  h.host.stations.onSwap((rec, t, _from, to) => void (h.world.reg.burning[to] === 1 ? lit : out).set(rec.at, t));
  for (const ref of refs) expect(light(h, ada, ref)).toBe(RESULT_OK);
  expect(h.host.tekPower.count).toBe(2);
  // The first is opened every tick, the path a player looking at it takes; the second only by its deadline.
  skip(h, 3 * BURN + 2 * TICK_RATE, () => void h.host.items.inv(recs[0]!));
  expect(changes).toEqual([true, false]);
  expect(refs.map((ref) => out.get(ref)! - lit.get(ref)!)).toEqual([3 * BURN, 3 * BURN]);
  expect([recs.map((r) => r.inv!.total(id("element"))), h.host.tekPower.count, me.team !== 0]).toEqual([[0, 0], 0, true]);
});

test("a lit generator powers its tribe within reach; burnt out, it powers none", () => {
  const { h, ada, me, ref, gx, gz } = generator();
  const heard = told(h);
  const near = 9001, far = 9002;
  h.host.tekPower.watch(near, me.team, gx + 59, gz);
  h.host.tekPower.watch(far, me.team, gx + 61, gz);
  expect([h.host.tekPower.powered(near), h.host.tekPower.poweredRef(ref)]).toEqual([false, false]);

  expect(light(h, ada, ref)).toBe(RESULT_OK);
  expect([h.host.tekPower.powered(near), h.host.tekPower.powered(far), h.host.tekPower.poweredRef(ref)]).toEqual([true, false, true]);
  expect([h.host.tekPower.poweredAt(me.team, gx, gz + 59), h.host.tekPower.poweredAt(me.team, gx + 43, gz + 43)]).toEqual([true, false]);
  expect(heard).toEqual([[near, true]]);

  skip(h, BURN + TICK_RATE);
  expect([h.host.tekPower.powered(near), h.host.tekPower.count]).toEqual([false, 0]);
  expect(heard).toEqual([[near, true], [near, false]]);
});

test("a stranger hears a generator on arrival and loses it on leaving or power off", () => {
  const { h, ada, ref, at } = generator();
  const near = { x: at.x + 2, z: at.z };
  const bob = survivor(h, "bob", { at: near });
  const bits = humChanges(h, bob);
  expect(bob.tekHum).toBe(false);
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.run(200);
  expect(bob.tekHum).toBe(true);
  put(h, bob, { x: at.x + 45, z: at.z });
  h.run(200);
  expect(bob.tekHum).toBe(false);
  put(h, bob, near);
  h.run(200);
  expect(bob.tekHum).toBe(true);
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.run(200);
  expect(bob.tekHum).toBe(false);
  expect(bits).toEqual([true, false, true, false]);
  h.host.shutdown();
});

test("a room closing strips location from both the hum and motes in the same frame", () => {
  const { h, ada, at } = camp();
  h.client(ada)!.admin = false;
  const gx = at.x, gz = at.z + 12, team = 999_005, kind = id("tek_generator");
  const b = house(h.world.structs, 0, gx - 4.5, gz - 4.5, team);
  b.room(0, 0, 3, { s: k => k === 1 ? "doorframe_stone" : null });
  const door = b.put("door_stone", 3, 0, 0, 0);
  const floor = 2 * h.reg.halfY[id("foundation_stone")]!;
  const ref = h.world.structs.add(kind, gx, floor + h.reg.halfY[kind]!, gz, 0, team, 100);
  h.host.items.mint(h.host.fixtures.ensure(ref), id("element"), 2);
  expect(h.host.stations.toggle(ref)).toBe(RESULT_OK);
  h.run(1000);
  const table = () => ada.world!.structs.chunks[Math.floor(ref / 65536)];
  expect(ada.tekHum).toBe(true);
  expect(table()?.kind[ref & 65535] ?? 0).toBe(0);
  expect(soundView(ada).generator?.placed).toBe(false);
  h.world.structs.remove(door);
  const open = b.put("door_open_stone", 3, 0, 0, 0);
  h.run(1000);
  const cam = new Camera(), packet = new FramePacket(), motes = new GeneratorMotes();
  cam.x = at.x; cam.y = ada.own.y + 1; cam.z = at.z; cam.update();
  const frame = (lit: boolean) => {
    const view = soundView(ada);
    const fires: number[] = [];
    view.lit!(gx, gz, 10, fires);
    expect(fires).toEqual([]);
    const loops: Parameters<OwnedLoop>[] = [];
    generatorSound(view.generator, cam.x, cam.y, cam.z, 1, (...args) => void loops.push(args));
    motes.build(ada, cam, 700, lit);
    packet.detailCount = 0;
    motes.write(packet);
    for (let i = 0; i < motes.count; i++) {
      const a = i * DETAIL_FLOATS;
      const d = cam.depth(packet.details[a]!, packet.details[a + 1]!, packet.details[a + 2]!);
      expect(d).toBeGreaterThan(cam.near);
      expect(d).toBeLessThan(cam.near + 0.02);
    }
    return loops;
  };
  const visible = frame(true);
  expect(visible.length).toBe(2);
  expect(visible[0]![3]).toBe(gx);
  expect(visible[0]![5]).toBe(gz);
  expect(visible[0]![7]).toBe(true);
  expect(motes.count).toBeGreaterThan(8);
  h.world.structs.remove(open);
  b.put("door_stone", 3, 0, 0, 0);
  let withdrawn = false;
  h.run(800, () => {
    const spot = generatorNear(ada);
    if (!withdrawn && table()?.concealed?.has(ref & 65535)) {
      expect(spot?.placed).toBe(false);
      withdrawn = true;
    }
  });
  expect(withdrawn).toBe(true);
  const hidden = frame(false);
  expect(motes.count).toBeGreaterThan(0);
  expect(motes.count).toBeLessThanOrEqual(4);
  for (const row of hidden) expect(row.slice(3, 6)).toEqual([cam.x, cam.y, cam.z]);
  expect(soundView(ada).generator).toMatchObject({ placed: false, x: 0, y: 0, z: 0 });
  expect(h.host.stations.toggle(ref)).toBe(RESULT_OK);
  h.run(200);
  for (const row of frame(true)) expect(row[7]).toBe(false);
  expect(motes.count).toBe(0);
  h.host.shutdown();
});

test("another tribe's device beside a lit generator is not powered", () => {
  const { h, ada, me, ref, gx, gz, at } = generator();
  const bob = survivor(h, "bob", { at: { x: at.x + 2, z: at.z } });
  const his = h.host.records.byPid.get(h.client(bob)!.pid)!;
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.host.tekPower.watch(1, his.team, gx + 2, gz);
  expect([his.team !== me.team, h.host.tekPower.poweredAt(his.team, gx + 2, gz), h.host.tekPower.powered(1), h.host.tekPower.poweredAt(me.team, gx + 2, gz)]).toEqual([true, false, false, true]);
  expect(h.host.tekPower.poweredAt(0, gx, gz)).toBe(false);
});

test("a lit generator powers devices at its new place when its platform moves", () => {
  const { h, ada, me, rec, ref, gx, gz } = generator();
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  const structs = h.world.structs;
  const floor = start(h.world, id("foundation_wood"), gx, rec.y - 1, gz, 0, me.team);
  const f = structs.frames.get(structs.frameAt(floor))!;
  f.carrier = me.pid;
  structs.putOnDeck(ref, f);
  h.host.tekPower.watch(1, me.team, gx, gz);
  h.host.tekPower.watch(2, me.team, gx + 64, gz);
  expect(structs.moveFrame(f.gid, f.ox + 64 * U, f.oy, f.oz, f.yaw)).toBe(true);
  expect(rec.at).not.toBe(ref);
  expect([h.host.tekPower.count, h.host.tekPower.powered(1), h.host.tekPower.powered(2)]).toEqual([1, false, true]);
});

test("a generator demolished while lit stops powering, and its device is told", () => {
  const { h, ada, me, ref, gx, gz } = generator({}, 5);
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  h.host.tekPower.watch(7, me.team, gx + 10, gz);
  const heard = told(h);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(ref), w.u8(STRUCT_DEMOLISH)))).toBe(RESULT_OK);
  h.run(200);
  expect([h.world.structs.count, h.host.tekPower.count, h.host.tekPower.powered(7), heard]).toEqual([0, 0, false, [[7, false]]]);
});

test("TekGeneratorRange sets the reach, and a live change moves it", () => {
  const { h, ada, me, ref, gx, gz } = generator({}, 5);
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  const heard = told(h);
  h.host.tekPower.watch(1, me.team, gx + 45, gz);
  h.host.tekPower.watch(2, me.team, gx + 75, gz);
  expect([h.host.tekPower.powered(1), h.host.tekPower.powered(2)]).toEqual([true, false]);
  h.say(ada, "setting TekGeneratorRange 30");
  h.run(200);
  expect([h.host.tekPower.powered(1), h.host.tekPower.poweredAt(me.team, gx + 29, gz), heard]).toEqual([false, true, [[1, false]]]);
  h.say(ada, "setting TekGeneratorRange 80");
  h.run(200);
  expect([h.host.tekPower.powered(1), h.host.tekPower.powered(2), heard]).toEqual([true, true, [[1, false], [1, true], [2, true]]]);
});

test("TekGeneratorElementHours times the element, and a live change reaches the content", () => {
  const { h, ada } = camp({ rules: { TekGeneratorElementHours: 2 } });
  const [out, lit, element] = [id("tek_generator"), id("tek_generator_lit"), id("element")];
  expect([h.world.reg.stationFuel[out]![element], h.world.reg.stationFuel[lit]![element]]).toEqual([2 * 3600 * TICK_RATE, 2 * 3600 * TICK_RATE]);
  h.say(ada, "setting TekGeneratorElementHours 5");
  h.run(200);
  expect(h.world.reg.stationFuel[lit]![element]).toBe(5 * 3600 * TICK_RATE);
  h.say(ada, "setting FuelConsumptionIntervalMultiplier 2");
  h.run(200);
  expect(h.world.reg.stationFuel[lit]![element]).toBe(10 * 3600 * TICK_RATE);
});

test("a lit generator still powers after a restart, and goes out on time", () => {
  const { h, ada, me, ref, gx, gz } = generator({ save: true }, 2);
  expect(light(h, ada, ref)).toBe(RESULT_OK);
  skip(h, BURN / 2);
  const outAt = h.host.fixtures.find(ref)!.fire!.out;
  ada.close();
  h.run(200);
  const next = restart(h);
  expect([next.host.tekPower.count, next.host.tekPower.poweredAt(me.team, gx + 20, gz)]).toEqual([1, true]);
  next.host.tekPower.watch(3, me.team, gx + 20, gz);
  const heard = told(next);
  skip(next, outAt - next.world.tick + TICK_RATE);
  expect([next.host.tekPower.count, heard]).toEqual([0, [[3, false]]]);
});

test("element and shards are made at the fabricator, the generator is Tek tier, and drops hold them", () => {
  const reg = coreRegistry();
  const def = (name: string) => reg.defs[reg.index.get(`core:${name}`)!]!;
  const craft = (name: string) => (def(name) as ItemDef).craft!;
  expect([craft("element").at, craft("element_shard").at, craft("piece_tek_generator").at]).toEqual(["core:fabricator", "core:fabricator", "core:fabricator"]);
  expect([craft("element_shard").needs, craft("element_shard").count]).toEqual([[{ item: "core:element", count: 1 }], 100]);
  for (const name of ["element", "element_shard", "piece_tek_generator"]) expect(def(`engram-${name}`)).toMatchObject({ level: 90 });
  expect(def("engram-piece_tek_generator")).toMatchObject({ requires: ["core:engram-piece_fabricator", "core:engram-element"] });
  for (const kind of ["tek_generator", "tek_generator_lit"]) expect(def(kind)).toMatchObject({ class: "station", mesh: "shape", powers: { radius: 60 }, burns: [{ item: "core:element", seconds: 18 * 3600 }] });
  expect((def("tek_generator") as StructureDef).lights).toBe("core:tek_generator_lit");

  // The UFO's core rolls the best tier's arms, armour, works and voyage tables (modules/ufo.ts).
  const book = starterBook();
  const items = (table: string): string[] => book.tables[table]!.slots.flatMap((s) => s.from.flatMap((f) => (f.set ? book.sets[f.set]!.entries.flatMap((e) => e.items) : [])));
  for (const cls of ["arms", "armour", "works", "voyage"]) expect(items(tableKey("meridian", cls))).toContain("core:element_shard");
  for (const cls of ["works", "voyage"]) expect(items(tableKey("meridian", cls))).toContain("core:element");
});

test("element and shards stay on their server, as in ARK", () => {
  const reg = coreRegistry();
  for (const name of ["core:element", "core:element_shard"]) expect((reg.defs[reg.index.get(name)!] as ItemDef).travels).toBe(false);
});

test("a Tek generator lights on the seabed, where a campfire does not, and powers a shield", () => {
  const place = pond();
  const { h, ada, me } = camp({ place, rules: { TekGeneratorElementHours: HOURS, ShieldPowerUpTimeInSeconds: 0 }, items: { piece_tek_shield: 1 }, host: { modules: [tekshield] } });
  const hf = h.world.hf, { x, z } = place.water;
  const on = (kind: string, dx: number, fuel: string): number => {
    const k = id(kind);
    const ref = h.world.structs.add(k, x + dx, Math.ceil(hf.heightAt(x + dx, z) * U) / U + h.reg.halfY[k]!, z, 0, me.team, 5000);
    h.host.items.mint(h.host.fixtures.ensure(ref), id(fuel), 5);
    return h.host.stations.toggle(ref);
  };
  expect(hf.waterAt(x, z) - hf.heightAt(x, z)).toBeGreaterThan(3);
  expect([on("tek_generator", 0, "element"), on("campfire", 4, "wood")]).toEqual([RESULT_OK, RESULT_INVALID]);
  const shield = setDown(h, ada, "core:piece_tek_shield", 0, 4);
  h.host.items.mint(h.host.fixtures.ensure(shield), id("element"), 5);
  // A shield set down with no element looks for it again within ten seconds.
  h.run(11000);
  const dev = h.host.devices.at(shield)!;
  const row = h.host.fieldEngine.rows().find((i) => h.host.fieldEngine.view(i)!.device === dev.id);
  expect([dev.powered, row !== undefined && h.host.fieldEngine.view(row)!.state]).toEqual([true, "up"]);
});

artTest("Tek machines and fuel keep their shape and use powered finishes up close", () => {
  const { meshes, materials } = corePack().header;
  const check = (id: string, lit: boolean) => {
    const mesh = meshes.find(m => m.id === "core:" + id)!;
    expect(mesh.flat).toBe(2);
    expect(mesh.lods.length).toBe(4);
    for (const [level, lod] of mesh.lods.entries()) {
      if (level) expect(lod.indexCount).toBeLessThan(mesh.lods[level - 1]!.indexCount);
      if (id.startsWith("tek_")) expect(lod.vertexCount).toBeLessThanOrEqual([12000, 5600, 2700, 1200][level]!);
      if (id.startsWith("tek_generator")) {
        const bytes = lodVertices(corePack(), lod);
        const joints = new Set<number>();
        for (let v = 7; v < bytes.length; v += VERTEX_BYTES) joints.add(bytes[v]!);
        expect(joints).toEqual(new Set([0, 1]));
      }
      if (level >= mesh.flat!) expect(lod.sections).toBeUndefined();
      else {
        const passes = lod.sections!.filter((_, i) => i % 3 === 0).map(i => materials![i]!);
        expect(passes.every(m => m.base >= 0 && m.normal >= 0 && m.mro >= 0)).toBe(true);
        expect(passes.some(m => m.emissive > 0)).toBe(lit);
        if (id.startsWith("tek_")) {
          expect(passes.length).toBeLessThanOrEqual(2);
          expect(passes.some(m => m.id === "core:tek-energy/machined")).toBe(true);
          const lens = passes.find(m => m.id === "core:tek-energy/" + (lit ? "current" : "cold"))!;
          expect(lens.emissive).toBeLessThanOrEqual(2);
          expect(passes.filter(m => m !== lens).every(m => !m.emissive)).toBe(true);
        }
      }
    }
  };
  check("tek_shield", false);
  check("tek_shield_on", true);
  check("tek_generator", false);
  check("tek_generator_lit", true);
  check("element/dropped", true);
  check("element_shard/dropped", true);
});
