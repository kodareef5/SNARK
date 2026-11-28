// The devices' index: a device is its fixture record, found by tribe, kind and place, kept through each way a piece goes,
// a tribe merge, a fall and a restart.
import { expect, test } from "bun:test";
import { loadConfig } from "../../server/settings/config.ts";
import { DEVICE } from "../../server/devices.ts";
import { DECAY_EVERY } from "../../server/decay.ts";
import { TICK_RATE } from "../../shared/coords.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { GONE_TAKEN } from "../../shared/world/structures.ts";
import { STRUCT_DEMOLISH, STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import { deviceCamp, setDown, useDevice } from "../fixtures/device-kinds.ts";
import { record, restart, send, survivor } from "../kit/kit.ts";

const act = (ref: number, action: number) => (w: { u32(n: number): void; u8(n: number): void }) => (w.u32(ref), w.u8(action));

test("a device set down gets its record at once and is found by tribe, kind and place", () => {
  const { h, ada, me, heard } = deviceCamp();
  const box = setDown(h, ada, "test:piece_switch_box", 0, 3);
  const beacon = setDown(h, ada, "test:piece_beacon", 3, 0);
  const far = setDown(h, ada, "test:piece_beacon", -3, 0);
  h.run(100);
  const boxes = heard.boxes!, beacons = heard.beacons!;
  const id = h.host.fixtures.find(box)!.pid;
  expect(h.host.devices.at(box)!.id).toBe(id);
  expect([boxes.count(me.team), beacons.count(me.team), beacons.count(me.team, "test:beacon"), beacons.count(me.team, "test:beacon_on")]).toEqual([1, 2, 2, 0]);
  expect(boxes.get(id)!.kind).toBe("test:switch_box");
  // A def answers only for its own devices.
  expect(beacons.get(id)).toBeNull();
  const d = boxes.get(id)!;
  expect([d.team, d.bag.presses, d.lock, d.powered, d.hp]).toEqual([me.team, 0, "open", false, 800]);
  const b = h.host.devices.at(beacon)!;
  expect(beacons.near(b.x, b.z, 1).map((v) => v.id)).toEqual([b.id]);
  expect(beacons.near(b.x, b.z, 7).length).toBe(2);
  expect(boxes.of(me.team + 1)).toEqual([]);
  expect(heard.lines).toEqual(["placed test:switch_box by a survivor", "placed test:beacon", "placed test:beacon"]);
  expect(h.host.devices.at(far)!.kind).toBe("test:beacon");
});

test("two tribes each see their own devices", () => {
  const { h, ada, me, heard, at } = deviceCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 12, z: at.z }, tribe: "Blues", items: { "test:piece_beacon": 2 } });
  setDown(h, ada, "test:piece_beacon", 0, 3);
  setDown(h, bob, "test:piece_beacon", 0, 3);
  setDown(h, bob, "test:piece_beacon", 0, -3);
  h.run(100);
  const blues = record(h, bob).team;
  expect(blues).not.toBe(me.team);
  expect([heard.beacons!.count(me.team), heard.beacons!.count(blues)]).toEqual([1, 2]);
  expect(heard.beacons!.of(blues).every((d) => d.team === blues)).toBe(true);
});

test("each way a piece goes tells its device how: destroyed, picked, demolished, admin", () => {
  const { h, ada, me, heard } = deviceCamp({ rules: { AlwaysAllowStructurePickup: true } });
  const refs = [setDown(h, ada, "test:piece_beacon", 0, 3), setDown(h, ada, "test:piece_beacon", 3, 0), setDown(h, ada, "test:piece_beacon", -3, 0), setDown(h, ada, "test:piece_beacon", 0, -3)];
  h.run(100);
  heard.lines.length = 0;
  h.world.structs.damage(refs[0]!, 1e9, h.world.tick);
  expect(send(h, ada, CMD_STRUCT, act(refs[1]!, STRUCT_PICKUP))).toBe(RESULT_OK);
  expect(send(h, ada, CMD_STRUCT, act(refs[2]!, STRUCT_DEMOLISH))).toBe(RESULT_OK);
  h.world.structs.remove(refs[3]!, GONE_TAKEN, h.world.tick);
  h.run(100);
  expect(heard.lines).toEqual(["removed test:beacon destroyed", "removed test:beacon picked", "removed test:beacon demolished", "removed test:beacon admin"]);
  expect([heard.beacons!.count(me.team), h.host.devices.byId.size, h.host.fixtures.count]).toEqual([0, 0, 0]);
  expect(h.host.items.audit()).toEqual([]);
});

test("a device left to decay is taken down as decayed", () => {
  const { h, ada, heard } = deviceCamp({ host: { config: loadConfig({}, ["-AutoDestroyStructures"]).rules } });
  setDown(h, ada, "test:piece_beacon", 0, 3);
  for (const line of ["setting PvPStructureDecay True", "setting PvEStructureDecayPeriodMultiplier 0.0001", "setting AutoDestroyOldStructuresMultiplier 1"]) h.say(ada, line);
  heard.lines.length = 0;
  // Four days a ten-thousandth over is 35 s; she leaves, and the sweep after it takes the beacon.
  h.ends[0]!.close();
  h.run(36000 + (2 * DECAY_EVERY * 1000) / TICK_RATE);
  expect(heard.lines).toEqual(["removed test:beacon decayed"]);
});

test("a tribe merge moves its devices to the tribe joined", () => {
  const { h, ada, me, heard, at } = deviceCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 2, z: at.z }, items: { "test:piece_switch_box": 1 } });
  const was = record(h, bob).team;
  const box = setDown(h, bob, "test:piece_switch_box", 0, 4);
  h.run(100);
  expect(heard.boxes!.count(was)).toBe(1);
  h.say(ada, "tribe invite bob");
  expect(h.say(bob, "tribe accept")[0]).toContain("You joined");
  expect([heard.boxes!.count(was), heard.boxes!.count(me.team), h.host.devices.at(box)!.team]).toEqual([0, 1, me.team]);
});

test("a collapse destroys a device that cannot fall whole; one that can lands with its id", () => {
  const { h, ada, me, heard } = deviceCamp({ items: { piece_foundation_wood: 1, "test:piece_switch_box": 1, "test:piece_beacon": 1 } });
  const floor = setDown(h, ada, "core:piece_foundation_wood", 0, 4);
  const t = h.world.structs.chunks[floor >>> 16]!, s = floor & 65535;
  // On the foundation, either side of its middle.
  const onFloor = (item: string, dx: number): number => {
    const e = h.ent(ada);
    return setDown(h, ada, item, t.x[s]! + dx - h.world.ents.x[e]!, t.z[s]! - h.world.ents.z[e]!, floor);
  };
  const box = onFloor("test:piece_switch_box", -0.8), beacon = onFloor("test:piece_beacon", 0.8);
  h.run(100);
  const id = h.host.fixtures.find(box)!.pid;
  expect([h.host.devices.at(beacon)!.kind, h.world.structs.chunks[box >>> 16]!.y[box & 65535]! > t.y[s]!]).toEqual(["test:beacon", true]);
  heard.lines.length = 0;
  h.world.structs.damage(floor, 1e9, h.world.tick);
  h.run(1500);
  expect(heard.lines).toEqual(["removed test:beacon destroyed"]);
  // The box fell whole and was set down again, with the same record and id.
  const at = h.host.records.byPid.get(id)!.at;
  expect([h.host.build.landed, at >= 0, h.host.devices.at(at)?.id, heard.boxes!.count(me.team), heard.boxes!.get(id)!.hp]).toEqual([1, true, id, 1, 800]);
});

test("a restart keeps each device's id, bag and name, and resumes them", () => {
  const { h, ada, me, heard } = deviceCamp({ save: true });
  const box = setDown(h, ada, "test:piece_switch_box", 0, 3);
  setDown(h, ada, "test:piece_beacon", 3, 0);
  h.run(100);
  const id = h.host.fixtures.find(box)!.pid;
  expect(useDevice(h, ada, box, 1)).toBe(RESULT_OK);
  expect(useDevice(h, ada, box, 1)).toBe(RESULT_OK);
  h.run(100);
  expect(h.host.fixtures.find(box)!.part(DEVICE)!.json).toBe('{"presses":2}');
  ada.close();
  h.run(200);
  heard.lines.length = 0;
  const next = restart(h);
  next.run(100);
  expect(heard.boxes!.get(id)!.bag.presses).toBe(2);
  expect([heard.boxes!.count(me.team), heard.beacons!.count(me.team)]).toEqual([1, 1]);
  expect(heard.lines.sort()).toEqual(["resumed test:beacon", "resumed test:switch_box at 2"]);
});
