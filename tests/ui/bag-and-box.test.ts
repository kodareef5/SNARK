// The bag and an open box side by side on a wide window, two columns that scroll apart, with stacks sent across by a
// double-click, a drag, T, or a digit for the hotbar. A narrow window keeps one column and its Contents / My bag toggle.
// The bag alone has the survivor's sheet beside it, and an open tame's sheet takes a middle column where three fit.
import { expect, test } from "bun:test";
import { hotbarCell, hotbarLeft, hotbarTop } from "../../client/core/hud/layout.ts";
import { STRUCT_DEVICE, STRUCT_LIGHT, STRUCT_PULL_AMMO, STRUCT_SPLIT_AMMO } from "../../shared/world/upkeep.ts";
import { HudModel } from "../../client/core/hud.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { BOX_ALL, BOX_NEXT, BOX_HALF, BOX_SEARCH, BOX_SORT, GEAR, STORED, STORE_BAR, STORE_KEYS } from "../../client/core/ui/inventory-pages.ts";
import { KEY_INV_ACTION, KEY_INV_HALF, KEY_INV_SLOT, KEY_INV_USE, KEY_OPEN_UNSADDLE, type InventoryScreen } from "../../client/core/ui/inventory.ts";
import { TAB_ENGRAMS, type CharacterScreen } from "../../client/core/ui/character.ts";
import { FIGURE_DIAL, FIGURE_KEY } from "../../client/core/ui/figure-box.ts";
import { FIGURE_SURVIVOR, FIGURE_TAME } from "../../client/core/ui/nodes.ts";
import { SHEET_BAG, SHEET_PLUS, SHEET_SLOT, armorText, statText } from "../../client/core/ui/stat-sheet.ts";
import { PACK_BAR, PACK_GEAR, PACK_KEYS, PACK_SEARCH, PACK_SORT, PACK_STORE, PACK_STORE_ALL } from "../../client/core/ui/survivor-pack.ts";
import { S_FOOD, S_HEALTH, S_OXYGEN } from "../../client/core/ui/style.ts";
import { Ui } from "../../client/core/ui/ui.ts";
import { BitReader, BitWriter } from "../../shared/net/codec.ts";
import { SESSION_ALIVE, CMD_CLOSE, CMD_DROP, CMD_MOVE, CMD_STRUCT, CMD_ORDER, CMD_SADDLE, CMD_SPEND, CMD_USE, MOVE_AUTO, RESULT_NOT_YOURS, RESULT_OK, ORDER_UNSADDLE } from "../../shared/net/protocol.ts";
import { emptyAirSupport } from "../../shared/sim/air-support.ts";
import { FLAG_BLUEPRINT, GEAR_SLOTS, HOTBAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { barebackRegistry } from "../fixtures/bareback.ts";
import { rangeGuide } from "../../client/core/range-guide.ts";
import { flatWorld, coreRegistry } from "../fixtures/world.ts";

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
    serverTick: 1000, tickClock: 1000, logVersion: 0, log: [], state: "active", globalChat: true, tamed: [], subject: null,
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

function tekBox(name: string) {
  const bag = opened();
  const { ui, session, own } = bag;
  const kind = reg.index.get("core:" + name)!;
  const element = reg.index.get("core:element")!;
  const slots = new Inventory(reg.structSlots[kind]!);
  session.open = { name: "Main deck", inventory: slots, kind, takeOnly: false };
  own.set(3, element, 1, 0, 0, 0, FLAG_BLUEPRINT);
  own.set(4, reg.index.get("core:element_shard")!, 20, 0, 0, 0);
  const build = (aspect = 16 / 9) => {
    ui.build(aspect, new HudModel(), session);
    return ui.frame;
  };
  const button = (text: string) => ui.frame.nodes.slice(0, ui.frame.count).find(n => n.text === text);
  const click = (text: string) => ui.pointer(0, button(text)!.key, 0, 0, 0, session);
  return { ...bag, build, button, click, kind, slots, element };
}

test("showing a generator range on touch spends no fuel and sends no command", () => {
  const { ui, session, sent, kind, build, button, click } = tekBox("tek_generator");
  ui.inputDevice = 2;
  const world = flatWorld();
  const ref = world.structs.add(kind, 40, 1, 40, 0, session.tribe.team, reg.maxHp[kind]!);
  Object.assign(session, { world, registry: reg, sessionState: SESSION_ALIVE, generatorRange: 75 });
  Object.assign(session.own, { x: 40, y: 0, z: 41 });
  session.station = { kind, ref, out: 0, jobs: [], lanes: [] };
  build(390 / 844);
  click("Show range · 75 m horizontal");
  expect(rangeGuide(session)?.radius).toBe(75);
  build(390 / 844);
  click("Hide range · 75 m horizontal");
  expect(rangeGuide(session)).toBeUndefined();
  world.structs.chunks[ref >>> 16]!.owner[ref & 65535] = session.tribe.team + 1;
  build(390 / 844);
  expect(button("Show range · 75 m horizontal")).toBeUndefined();
  expect(sent).toHaveLength(0);
});

test("a generator opens beside the bag and takes one real Element before starting", () => {
  const { ui, session, sent, own, kind, element, slots, build, button, click } = tekBox("tek_generator");
  session.station = { kind, ref: 23, out: 0, jobs: [], lanes: [] };
  const f = build();
  expect([f.panelPage?.id, f.sidePage?.id]).toEqual(["bag", "station-inventory"]);
  expect(button("Crafting")).toBeUndefined();
  expect(button("Load 1 Element")!.interactive).toBe(false);
  expect(button("Turn on")!.interactive).toBe(false);
  own.set(5, element, 8, 0, 0, 0);
  slots.set(0, element, 1, 0, 0, 0, FLAG_BLUEPRINT);
  build();
  expect(button("Turn on")!.interactive).toBe(false);
  expect(button("Load 1 Element")!.interactive).toBe(true);
  click("Load 1 Element");
  expect(sent[0]!.op).toBe(CMD_MOVE);
  expect(move(sent[0]!.bytes)).toEqual([BAG, 5, BOX, MOVE_AUTO, 1, element]);
  expect(button("Turn on")!.interactive).toBe(false);
  slots.set(1, element, 1, 0, 0, 0);
  build();
  expect(button("Turn on")!.interactive).toBe(true);
  click("Turn on");
  click("Turn on");
  expect(sent).toHaveLength(2);
  ui.screen<InventoryScreen>("inventory").answer(2, RESULT_OK, session.serverTick);
  expect(sent[1]!.op).toBe(CMD_STRUCT);
  const r = new BitReader(sent[1]!.bytes);
  expect([r.u32(), r.u8()]).toEqual([23, STRUCT_LIGHT]);
  session.station.kind = reg.index.get("core:tek_generator_lit")!;
  session.station.out = session.serverTick + 900;
  slots.remove(1, 1);
  build(4 / 3);
  expect(button("My bag")!.interactive).toBe(true);
  expect(button("Turn off")!.interactive).toBe(true);
  expect(button("On · 30 s left")).toBeDefined();
  expect(button("Crafting")).toBeUndefined();
});

test("shield storage opens controls for its own piece even at reference zero", () => {
  const { ui, session, sent, build, button, click } = tekBox("tek_shield_on");
  ui.inputDevice = 2;
  session.open!.deviceRef = 0;
  build(390 / 844);
  const controls = button("Shield controls")!;
  expect(controls.interactive).toBe(true);
  expect(controls.h * ui.frame.unit).toBeGreaterThanOrEqual(44);
  expect(controls.x + controls.w).toBeLessThanOrEqual(ui.frame.width - ui.frame.right);
  expect(button("My bag")!.interactive).toBe(true);
  click("Shield controls");
  expect(sent.map(s => s.op)).toEqual([CMD_STRUCT]);
  const r = new BitReader(sent[0]!.bytes);
  expect([r.u32(), r.u8(), r.u8(), r.svarint(), r.string(32)]).toEqual([0, STRUCT_DEVICE, 0, 0, ""]);
  expect(r.overflow).toBe(false);
  ui.screen<InventoryScreen>("inventory").answer(1, RESULT_NOT_YOURS, session.serverTick);
  build(390 / 844);
  expect(button("That is not your tribe's")).toBeDefined();
  session.open = { name: "Tek shield", kind: 0, inventory: new Inventory(4), takeOnly: false };
  build();
  expect(button("Shield controls")).toBeUndefined();
  expect(button("Load 1 Element")).toBeUndefined();
});

test("turret inventory offers pull and split only for a turret we can manage", () => {
  const { ui, session, sent, build, button, click } = tekBox("turret_auto");
  build();
  expect(button("Pull all nearby")).toBeUndefined();
  session.open!.turretRef = 0;
  ui.inputDevice = 2;
  build(390 / 844);
  const pull = button("Pull all nearby")!, split = button("Split evenly")!;
  expect(pull.h * ui.frame.unit).toBeGreaterThanOrEqual(44);
  expect(split.x + split.w).toBeLessThanOrEqual(ui.frame.width - ui.frame.right);
  expect(button("Shield controls")).toBeUndefined();
  click("Pull all nearby");
  click("Split evenly");
  expect(sent.map(m => m.op)).toEqual([CMD_STRUCT]);
  ui.screen<InventoryScreen>("inventory").answer(1, RESULT_OK, session.serverTick);
  build();
  click("Split evenly");
  expect(sent.map(m => {
    const r = new BitReader(m.bytes);
    return [m.op, r.u32(), r.u8()];
  })).toEqual([[CMD_STRUCT, 0, STRUCT_PULL_AMMO], [CMD_STRUCT, 0, STRUCT_SPLIT_AMMO]]);
});

test("the first close leaves a generator without visiting the crafting page", () => {
  const { ui, session, kind, sent, build } = tekBox("tek_generator");
  session.station = { kind, ref: 12, out: 0, jobs: [], lanes: [] };
  build();
  ui.key("Escape", true, false, session);
  expect(sent.map(s => s.op)).toEqual([CMD_CLOSE]);
  expect(ui.screen<InventoryScreen>("inventory").isOpen()).toBe(false);
});

test("stat rows round large values and keep tenths for smaller ones", () => {
  const row = { stat: 0, now: 1240.45, max: 10000.5, split: "", plus: false, gain: "" };
  expect(statText(row)).toBe("1,240.5 / 10,001");
  expect(statText({ ...row, now: 1.125, max: -1 })).toBe("112.5%");
  expect([armorText(9999.99), armorText(10000), armorText(NaN)]).toEqual(["10,000.0", "10,000", "0.0"]);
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
  // The worn shirt's slot, clicked, takes it off into the bag.
  ui.pointer(0, SHEET_BAG + SHEET_SLOT, 0, 0, 0, session);
  ui.pointer(1, SHEET_BAG + SHEET_SLOT, 0, 0, 0, session);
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

test("an open tame's figure is its own, six slots tall and facing the viewer; a phone asks for a still", () => {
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
  expect(f.figure!.h > 6 * saddle.h && f.figure!.h < 7 * saddle.h).toBe(true);
  ui.inputDevice = 2;
  ui.build(16 / 9, new HudModel(), session);
  expect(ui.frame.figure).toMatchObject({ subject: FIGURE_TAME, still: true });
});

test("a species no saddle is made for has no saddle slot, and its figure has the room", () => {
  const { ui, session } = opened();
  // The stand-in Raptor is ridden bare and no saddle fits it; the Trike there still takes one (tests/fixtures/bareback.ts).
  ui.registry = barebackRegistry();
  const f = ui.frame;
  const sheetOf = (kind: string) => {
    Object.assign(session, {
      open: { name: "Rexy", inventory: new Inventory(20), kind: reg.index.get(kind)!, takeOnly: false },
      subject: { taming: false, owned: true, level: 12, progress: 0, te: 0.9, torpor: 0, food: 1, id: 5, points: 1, stance: 1, following: false, wandering: false, saddled: false, breeds: false, mating: false, female: false, stage: 3, maturity: 1, mate: 0, wait: 0 },
    });
    ui.build(16 / 9, new HudModel(), session);
    const slot = f.find(KEY_OPEN_UNSADDLE), box = f.find(f.figure!.dial)!, words = f.nodes.slice(0, f.count).map((n) => n.text);
    return { slot: slot && { x: slot.x, w: slot.w }, x: box.x, right: box.x + box.w, h: box.h, saddle: words.includes("Saddle"), plus: f.find(SHEET_BAG + SHEET_PLUS) !== null };
  };
  const trike = sheetOf("core:trike"), raptor = sheetOf("core:raptor");
  expect([trike.slot !== null, trike.saddle, trike.slot!.x < trike.x]).toEqual([true, true, true]);
  expect([raptor.slot, raptor.saddle, raptor.plus]).toEqual([null, false, true]);
  // The figure starts where the slot stood, ends where it did, and is as tall.
  expect([raptor.x, raptor.right, raptor.h]).toEqual([trike.slot!.x, trike.right, trike.h]);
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
  // The box's stack over the bag's bare ground, here above its cards, goes wherever it fits; over a box card, to that slot.
  const bag = f.find(PACK_KEYS + 7)!;
  drag(boxCard(0), bag.x + 8, bag.y + 8);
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

const SHIRT = reg.index.get("core:cloth_shirt")!, HIDE_SHIRT = reg.index.get("core:hide_shirt")!, PANTS = reg.index.get("core:cloth_pants")!, SADDLE = reg.index.get("core:saddle_raptor")!;

/** Presses the node `key`, moves it a little and lets it go at (x, y), then builds again at `aspect`. */
function dragTo(ui: Ui, session: ClientSession, key: number, x: number, y: number, aspect = 16 / 9): void {
  const n = ui.frame.find(key)!;
  expect(n.grab).toBe(true);
  ui.pointer(0, key, n.x + n.w / 2, n.y + n.h / 2, 0, session);
  ui.pointer(2, key, n.x + n.w / 2 + 12, n.y + n.h / 2, 0, session);
  ui.pointer(2, key, x, y, 0, session);
  ui.pointer(1, key, x, y, 0, session);
  ui.build(aspect, new HudModel(), session);
}
const middle = (ui: Ui, key: number): [number, number] => {
  const n = ui.frame.find(key)!;
  return [n.x + n.w / 2, n.y + n.h / 2];
};

test("gear goes on by double-click, E or a drag, and comes off by a click or a drag", () => {
  const { ui, session, sent, own } = opened();
  session.open = null;
  own.set(3, PANTS, 1, 0, 25, 0);
  own.set(4, HIDE_SHIRT, 1, 0, 45, 0);
  own.set(own.armor + 1, SHIRT, 1, 2, 25, 0);
  ui.build(16 / 9, new HudModel(), session);
  const f = ui.frame;
  // The worn shirt's slot is tinted for its quality and reads its armour, and the sheet adds it up.
  expect(f.find(SHEET_BAG + SHEET_SLOT + 1)!.panelClass).toContain("quality-2");
  expect(f.nodes.slice(0, f.count).map((n) => n.text)).toEqual(expect.arrayContaining(["Armour", "14.5"]));
  // A double-click on the pants puts them on; so does E over them. Their drag onto the Legs slot moves them there.
  for (const kind of [0, 1, 0]) ui.pointer(kind, bagCard(3), 0, 0, 0, session);
  ui.pointer(2, bagCard(3), 0, 0, 0, session);
  ui.key("KeyE", true, false, session);
  const used = sent.map((c) => { const r = new BitReader(c.bytes); return [c.op, r.varint(), r.u16()]; });
  expect(used).toEqual([[CMD_USE, 3, PANTS], [CMD_USE, 3, PANTS]]);
  dragTo(ui, session, bagCard(3), ...middle(ui, SHEET_BAG + SHEET_SLOT + 3));
  expect(move(sent.at(-1)!.bytes)).toEqual([BAG, 3, BAG, own.armor + 3, 0, PANTS]);
  // The shirt dragged off over the bag's ground comes off into it; over a shirt in the bag, it changes places with it;
  // over the wood, which no Torso slot takes, nothing happens.
  const bag = f.find(PACK_KEYS + 7)!;
  dragTo(ui, session, SHEET_BAG + SHEET_SLOT + 1, bag.x + 8, bag.y + 8);
  expect(move(sent.at(-1)!.bytes)).toEqual([BAG, own.armor + 1, BAG, MOVE_AUTO, 0, SHIRT]);
  dragTo(ui, session, SHEET_BAG + SHEET_SLOT + 1, ...middle(ui, bagCard(4)));
  expect(move(sent.at(-1)!.bytes)).toEqual([BAG, own.armor + 1, BAG, 4, 0, SHIRT]);
  dragTo(ui, session, SHEET_BAG + SHEET_SLOT + 1, ...middle(ui, bagCard(1)));
  expect(sent.length).toBe(5);
});

test("with a box open, gear sits in the middle sheet or the pack's Gear tab", () => {
  const { ui, session, sent, own } = opened();
  own.set(3, PANTS, 1, 0, 25, 0);
  own.set(own.armor + 1, SHIRT, 1, 0, 25, 0);
  session.open!.inventory.set(4, SHIRT, 1, 3, 25, 0);
  ui.build(32 / 9, new HudModel(), session);
  const f = ui.frame;
  expect([f.panelPage?.id, f.midPage?.id, f.sidePage?.id]).toEqual(["bag", "survivor", "storage"]);
  expect(f.find(PACK_GEAR)).toBeNull();
  // The box's shirt dragged onto the Torso slot is put on from the box, and E over the bag's pants puts them on.
  dragTo(ui, session, boxCard(4), ...middle(ui, SHEET_BAG + SHEET_SLOT + 1), 32 / 9);
  expect(move(sent.at(-1)!.bytes)).toEqual([BOX, 4, BAG, own.armor + 1, 0, SHIRT]);
  ui.pointer(2, bagCard(3), 0, 0, 0, session);
  ui.key("KeyE", true, false, session);
  expect(sent.at(-1)!.op).toBe(CMD_USE);
  // Two columns: the pack's Gear tab shows the worn slots, and the shirt dragged over the box goes into it.
  ui.build(16 / 9, new HudModel(), session);
  expect(f.midPage).toBeNull();
  ui.pointer(0, PACK_GEAR, 0, 0, 0, session);
  ui.build(16 / 9, new HudModel(), session);
  const gear = SHEET_BAG + 2000 + SHEET_SLOT + 1, box = f.find(STORE_KEYS + 11)!;
  expect(f.find(gear)?.label).toBe("Torso: take off");
  dragTo(ui, session, gear, box.x + 8, box.y + box.h - 8);
  expect(move(sent.at(-1)!.bytes)).toEqual([BAG, own.armor + 1, BOX, MOVE_AUTO, 0, SHIRT]);
  // With the box shut the tab goes, and the sheet stands beside the bag again.
  session.open = null;
  ui.build(16 / 9, new HudModel(), session);
  expect([f.find(PACK_GEAR), f.sidePage?.id]).toEqual([null, "survivor"]);
});

test("a saddle fits by a drag from either box or by E, and drags off into either", () => {
  const { ui, session, sent, own } = opened();
  const subject = { taming: false, owned: true, level: 12, progress: 0, te: 0.9, torpor: 0, food: 1, id: 5, points: 0, stance: 1, following: false, wandering: false, saddled: false, saddle: 0, saddleQuality: 0, breeds: false, mating: false, female: false, stage: 3, maturity: 1, mate: 0, wait: 0 };
  const tameBag = new Inventory(20);
  tameBag.set(0, SADDLE, 1, 0, 0, 0);
  Object.assign(session, { open: { name: "Rexy", inventory: tameBag, kind: reg.index.get("core:raptor")!, takeOnly: false }, subject });
  own.set(3, SADDLE, 1, 4, 0, 0);
  ui.build(16 / 9, new HudModel(), session);
  const saddled = (): number[][] => sent.filter((c) => c.op === CMD_SADDLE).map((c) => { const r = new BitReader(c.bytes); return [r.bits(1), r.varint(), r.u16()]; });
  dragTo(ui, session, bagCard(3), ...middle(ui, KEY_OPEN_UNSADDLE));
  dragTo(ui, session, boxCard(0), ...middle(ui, KEY_OPEN_UNSADDLE));
  ui.pointer(2, bagCard(3), 0, 0, 0, session);
  ui.key("KeyE", true, false, session);
  expect(saddled()).toEqual([[BAG, 3, SADDLE], [BOX, 0, SADDLE], [BAG, 3, SADDLE]]);
  // Worn, its slot reads its quality and armour, 25 at mastercraft's 2.1.
  Object.assign(subject, { saddled: true, saddle: SADDLE, saddleQuality: 4 });
  ui.build(16 / 9, new HudModel(), session);
  const f = ui.frame;
  expect(f.find(KEY_OPEN_UNSADDLE)!.panelClass).toContain("quality-4");
  expect(f.nodes.slice(0, f.count).map((n) => n.text)).toEqual(expect.arrayContaining(["Saddle", "Mastercraft · 52.5 armour"]));
  // Dragged off over the bag it goes there, over the tame's column into the tame, and over a bag card onto that card.
  const bag = f.find(PACK_KEYS + 7)!, head = f.find(SHEET_BAG + 10)!;
  dragTo(ui, session, KEY_OPEN_UNSADDLE, bag.x + 8, bag.y + 8);
  dragTo(ui, session, KEY_OPEN_UNSADDLE, head.x + head.w - 8, head.y + 8);
  dragTo(ui, session, KEY_OPEN_UNSADDLE, ...middle(ui, bagCard(1)));
  expect(saddled().slice(3)).toEqual([[BAG, MOVE_AUTO, 0], [BOX, MOVE_AUTO, 0], [BAG, 1, 0]]);
  ui.pointer(0, KEY_OPEN_UNSADDLE, 0, 0, 0, session);
  ui.pointer(1, KEY_OPEN_UNSADDLE, 0, 0, 0, session);
  const order = new BitReader(sent.at(-1)!.bytes);
  expect([sent.at(-1)!.op, order.u32(), order.u8()]).toEqual([CMD_ORDER, 5, ORDER_UNSADDLE]);
});

test("at 1920 by 1080 the inspector's keys stand under its buttons", () => {
  const { ui, session } = opened();
  ui.frame.unit = 1.5;
  ui.pointer(2, bagCard(0), 0, 0, 0, session);
  ui.build(16 / 9, new HudModel(), session);
  const f = ui.frame, keys = [PACK_STORE, KEY_INV_USE, KEY_INV_ACTION];
  expect(keys.map((k) => f.find(k)?.text)).toEqual(["Store", "Use", "Drop"]);
  const marks = f.nodes.slice(0, f.count).filter((n) => n.key >= PACK_KEYS + 2000 && n.key < PACK_KEYS + 2010);
  expect(marks.map((n) => n.text)).toEqual(["T", "E", "Q"]);
  marks.forEach((mark, i) => {
    const button = f.find(keys[i]!)!;
    expect([mark.x, mark.w]).toEqual([button.x, button.w]);
    expect(mark.y).toBeGreaterThanOrEqual(button.y + button.h);
  });
  // The pack's panel holds the marks.
  const body = f.find(PACK_KEYS + 7)!;
  expect(marks.every((n) => n.y + n.h <= body.y + body.h)).toBe(true);
});

/** The moves sent from `from` on, as [from box, from slot, to box, to slot]. */
const moves = (sent: { op: number; bytes: Uint8Array }[], from = 0): number[][] =>
  sent.slice(from).filter((c) => c.op === CMD_MOVE).map((c) => move(c.bytes).slice(0, 4));

test("a plain box has a search; Take all and Store all move only what each side's search finds", () => {
  const { ui, session, sent } = opened();
  const f = ui.frame;
  expect([f.find(BOX_SEARCH) !== null, f.find(BOX_ALL)?.text, f.find(PACK_STORE_ALL)?.text]).toEqual([true, "Take all", "Store all"]);
  ui.pointer(0, PACK_SEARCH, 0, 0, 0, session);
  ui.input(PACK_SEARCH, "o");
  ui.build(16 / 9, new HudModel(), session);
  ui.pointer(0, PACK_STORE_ALL, 0, 0, 0, session);
  expect(moves(sent)).toEqual([[BAG, 0, BOX, MOVE_AUTO], [BAG, 1, BOX, MOVE_AUTO]]);
  ui.pointer(0, BOX_SEARCH, 0, 0, 0, session);
  ui.input(BOX_SEARCH, "berr");
  ui.build(16 / 9, new HudModel(), session);
  expect([f.find(boxCard(0)), f.find(boxCard(2)) !== null]).toEqual([null, true]);
  ui.pointer(0, BOX_ALL, 0, 0, 0, session);
  expect(moves(sent, 2)).toEqual([[BOX, 2, BAG, MOVE_AUTO]]);
  // Each search clears once it has been used, as ARK's does.
  ui.build(16 / 9, new HudModel(), session);
  expect([f.find(PACK_SEARCH)?.text, f.find(BOX_SEARCH)?.text, f.find(boxCard(0)) !== null]).toEqual(["", "", true]);
});

test("a sort orders the tiles each side shows, each tile keeps its slot, and the sort is kept", () => {
  const { ui, session, sent } = opened();
  const f = ui.frame;
  /** The slots a side's cards show, in reading order. */
  const shown = (card: (slot: number) => number, slots: number[]): number[] =>
    slots.filter((s) => f.find(card(s))).sort((a, b) => f.find(card(a))!.y - f.find(card(b))!.y || f.find(card(a))!.x - f.find(card(b))!.x);
  expect([shown(bagCard, [0, 1, 2]), f.find(PACK_SORT)?.text]).toEqual([[0, 1, 2], "Sort: Slot"]);
  ui.pointer(0, PACK_SORT, 0, 0, 0, session);
  ui.build(16 / 9, new HudModel(), session);
  // By name: berry, stone, wood.
  expect([shown(bagCard, [0, 1, 2]), f.find(PACK_SORT)?.text]).toEqual([[2, 0, 1], "Sort: Name"]);
  // By weight on the box's side: the heavier stack of wood first. The other side keeps its own sort.
  for (let i = 0; i < 3; i++) ui.pointer(0, BOX_SORT, 0, 0, 0, session);
  ui.build(16 / 9, new HudModel(), session);
  expect([shown(boxCard, [0, 2]), f.find(BOX_SORT)?.text, f.find(PACK_SORT)?.text]).toEqual([[0, 2], "Sort: Weight", "Sort: Name"]);
  // The first card shown is still slot 2's: a double-click sends that slot.
  ui.pointer(0, bagCard(2), 0, 0, 0, session);
  ui.pointer(1, bagCard(2), 0, 0, 0, session);
  ui.pointer(0, bagCard(2), 0, 0, 0, session);
  expect(moves(sent)).toEqual([[BAG, 2, BOX, MOVE_AUTO]]);
  // Shut and opened again, both sorts are as they were.
  ui.key("KeyI", true, false, session);
  ui.build(16 / 9, new HudModel(), session);
  session.open = { ...session.open! };
  ui.build(16 / 9, new HudModel(), session);
  expect([f.find(PACK_SORT)?.text, f.find(BOX_SORT)?.text]).toEqual(["Sort: Name", "Sort: Weight"]);
});

test("a food tile shows how long it keeps and a gear tile how worn it is, at its foot", () => {
  const { ui, session, own } = opened();
  const HATCHET = reg.index.get("core:hatchet")!, f = ui.frame;
  own.set(2, BERRY, 9, 0, 0, 1000 + reg.spoilTicks[BERRY]! / 2);
  own.set(3, HATCHET, 1, 0, Math.round(reg.uses[HATCHET]! / 2), 0);
  session.open!.inventory.set(5, BERRY, 2, 0, 0, 1000 + reg.spoilTicks[BERRY]! / 10);
  ui.build(16 / 9, new HudModel(), session);
  const bar = (key: number) => {
    const n = f.find(key);
    return n && [Math.round(n.value * 100) / 100, n.style];
  };
  // The bag's berries are half through their time; the box's have a tenth left, which shows red. Stone has no bar.
  expect([bar(PACK_BAR + 2), bar(PACK_BAR + 3), bar(PACK_BAR + 0), bar(STORE_BAR + 5)]).toEqual([[0.5, S_FOOD], [0.5, S_OXYGEN], null, [0.1, S_HEALTH]]);
  // Each bar lies along the foot of its own tile.
  const tile = f.find(bagCard(3))!, n = f.find(PACK_BAR + 3)!;
  expect(n.x > tile.x && n.x + n.w < tile.x + tile.w && n.y > tile.y + tile.h / 2 && n.y + n.h <= tile.y + tile.h).toBe(true);
});

test("where one column shows, a Gear tab has the worn slots, and a tap on one takes it off", () => {
  const { ui, session, sent, own } = opened();
  own.set(own.armor + 1, SHIRT, 1, 0, 25, 0);
  ui.inputDevice = 2;
  ui.build(4 / 3, new HudModel(), session);
  const f = ui.frame;
  expect([f.panelPage?.id, f.find(GEAR)?.text]).toEqual(["storage", "Gear"]);
  ui.pointer(0, GEAR, 0, 0, 0, session);
  ui.build(4 / 3, new HudModel(), session);
  const torso = SHEET_BAG + 2000 + SHEET_SLOT + 1;
  expect([f.find(GEAR)?.panelClass?.includes("panel-selected"), f.find(torso)?.label]).toEqual([true, "Torso: take off"]);
  ui.pointer(0, torso, 0, 0, 0, session, 1);
  ui.pointer(1, torso, 0, 0, 0, session, 1);
  expect(moves(sent)).toEqual([[BAG, own.armor + 1, BAG, MOVE_AUTO]]);
  // The bag's side has its own search and Store all.
  ui.pointer(0, STORE_KEYS + 3, 0, 0, 0, session, 1);
  ui.build(4 / 3, new HudModel(), session);
  expect([f.find(BOX_SEARCH) !== null, f.find(BOX_ALL)?.text]).toEqual([true, "Store all"]);
});

test("a paged vault keeps the real slot number for keyboard transfers", () => {
  const { build, ui, slots, session, sent } = tekBox("tek_vault");
  slots.add(STONE, 6000, 0, 0, 0, reg);
  slots.set(1749, WOOD, 10, 0, 0, 0);
  const f = build();
  expect(f.find(boxCard(1749))).toBeNull();
  ui.pointer(0, BOX_NEXT, 0, 0, 0, session);
  build();
  expect(f.find(boxCard(0))).toBeNull();
  expect(f.find(boxCard(1749))).not.toBeNull();
  ui.pointer(2, boxCard(1749), 0, 0, 0, session);
  ui.key("KeyT", true, false, session);
  expect(sent.map(c => move(c.bytes))).toEqual([[BOX, 1749, BAG, MOVE_AUTO, 0, WOOD]]);
});

test("dedicated storage shows the resource total across pages", () => {
  const { build, slots, button } = tekBox("tek_dedicated_storage");
  slots.dedicated = true;
  build();
  expect(button("Store one nonperishable resource at a time.")).toBeDefined();
  slots.add(WOOD, 8200, 0, 0, 0, reg);
  build();
  expect(button((8200).toLocaleString() + " stored")).toBeDefined();
});
