// The bag and an open box side by side on a wide window, two columns that scroll apart, with stacks sent across by a
// double-click, a drag, T, or a digit for the hotbar. A narrow window keeps one column and its Contents / My bag toggle.
// The bag alone has the survivor's sheet beside it, and an open tame's sheet takes a middle column where three fit.
import { expect, test } from "bun:test";
import { hotbarCell, hotbarLeft, hotbarTop } from "../../client/core/hud/layout.ts";
import { HudModel } from "../../client/core/hud.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { BOX_HALF, STORED, STORE_KEYS } from "../../client/core/ui/inventory-pages.ts";
import { KEY_INV_HALF, KEY_INV_SLOT, KEY_OPEN_UNSADDLE, type InventoryScreen } from "../../client/core/ui/inventory.ts";
import { TAB_ENGRAMS, type CharacterScreen } from "../../client/core/ui/character.ts";
import { FIGURE_DIAL, FIGURE_KEY } from "../../client/core/ui/figure-box.ts";
import { FIGURE_SURVIVOR, FIGURE_TAME } from "../../client/core/ui/nodes.ts";
import { SHEET_BAG, SHEET_PLUS, SHEET_SLOT } from "../../client/core/ui/stat-sheet.ts";
import { PACK_KEYS, PACK_STORE } from "../../client/core/ui/survivor-pack.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { CMD_DROP, CMD_MOVE, CMD_SPEND, MOVE_AUTO } from "../../shared/net/protocol.ts";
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
    name: "Ada", ownKind: reg.index.get("core:survivor")!, driving: -1, hasVitals: false, carryWeight: [40, 120],
    own: { stamina: 80000, staminaMax: 100 },
    progress: { xp: 0, level: 4, statPoints: 0, spent: [], melee: 1, speed: 1, crafting: 1, engramPoints: 0, engrams: [], jobs: [], version: 0 },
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

test("a wide window puts the bag left of the box, each scrolling apart; a narrow one keeps one column", () => {
  const { ui, session } = opened();
  const f = ui.frame;
  expect([f.panelPage?.id, f.sidePage?.id, f.sidePage?.nonmodal]).toEqual(["bag", "storage", true]);
  const bag = f.find(PACK_KEYS + 7)!, box = f.find(STORE_KEYS + 11)!;
  expect(bag.x + bag.w).toBeLessThan(box.x);
  expect(bag.x >= f.left && box.x + box.w <= f.width - f.right).toBe(true);
  expect(f.find(PACK_STORE)?.text).toBe("Store");
  // Each column keeps its own buttons, and both end above the hotbar.
  expect([f.find(KEY_INV_HALF)?.text, f.find(BOX_HALF)?.text]).toEqual(["Split", "Half stack"]);
  expect(f.panelPage!.foot).toBeGreaterThan(0);
  expect(f.sidePage!.foot).toBe(f.panelPage!.foot!);
  ui.build(4 / 3, new HudModel(), session);
  expect([ui.frame.panelPage?.id, ui.frame.sidePage]).toEqual(["storage", null]);
});

test("I alone on a wide window puts the survivor's sheet beside the bag; a + spends a point, and the last one opens Engrams", () => {
  const { ui, session, sent, own } = opened();
  // As the app does: a key pressed for the player, here the character screen's.
  ui.pressKey = (code) => void ui.key(code, true, false, session);
  const p = session.progress;
  Object.assign(p, { statPoints: 2, version: 1 });
  session.open = null;
  own.set(own.armor, reg.index.get("core:cloth_shirt")!, 1, 0, 50, 0);
  ui.build(16 / 9, new HudModel(), session);
  const f = ui.frame;
  expect([f.panelPage?.id, f.sidePage?.id, f.sidePage?.nonmodal]).toEqual(["bag", "survivor", true]);
  const bag = f.find(PACK_KEYS + 7)!, plus = f.find(SHEET_BAG + SHEET_PLUS)!;
  expect(bag.x + bag.w).toBeLessThan(plus.x);
  expect(f.nodes.slice(0, f.count).map((n) => n.text)).toEqual(expect.arrayContaining(["Ada", "Level 4", "2 points to spend", "Health", "Torpidity"]));
  // The worn shirt's slot takes it off into the bag.
  ui.pointer(0, SHEET_BAG + SHEET_SLOT, 0, 0, 0, session);
  expect(move(sent.at(-1)!.bytes)).toEqual([BAG, own.armor, BAG, MOVE_AUTO, 0, reg.index.get("core:cloth_shirt")!]);
  // Two quick presses spend both points; the second opens Engrams, and the server's answer is not waited for.
  ui.pointer(0, SHEET_BAG + SHEET_PLUS, 0, 0, 0, session);
  ui.build(16 / 9, new HudModel(), session);
  expect([ui.opened("character"), f.nodes.slice(0, f.count).some((n) => n.text === "1 point to spend")]).toEqual([false, true]);
  ui.pointer(0, SHEET_BAG + SHEET_PLUS + 5, 0, 0, 0, session);
  expect(sent.filter((c) => c.op === CMD_SPEND).map((c) => c.bytes[0])).toEqual([0, 5]);
  ui.build(16 / 9, new HudModel(), session);
  expect([ui.opened("character"), ui.screen<CharacterScreen>("character").tab]).toEqual([true, TAB_ENGRAMS]);
  // A narrow window keeps the bag alone; P has the sheet.
  ui.key("KeyI", true, false, session);
  ui.build(4 / 3, new HudModel(), session);
  expect([ui.frame.panelPage?.id, ui.frame.sidePage]).toEqual(["bag", null]);
});

test("where three columns fit, an open tame's sheet stands between the bag and its contents", () => {
  const { ui, session } = opened();
  Object.assign(session, {
    open: { name: "Rexy", inventory: new Inventory(20), kind: reg.index.get("core:raptor")!, takeOnly: false },
    subject: { taming: false, owned: true, level: 12, progress: 0, te: 0.9, torpor: 0, food: 1, id: 5, points: 1, stance: 1, following: false, wandering: false, saddled: false, breeds: false, mating: false, female: false, stage: 3, maturity: 1, mate: 0, wait: 0 },
  });
  ui.build(32 / 9, new HudModel(), session);
  const f = ui.frame;
  expect([f.panelPage?.id, f.midPage?.id, f.sidePage?.id]).toEqual(["bag", "tame-sheet", "tame"]);
  const bag = f.find(PACK_KEYS + 7)!, plus = f.find(SHEET_BAG + SHEET_PLUS)!, box = f.find(STORE_KEYS + 11)!;
  expect(bag.x + bag.w < plus.x && plus.x + plus.w < box.x).toBe(true);
  // Two columns: the sheet heads the tame's; one: it and the bag take turns.
  ui.build(16 / 9, new HudModel(), session);
  expect([f.midPage, f.sidePage?.id, f.find(SHEET_BAG + SHEET_PLUS) !== null]).toEqual([null, "tame", true]);
  ui.build(4 / 3, new HudModel(), session);
  expect([f.panelPage?.id, f.find(SHEET_BAG + SHEET_PLUS) !== null]).toEqual(["tame", true]);
});

test("the survivor beside the bag asks for its figure, and a drag along it or an arrow turns it", () => {
  const { ui, session } = opened();
  session.open = null;
  ui.build(16 / 9, new HudModel(), session);
  const dial = SHEET_BAG + FIGURE_DIAL;
  expect(ui.frame.figure).toMatchObject({ subject: FIGURE_SURVIVOR, key: SHEET_BAG + FIGURE_KEY, dial, turn: 0, still: false });
  expect(ui.frame.find(dial)?.interactive).toBe(true);
  // 90 units along is a quarter turn.
  for (const [kind, x] of [[0, 300], [2, 345], [2, 390], [1, 390]]) ui.pointer(kind!, dial, x!, 200, 0, session);
  ui.build(16 / 9, new HudModel(), session);
  expect(ui.frame.figure!.turn).toBeCloseTo(0.25);
  // The arrows turn it while the pointer rests on it, and not while it rests elsewhere.
  ui.menuFocus = 0;
  ui.key("ArrowRight", true, false, session);
  ui.key("ArrowRight", false, false, session);
  ui.build(16 / 9, new HudModel(), session);
  expect(ui.frame.figure!.turn).toBeCloseTo(0.25);
  ui.menuFocus = dial;
  ui.key("ArrowRight", true, false, session);
  ui.key("ArrowRight", false, false, session);
  ui.build(16 / 9, new HudModel(), session);
  expect(ui.frame.figure!.turn).toBeCloseTo(0.25 + 1 / 24);
});

test("an open tame's figure is its own, three slots tall and facing the viewer; a phone asks for a still", () => {
  const { ui, session } = opened();
  session.open = null;
  ui.build(16 / 9, new HudModel(), session);
  for (const [kind, x] of [[0, 300], [2, 345], [1, 345]]) ui.pointer(kind!, SHEET_BAG + FIGURE_DIAL, x!, 200, 0, session);
  Object.assign(session, {
    open: { name: "Rexy", inventory: new Inventory(20), kind: reg.index.get("core:raptor")!, takeOnly: false },
    subject: { taming: false, owned: true, level: 12, progress: 0, te: 0.9, torpor: 0, food: 1, id: 5, points: 1, stance: 1, following: false, wandering: false, saddled: false, breeds: false, mating: false, female: false, stage: 3, maturity: 1, mate: 0, wait: 0 },
  });
  ui.build(16 / 9, new HudModel(), session);
  const f = ui.frame, saddle = f.find(KEY_OPEN_UNSADDLE)!;
  expect(f.figure).toMatchObject({ subject: FIGURE_TAME, turn: 0, still: false });
  expect(f.figure!.h > 3 * saddle.h && f.figure!.h < 4 * saddle.h).toBe(true);
  ui.inputDevice = 2;
  ui.build(16 / 9, new HudModel(), session);
  expect(ui.frame.figure).toMatchObject({ subject: FIGURE_TAME, still: true });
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

test("ARK's keys beside ours: Shift+T sends half, Ctrl+T one, O drops, Shift and a digit fill that hotbar slot, Ctrl and a digit empty it", () => {
  const { ui, session, sent, own } = opened();
  own.set(own.hotbar + 4, BERRY, 3, 0, 0, 0);
  ui.build(16 / 9, new HudModel(), session);
  ui.pointer(2, bagCard(0), 0, 0, 0, session);
  ui.shift = true;
  ui.key("KeyT", true, false, session);
  ui.key("Digit2", true, false, session);
  ui.shift = false;
  ui.key("ControlLeft", true, false, session);
  ui.key("KeyT", true, false, session);
  expect(ui.key("Digit5", true, false, session)).toBe(true);
  ui.key("ControlLeft", false, false, session);
  expect(sent.map((c) => move(c.bytes))).toEqual([
    [BAG, 0, BOX, MOVE_AUTO, 40, STONE], [BAG, 0, BAG, own.hotbar + 1, 0, STONE], [BAG, 0, BOX, MOVE_AUTO, 1, STONE], [BAG, own.hotbar + 4, BAG, MOVE_AUTO, 0, BERRY],
  ]);
  ui.key("KeyO", true, false, session);
  const r = new BitReader(sent.at(-1)!.bytes);
  expect([sent.at(-1)!.op, r.varint(), r.u16(), r.u16()]).toEqual([CMD_DROP, 0, 0, STONE]);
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
