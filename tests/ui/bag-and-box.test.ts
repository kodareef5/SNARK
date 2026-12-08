// The bag and an open box side by side on a wide window, two columns that scroll apart, with stacks sent across by a
// double-click, a drag, T, or a digit for the hotbar. A narrow window keeps one column and its Contents / My bag toggle.
import { expect, test } from "bun:test";
import { hotbarCell, hotbarLeft, hotbarTop } from "../../client/core/hud/layout.ts";
import { HudModel } from "../../client/core/hud.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { BOX_HALF, STORED, STORE_KEYS } from "../../client/core/ui/inventory-pages.ts";
import { KEY_INV_HALF, KEY_INV_SLOT, type InventoryScreen } from "../../client/core/ui/inventory.ts";
import { PACK_KEYS, PACK_STORE } from "../../client/core/ui/survivor-pack.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { CMD_DROP, CMD_MOVE, MOVE_AUTO } from "../../shared/net/protocol.ts";
import { emptyAirSupport } from "../../shared/sim/air-support.ts";
import { GEAR_SLOTS, HOTBAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const STONE = reg.index.get("core:stone")!, BERRY = reg.index.get("core:berry")!, WOOD = reg.index.get("core:wood")!;

/** A bag with a hotbar and three stacks, a box with two, the menu open on both; moves are recorded, not made. */
function opened() {
  const own = new Inventory(40 + GEAR_SLOTS, 40);
  own.set(0, STONE, 80, 0, 0, 0);
  own.set(1, WOOD, 30, 0, 0, 0);
  own.set(2, BERRY, 9, 0, 0, 5000);
  const box = new Inventory(45);
  box.set(0, WOOD, 12, 0, 0, 0);
  box.set(2, BERRY, 6, 0, 0, 0);
  const sent: { op: number; bytes: Uint8Array }[] = [];
  const session = {
    airSupport: emptyAirSupport(), inventory: own, open: { name: "Storage box", inventory: box, kind: 0, takeOnly: false },
    serverTick: 1000, logVersion: 0, log: [], state: "active", globalChat: true, tamed: [], subject: null,
    tribe: { team: 7, name: "", rank: 0, members: [], invite: "", inviteBy: "", version: 0 },
    chat: () => 0,
    command(op: number, args?: (w: BitWriter) => void): number {
      const w = new BitWriter(32);
      args?.(w);
      sent.push({ op, bytes: w.bytes().slice() });
      return sent.length;
    },
  } as unknown as ClientSession;
  const ui = new Ui();
  ui.registry = reg;
  ui.screen<InventoryScreen>("inventory").show();
  ui.build(16 / 9, new HudModel(), session);
  return { ui, session, sent, own };
}

/** A move's fields: from box, from slot, to box, to slot, count, item. */
const move = (bytes: Uint8Array): number[] => {
  const r = new BitReader(bytes);
  return [r.bits(1), r.varint(), r.bits(1), r.varint(), r.u16(), r.u16()];
};
const BOX = 1, BAG = 0;
const boxCard = (slot: number) => STORED + slot * 4, bagCard = (slot: number) => KEY_INV_SLOT + slot * 3;

test("a wide window puts the box left of the bag, each scrolling apart; a narrow one keeps one column", () => {
  const { ui, session } = opened();
  const f = ui.frame;
  expect([f.panelPage?.id, f.sidePage?.id, f.sidePage?.nonmodal]).toEqual(["bag", "storage", true]);
  const bag = f.find(PACK_KEYS + 7)!, box = f.find(STORE_KEYS + 11)!;
  expect(box.x + box.w).toBeLessThan(bag.x);
  expect(box.x >= f.left && bag.x + bag.w <= f.width - f.right).toBe(true);
  expect(f.find(PACK_STORE)?.text).toBe("Store");
  // Each column keeps its own buttons, and both end above the hotbar.
  expect([f.find(KEY_INV_HALF)?.text, f.find(BOX_HALF)?.text]).toEqual(["Split", "Half stack"]);
  expect(f.panelPage!.foot).toBeGreaterThan(0);
  expect(f.sidePage!.foot).toBe(f.panelPage!.foot!);
  ui.build(4 / 3, new HudModel(), session);
  expect([ui.frame.panelPage?.id, ui.frame.sidePage]).toEqual(["storage", null]);
});

test("a double-click or T sends a stack across; a digit puts it on the hotbar and Q drops it", () => {
  const { ui, session, sent, own } = opened();
  for (const key of [boxCard(2), bagCard(0)]) {
    ui.pointer(0, key, 0, 0, 0, session);
    ui.pointer(1, key, 0, 0, 0, session);
    ui.pointer(0, key, 0, 0, 0, session);
  }
  expect(sent.map((c) => move(c.bytes))).toEqual([[BOX, 2, BAG, MOVE_AUTO, 0, BERRY], [BAG, 0, BOX, MOVE_AUTO, 0, STONE]]);
  ui.build(16 / 9, new HudModel(), session);
  ui.pointer(2, bagCard(1), 0, 0, 0, session);
  expect(ui.key("KeyT", true, false, session)).toBe(true);
  expect(ui.key("Digit3", true, false, session)).toBe(true);
  expect(sent.slice(2).map((c) => move(c.bytes))).toEqual([[BAG, 1, BOX, MOVE_AUTO, 0, WOOD], [BAG, 1, BAG, own.hotbar + 2, 0, WOOD]]);
  ui.key("KeyQ", true, false, session);
  const r = new BitReader(sent.at(-1)!.bytes);
  expect([sent.at(-1)!.op, r.varint(), r.u16(), r.u16()]).toEqual([CMD_DROP, 1, 0, WOOD]);
  expect(own.count[1]).toBe(30); // the mirror waits for the server
});

test("a drag lets a stack go over the other column, onto a card, or onto the hotbar", () => {
  const { ui, session, sent, own } = opened();
  const f = ui.frame, drag = (key: number, x: number, y: number) => {
    const n = f.find(key)!;
    expect(n.grab).toBe(true);
    ui.pointer(0, key, n.x + n.w / 2, n.y + n.h / 2, 0, session);
    ui.pointer(2, key, n.x + n.w / 2 + 12, n.y + n.h / 2, 0, session);
    ui.pointer(2, key, x, y, 0, session);
    ui.pointer(1, key, x, y, 0, session);
    ui.build(16 / 9, new HudModel(), session);
  };
  // The box's stack over the bag's bare ground goes wherever it fits; over a box card, to that slot.
  const bag = f.find(PACK_KEYS + 7)!;
  drag(boxCard(0), bag.x + 8, bag.y + bag.h - 8);
  const boxSlot = f.find(boxCard(2))!;
  drag(bagCard(2), boxSlot.x + 4, boxSlot.y + 4);
  const cell = hotbarCell(f, HOTBAR_SLOTS), hx = hotbarLeft(f, HOTBAR_SLOTS) + 4 * (cell + 3) + cell / 2, hy = hotbarTop(f, HOTBAR_SLOTS) + cell / 2;
  drag(bagCard(0), hx, hy);
  expect(sent.map((c) => c.op)).toEqual([CMD_MOVE, CMD_MOVE, CMD_MOVE]);
  expect(sent.map((c) => move(c.bytes))).toEqual([[BOX, 0, BAG, MOVE_AUTO, 0, WOOD], [BAG, 2, BOX, 2, 0, BERRY], [BAG, 0, BAG, own.hotbar + 4, 0, STONE]]);
  // A press that never moves is a click: it chooses, and sends nothing.
  ui.pointer(0, bagCard(1), 0, 0, 0, session);
  ui.pointer(1, bagCard(1), 0, 0, 0, session);
  expect(sent.length).toBe(3);
});
