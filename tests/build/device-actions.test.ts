// STRUCT_DEVICE: judged for reach, sight, a module's veto, the lock and PIN, and the action and text it names, before its
// def hears it.
import { expect, test } from "bun:test";
import { listener } from "../fixtures/module.ts";
import { CMD_STRUCT, RESULT_DENIED, RESULT_FAR, RESULT_INVALID, RESULT_LOCKED, RESULT_NOT_YOURS, RESULT_OK, RESULT_PIN } from "../../shared/net/protocol.ts";
import { STRUCT_LOCK, STRUCT_NAME, STRUCT_PIN, STRUCT_UNLOCK, STRUCT_USE } from "../../shared/world/upkeep.ts";
import type { BitWriter } from "../../shared/net/codec.ts";
import { deviceCamp, deviceModule, deviceRegistry, setDown, useDevice } from "../fixtures/device-kinds.ts";
import { camp, put, send, survivor } from "../kit/kit.ts";

const struct = (ref: number, action: number, more?: (w: BitWriter) => void) => (w: BitWriter) => {
  w.u32(ref);
  w.u8(action);
  more?.(w);
};
const pin = (code: number) => (w: BitWriter) => w.u16(code);

test("a device is used only within reach and in sight", () => {
  const { h, ada, heard, at } = deviceCamp();
  const near = setDown(h, ada, "test:piece_beacon", 0, 2);
  const behind = setDown(h, ada, "test:piece_switch_box", 0, 3.2);
  h.run(100);
  // The beacon stands between her eye and the box's middle.
  expect(useDevice(h, ada, behind, 1)).toBe(RESULT_FAR);
  expect(useDevice(h, ada, near, 0)).toBe(RESULT_OK);
  put(h, ada, { x: at.x + 12, z: at.z });
  expect(useDevice(h, ada, near, 0)).toBe(RESULT_FAR);
  h.run(100);
  expect(heard.lines.filter((l) => l.startsWith("swapped"))).toEqual(["swapped test:beacon to test:beacon_on"]);
});

test("a bad action, text over 72 bytes or a kind that is no device is refused", () => {
  const { h, ada, heard } = deviceCamp({ items: { "test:piece_switch_box": 1, "test:piece_beacon": 1, piece_storage_box: 1 } });
  const box = setDown(h, ada, "test:piece_switch_box", 0, 2);
  const beacon = setDown(h, ada, "test:piece_beacon", 2, 0);
  const store = setDown(h, ada, "core:piece_storage_box", -2, 0);
  h.run(100);
  expect([useDevice(h, ada, box, 3), useDevice(h, ada, beacon, 1), useDevice(h, ada, store, 0)]).toEqual([RESULT_INVALID, RESULT_INVALID, RESULT_INVALID]);
  expect(useDevice(h, ada, box, 2, 0, "x".repeat(73))).toBe(RESULT_INVALID);
  expect(useDevice(h, ada, box, 2, 0, "é".repeat(36))).toBe(RESULT_OK);
  h.run(100);
  expect(heard.boxes!.get(h.host.fixtures.find(box)!.pid)!.bag.label).toBe("é".repeat(36));
});

test("a module may refuse a device's use as it does any act on a piece", () => {
  const mod = deviceModule();
  const guard = listener("guard", [], (m) => m.on("structure.act", (e) => void (e.data.action === "device" && e.refuse("Not now."))));
  const { h, ada } = camp({ registry: deviceRegistry(), host: { modules: [mod.def, guard.def] }, items: { "test:piece_beacon": 1 } });
  const beacon = setDown(h, ada, "test:piece_beacon", 0, 2);
  expect(useDevice(h, ada, beacon, 0)).toBe(RESULT_DENIED);
  h.run(100);
  expect(mod.heard.lines.some((l) => l.startsWith("swapped"))).toBe(false);
});

test("a locked device turns strangers away; its PIN lets a guest in until it changes", () => {
  const { h, ada, heard, at } = deviceCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 1.5, z: at.z }, tribe: "Blues" });
  const box = setDown(h, ada, "test:piece_switch_box", 0, 2.5);
  h.run(100);
  const id = h.host.fixtures.find(box)!.pid;
  // Open, anyone may use it; locked, only its tribe.
  expect(useDevice(h, bob, box, 1)).toBe(RESULT_OK);
  expect([send(h, bob, CMD_STRUCT, struct(box, STRUCT_LOCK)), send(h, ada, CMD_STRUCT, struct(box, STRUCT_LOCK))]).toEqual([RESULT_NOT_YOURS, RESULT_OK]);
  expect(heard.boxes!.get(id)!.lock).toBe("tribe");
  expect([useDevice(h, bob, box, 1), useDevice(h, ada, box, 1)]).toEqual([RESULT_LOCKED, RESULT_OK]);
  // With a PIN, a guest is asked for it, refused a wrong one, and let in by the right one, which runs the first action.
  expect(send(h, ada, CMD_STRUCT, struct(box, STRUCT_PIN, pin(1234)))).toBe(RESULT_OK);
  expect(heard.boxes!.get(id)!.lock).toBe("pin");
  expect(useDevice(h, bob, box, 1)).toBe(RESULT_PIN);
  expect(send(h, bob, CMD_STRUCT, struct(box, STRUCT_USE, pin(1111)))).toBe(RESULT_DENIED);
  expect(send(h, bob, CMD_STRUCT, struct(box, STRUCT_USE, pin(1234)))).toBe(RESULT_OK);
  h.run(100);
  expect(h.host.devices.openFor(h.client(bob)!.pid)).toBe(id);
  expect(useDevice(h, bob, box, 1)).toBe(RESULT_OK);
  // A new PIN shuts him out again, and his panel with it.
  expect(send(h, ada, CMD_STRUCT, struct(box, STRUCT_PIN, pin(4321)))).toBe(RESULT_OK);
  h.run(100);
  expect([useDevice(h, bob, box, 1), h.host.devices.openFor(h.client(bob)!.pid)]).toEqual([RESULT_PIN, 0]);
  // Unlocked, the PIN is not asked for.
  expect(send(h, ada, CMD_STRUCT, struct(box, STRUCT_UNLOCK))).toBe(RESULT_OK);
  expect(useDevice(h, bob, box, 1)).toBe(RESULT_OK);
  h.run(100);
  expect(heard.boxes!.get(id)!.bag.presses).toBe(4);
});

test("only its tribe names a device", () => {
  const { h, ada, heard, at } = deviceCamp({ tribe: "Reds" });
  const bob = survivor(h, "bob", { at: { x: at.x + 1.5, z: at.z }, tribe: "Blues" });
  const box = setDown(h, ada, "test:piece_switch_box", 0, 2.5);
  const name = (s: string) => (w: BitWriter) => w.string(s);
  expect(send(h, bob, CMD_STRUCT, struct(box, STRUCT_NAME, name("Mine now")))).toBe(RESULT_NOT_YOURS);
  expect(send(h, ada, CMD_STRUCT, struct(box, STRUCT_NAME, name("  Front gate  ")))).toBe(RESULT_OK);
  expect(heard.boxes!.get(h.host.fixtures.find(box)!.pid)!.name).toBe("Front gate");
});
