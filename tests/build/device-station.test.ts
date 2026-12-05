// A device that is also a station: the fuel clock lights it and puts it out by swapping its kind itself, and the device
// index follows (Devices.rekinded, wired from Stations.onSwap in server/host.ts).

import { expect, test } from "bun:test";
import { TICK_RATE } from "../../shared/coords.ts";
import { CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { STRUCT_LIGHT, STRUCT_PICKUP } from "../../shared/world/upkeep.ts";
import { LAMP_SECONDS, deviceCamp, setDown, type DevicesHeard } from "../fixtures/device-kinds.ts";
import type { Harness } from "../fixtures/net.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { record, restart, send, survivor } from "../kit/kit.ts";

const ITEMS = { "test:piece_lamp": 2 };
const act = (h: Harness, s: ClientSession, ref: number, action: number): number => send(h, s, CMD_STRUCT, (w) => (w.u32(ref), w.u8(action)));
const feed = (h: Harness, ref: number, n: number): void => void h.host.items.mint(h.host.fixtures.ensure(ref), h.reg.index.get("core:element")!, n);

/** The lamp's kind as its device holds it, and the tribe's lamps by each kind. */
function state(h: Harness, heard: DevicesHeard, ref: number, team: number): [string, number, number] {
  const lamps = heard.lamps!;
  return [h.host.devices.at(ref)!.kind, lamps.count(team, "test:lamp"), lamps.count(team, "test:lamp_lit")];
}

test("a lit station device is swapped, and indexed by its kind, on light, put out and fuel out", () => {
  const { h, ada, me, heard } = deviceCamp({ items: ITEMS });
  const ref = setDown(h, ada, "test:piece_lamp", 0, 3);
  expect(state(h, heard, ref, me.team)).toEqual(["test:lamp", 1, 0]);
  feed(h, ref, 1);
  heard.lines.length = 0;
  expect(act(h, ada, ref, STRUCT_LIGHT)).toBe(RESULT_OK);
  expect(state(h, heard, ref, me.team)).toEqual(["test:lamp_lit", 0, 1]);
  h.run(100);
  expect(heard.lines).toEqual(["swapped test:lamp to test:lamp_lit"]);
  expect(act(h, ada, ref, STRUCT_LIGHT)).toBe(RESULT_OK);
  expect(state(h, heard, ref, me.team)).toEqual(["test:lamp", 1, 0]);
  h.run(100);
  expect(heard.lines).toEqual(["swapped test:lamp to test:lamp_lit", "swapped test:lamp_lit to test:lamp"]);
  // Lit again, the element burns out and the clock puts it out.
  feed(h, ref, 1);
  expect(act(h, ada, ref, STRUCT_LIGHT)).toBe(RESULT_OK);
  heard.lines.length = 0;
  for (let i = 0; i < (LAMP_SECONDS + 2) * TICK_RATE; i++) h.server.tick();
  expect(state(h, heard, ref, me.team)).toEqual(["test:lamp", 1, 0]);
  h.run(100);
  expect(heard.lines).toEqual(["swapped test:lamp_lit to test:lamp"]);
  expect(h.host.devices.threw).toBe(0);
});

test("a lit station device picked up leaves the index and gives its piece back", () => {
  const { h, ada, me, heard } = deviceCamp({ items: ITEMS, rules: { AlwaysAllowStructurePickup: true } });
  const ref = setDown(h, ada, "test:piece_lamp", 0, 3);
  // The one piece burns, so its slots are empty and it may be picked up lit.
  feed(h, ref, 1);
  expect(act(h, ada, ref, STRUCT_LIGHT)).toBe(RESULT_OK);
  h.run(100);
  const lamps = heard.lamps!;
  expect(lamps.count(me.team, "test:lamp_lit")).toBe(1);
  heard.lines.length = 0;
  expect(act(h, ada, ref, STRUCT_PICKUP)).toBe(RESULT_OK);
  h.run(100);
  expect(heard.lines).toEqual(["removed test:lamp_lit picked"]);
  expect([lamps.count(me.team), h.host.devices.byId.size, record(h, ada).inv!.total(h.reg.index.get("test:piece_lamp")!)]).toEqual([0, 0, 2]);
  // Its fire's deadline comes due on nothing.
  for (let i = 0; i < 4 * TICK_RATE * 60; i++) h.server.tick();
  expect(h.host.devices.threw).toBe(0);
});

test("a station device keeps its kind and index through a restart, lit and unlit", () => {
  const { h, ada, me, heard } = deviceCamp({ save: true, items: ITEMS });
  const lit = setDown(h, ada, "test:piece_lamp", 0, 3);
  const dark = setDown(h, ada, "test:piece_lamp", 3, 0);
  feed(h, lit, 2);
  expect(act(h, ada, lit, STRUCT_LIGHT)).toBe(RESULT_OK);
  h.run(100);
  heard.lines.length = 0;
  const next = restart(h);
  survivor(next, "ada");
  next.run(100);
  expect(state(next, heard, lit, me.team)).toEqual(["test:lamp_lit", 1, 1]);
  expect(state(next, heard, dark, me.team)[0]).toBe("test:lamp");
  // The lit one still burns, and goes out on the clock after the restart.
  for (let i = 0; i < (2 * LAMP_SECONDS + 2) * TICK_RATE; i++) next.server.tick();
  expect(state(next, heard, lit, me.team)).toEqual(["test:lamp", 2, 0]);
  next.host.shutdown();
});
