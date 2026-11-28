// The fixture module end to end: a survivor sets devices down and uses them, and the module's handlers, panels, swaps
// and power run as the contract says, from the devices' own row.
import { expect, test } from "bun:test";
import { Harness } from "../fixtures/net.ts";
import { boxPanel, deviceCamp, deviceModule, deviceRegistry, setDown, useDevice } from "../fixtures/device-kinds.ts";
import { listener } from "../fixtures/module.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { NO_PIN, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { DEVICE, DEVICE_BAG_BYTES } from "../../server/devices.ts";
import { send } from "../kit/kit.ts";

test("the use button opens a box's panel; a press counts, is told and saved", () => {
  const { h, ada, heard } = deviceCamp();
  const box = setDown(h, ada, "test:piece_switch_box", 0, 2.5);
  h.run(100);
  const id = h.host.fixtures.find(box)!.pid, pid = h.client(ada)!.pid;
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(box), w.u8(STRUCT_USE), w.u16(NO_PIN)))).toBe(RESULT_OK);
  h.run(100);
  expect(h.host.devices.openFor(pid)).toBe(id);
  for (let i = 0; i < 3; i++) expect(useDevice(h, ada, box, 1)).toBe(RESULT_OK);
  h.run(200);
  expect(ada.log.map((l) => l.text).filter((t) => t.startsWith("pressed"))).toEqual(["pressed 1", "pressed 2", "pressed 3"]);
  expect(heard.boxes!.get(id)!.bag.presses).toBe(3);
  expect(h.host.fixtures.find(box)!.part(DEVICE)!.json).toBe('{"presses":3}');
  expect(boxPanel(heard.boxes!.get(id)!).rows[0]).toEqual({ type: "text", text: "Pressed 3 times" });
});

test("a beacon turns into its twin by its own action and by power, and back", () => {
  const { h, ada, me, heard } = deviceCamp();
  const beacon = setDown(h, ada, "test:piece_beacon", 0, 2.5);
  h.run(100);
  const id = h.host.fixtures.find(beacon)!.pid;
  heard.lines.length = 0;
  expect(useDevice(h, ada, beacon, 0)).toBe(RESULT_OK);
  h.run(100);
  expect([heard.beacons!.get(id)!.kind, heard.beacons!.count(me.team, "test:beacon_on")]).toEqual(["test:beacon_on", 1]);
  expect(useDevice(h, ada, beacon, 0)).toBe(RESULT_OK);
  h.run(100);
  // Power turns it on and off again; a second word of the same changes nothing.
  expect([h.host.devices.setPower(beacon, true), h.host.devices.setPower(beacon, true)]).toEqual([true, true]);
  h.run(100);
  expect([heard.beacons!.get(id)!.kind, heard.beacons!.get(id)!.powered]).toEqual(["test:beacon_on", true]);
  expect(h.host.devices.setPower(beacon, false)).toBe(true);
  h.run(100);
  expect(heard.lines).toEqual([
    "swapped test:beacon to test:beacon_on",
    "swapped test:beacon_on to test:beacon",
    "swapped test:beacon to test:beacon_on",
    "power on at test:beacon_on",
    "swapped test:beacon_on to test:beacon",
    "power off at test:beacon",
  ]);
  // A piece that is no device has no power to give.
  expect(h.host.devices.setPower(beacon + 1, true)).toBe(false);
});

test("handlers run in the devices' row, after the request that caused them", () => {
  const { h, ada, heard } = deviceCamp();
  const before = h.host.devices.ran;
  setDown(h, ada, "test:piece_beacon", 0, 2.5);
  // Placed and heard in the same tick, never inside the build request.
  expect(heard.lines).toEqual(["placed test:beacon"]);
  expect(h.host.devices.ran).toBe(before + 1);
});

test("a bag over 2 KB is not kept, and a panel that breaks a cap throws", () => {
  const lines: string[] = [];
  const mod = deviceModule();
  const harness = new Harness({}, 1, 60, { dev: true, modules: [mod.def], log: (l) => void lines.push(l) }, deviceRegistry());
  const h = harness;
  const ada = h.join("ada");
  h.run(600);
  h.say(ada, "enablecheats");
  h.say(ada, "give test:piece_switch_box 1");
  const box = setDown(h, ada, "test:piece_switch_box", 0, 2.5);
  h.run(100);
  const d = mod.heard.boxes!.get(h.host.fixtures.find(box)!.pid)!;
  d.bag.big = "x".repeat(DEVICE_BAG_BYTES);
  d.touch();
  expect([d.bag.big === undefined, d.bag.presses]).toEqual([true, 0]);
  expect(lines.some((l) => l.includes("over 2048"))).toBe(true);
  // A panel that breaks a cap or names no action of its def is thrown back to the module.
  expect(() => mod.heard.m!.panel(1, d.id, { title: "t".repeat(49), rows: [] })).toThrow("at most 48");
  expect(() => mod.heard.m!.panel(1, d.id, { title: "ok", rows: [{ type: "button", action: "nothing", label: "x" }] })).toThrow("no action");
});

test("a def is bound in setup only, to device kinds no other def holds", () => {
  const late = listener("late", []);
  const h = new Harness({}, 1, 60, { modules: [late.def], log: () => {} }, deviceRegistry());
  expect(() => late.heard.context!.device({ kinds: ["test:beacon"], on: {} })).toThrow("in setup");
  const bad = (kinds: string[]) => listener("bad", [], (m) => void m.device({ kinds, on: {} })).def;
  expect(() => new Harness({}, 1, 60, { modules: [bad(["core:storage_box"])], log: () => {} }, deviceRegistry())).toThrow("no structure with the device facet");
  expect(() => new Harness({}, 1, 60, { modules: [deviceModule().def, bad(["test:beacon"])], log: () => {} }, deviceRegistry())).toThrow("bound already");
  void h;
});
