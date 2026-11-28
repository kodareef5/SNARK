// Nothing is made or lost across a teleport: a survivor who logs out, dies or travels by bed at the tick of the move, and
// one with a box open as she goes. Every count is taken before and after.

import { expect, test } from "bun:test";
import { takeTeleports } from "../../client/core/teleport/told.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { BOX_OPEN, BOX_SELF, CMD_MOVE, CMD_STRUCT, RESULT_OK } from "../../shared/net/protocol.ts";
import { TP_BEGIN } from "../../shared/net/teleport.ts";
import { NO_PIN, STRUCT_TRAVEL, STRUCT_USE } from "../../shared/world/upkeep.ts";
import { setDown } from "../fixtures/device-kinds.ts";
import type { Harness } from "../fixtures/net.ts";
import { goTo, pad, padCamp, stand } from "../fixtures/teleport.ts";
import { count, id, pos, put, record, send, survivor, until } from "../kit/kit.ts";

/** Every stone the server holds, in any inventory: carried, boxed, bagged or in a corpse. */
function stones(h: Harness): number {
  let n = 0;
  for (const rec of h.host.records.byPid.values()) if (rec.inv) n += rec.inv.total(id("stone"));
  return n;
}

/** Two pads 60 m apart, ada on the first with 50 stone, a trip begun; the tick of its move. */
function begun(o: Parameters<typeof padCamp>[0] = {}) {
  const c = padCamp({ ...o, items: { stone: 50, ...o.items } });
  const { h, ada, at } = c;
  const a = pad(h, ada, at);
  const b = pad(h, ada, { x: at.x + 60, z: at.z });
  return { ...c, a, b, go: (s: ClientSession, dx = 0, dz = 0): number => {
    stand(h, s, a, dx, dz);
    takeTeleports(s);
    expect(goTo(h, s, a)).toBe(RESULT_OK);
    return takeTeleports(s).find((m) => m.op === TP_BEGIN)!.at;
  } };
}

const before = (h: Harness, tick: number): boolean => until(h, () => h.world.tick >= tick - 1, 10);

test("logging out at the move: her body goes or stays whole, and she comes back with all of it", () => {
  const { h, ada, at, go } = begun({ save: true });
  const was = stones(h);
  const at0 = go(ada);
  expect(before(h, at0)).toBe(true);
  ada.close();
  h.run(5000);
  expect([stones(h), h.host.items.audit()]).toEqual([was, []]);
  const back = survivor(h, "ada");
  expect(count(h, back, "stone")).toBe(50);
  expect(pos(h, back).x).toBeGreaterThan(at.x + 50);
  expect([...h.host.records.byPid.values()].filter((r) => r.name === "ada").length).toBe(1);
});

test("dying at the move: nobody goes, and what she carried lies once where she fell", () => {
  const { h, ada, at, go } = begun();
  const was = stones(h);
  const at0 = go(ada);
  expect(before(h, at0)).toBe(true);
  h.say(ada, "suicide");
  h.run(5000);
  expect(h.host.teleports.moved).toBe(0);
  expect([stones(h), h.host.items.audit()]).toEqual([was, []]);
  const lying = [...h.host.records.byPid.values()].filter((r) => r.inv && r.inv.total(id("stone")) > 0 && r.name !== "ada");
  expect(lying.length).toBe(1);
  expect(Math.abs(lying[0]!.x - at.x)).toBeLessThan(12);
});

test("travelling by bed at the move: nobody goes, and her things lie once at the bed", () => {
  const { h, ada, at, go } = begun({ items: { piece_foundation_wood: 2, piece_bed: 2 } });
  // Home's bed is just past the pad's rim; the outpost's 80 m off.
  put(h, ada, { x: at.x, z: at.z - 18.2 });
  const floor = setDown(h, ada, "core:piece_foundation_wood", 0, 3);
  const home = setDown(h, ada, "core:piece_bed", 0, 3, floor);
  put(h, ada, { x: at.x - 80, z: at.z - 18.2 });
  setDown(h, ada, "core:piece_bed", 0, 3, setDown(h, ada, "core:piece_foundation_wood", 0, 3));
  const was = stones(h);
  const at0 = go(ada, 0, -11.5);
  expect(before(h, at0)).toBe(true);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(home), w.u8(STRUCT_TRAVEL)))).toBe(RESULT_OK);
  h.run(5000);
  expect(h.host.teleports.moved).toBe(0);
  expect([stones(h), h.host.items.audit(), record(h, ada).dead]).toEqual([was, [], true]);
});

test("a box open as she goes is shut by the move, and nothing is made by it", () => {
  const { h, ada, at, go } = begun({ items: { piece_storage_box: 1 } });
  put(h, ada, { x: at.x, z: at.z - 17 });
  const box = setDown(h, ada, "core:piece_storage_box", 0, 2.5);
  const was = stones(h);
  const at0 = go(ada, 0, -11);
  expect(send(h, ada, CMD_STRUCT, (w) => (w.u32(box), w.u8(STRUCT_USE), w.u16(NO_PIN)))).toBe(RESULT_OK);
  h.run(200);
  expect(h.client(ada)!.open).not.toBe(0);
  const inv = ada.inventory!;
  const from = inv.item.indexOf(id("stone"));
  // Moves into the box as the move comes: some before it, some after.
  let sent = 0;
  while (h.world.tick < at0 + 10) {
    ada.command(CMD_MOVE, (w) => (w.bits(BOX_SELF, 1), w.varint(from), w.bits(BOX_OPEN, 1), w.varint(0), w.u16(1), w.u16(id("stone"))));
    sent++;
    h.run(1000 / 30);
  }
  h.run(1000);
  expect(sent).toBeGreaterThan(5);
  expect(pos(h, ada).x).toBeGreaterThan(at.x + 50);
  expect(h.client(ada)!.open).toBe(0);
  expect([stones(h), h.host.items.audit()]).toEqual([was, []]);
});
