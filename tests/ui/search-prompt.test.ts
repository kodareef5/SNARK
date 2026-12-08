// Searching a street thing from the keyboard (client/core/prompts.ts, planning/workstreams/loot.md): the prompt, the
// hold of the use key, the box it opens and the word a searched one wears.

import { expect, test } from "bun:test";
import { KEY_TOUCH_BUTTON, T_USE } from "../../client/core/touch.ts";
import * as touch from "../../client/core/ui/touch.ts";
import { MOD_SHIFT } from "../../client/core/ui/events.ts";
import { KEY_OPEN_TAKE_ALL, KEY_OPEN_TITLE, boxCell, itemLabel } from "../../client/core/ui/inventory.ts";
import { KEY_HOTBAR } from "../../client/core/hud/hotbar.ts";
import { K_PANEL, UiFrame } from "../../client/core/ui/nodes.ts";
import { panelClearance } from "../../client/core/ui/panel-page.ts";
import { S_LABEL } from "../../client/core/ui/style.ts";
import { KEY_PROMPT } from "../../client/core/hud/prompt.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { flatMap } from "../fixtures/map.ts";
import { coreRegistry } from "../fixtures/world.ts";
import { camp, look, put, screen, shown, until, type Screen } from "../kit/kit.ts";

const reg = coreRegistry();
const wreck = reg.ids.find((id, i) => reg.holds[i] === "wreck" && reg.salvageYield[i] != null)!;
const hull = reg.ids.find((id, i) => reg.holds[i] === "hull")!;
/** A Shift-click on a cell of the open box, which sends its stack into the bag. */
function shiftClick(view: Screen, key: number): void {
  const f = view.app.ui.frame, n = f.find(key)!, x = n.x + n.w / 2 - (n.shelf > 0 ? f.shelves[n.shelf - 1]!.scrollLeft : 0), y = n.y + n.h / 2;
  view.app.pointer(0, key, x, y, 0, 0, MOD_SHIFT);
  view.app.pointer(1, key, x, y, 0, 0, MOD_SHIFT);
}

const file = writeMap(flatMap(4, { statics: [{ kind: "core:zzstreet_bin", x: 120, y: 0, z: 120, yaw: 0 }, { kind: "core:zzstreet_hydrant", x: 130, y: 0, z: 120, yaw: 0 }, { kind: wreck, x: 150, y: 0, z: 120, yaw: 0 }, { kind: hull, x: 180, y: 0, z: 120, yaw: 0 }] }));

test("a hold opens a bin once and an emptied bin remembers the search", () => {
  const { h, ada } = camp({ place: { map: file, at: () => ({ x: 120, z: 118.6 }) }, screen: true, god: true, rules: { WorldLootChanceMultiplier: 4 } });
  const view = screen(h, ada);
  look(h, ada, { x: 120, y: 0.6, z: 120 });
  expect(until(h, () => shown(view, KEY_PROMPT) !== null, 5)).toBe(true);
  expect(shown(view, KEY_PROMPT)).toBe("hold E  search the bin");
  // A tap is not a search, and is no press of the use key either.
  view.app.key("KeyE", true);
  h.run(200);
  view.app.key("KeyE", false);
  h.run(500);
  expect([ada.open, h.host.holders.count]).toEqual([null, 0]);
  // Held, the prompt counts the search, and at the bin's second and a half it opens.
  view.app.key("KeyE", true);
  h.run(700);
  expect(shown(view, KEY_PROMPT)).toMatch(/^searching the bin  \d+%$/);
  expect(until(h, () => ada.open !== null, 3)).toBe(true);
  // The browser keeps sending keydown while E is held over the open bin.
  view.app.key("KeyE", true, true);
  h.run(250);
  view.app.key("KeyE", false);
  h.run(250);
  expect(shown(view, KEY_OPEN_TITLE)).toBe("Bin");
  expect(shown(view, KEY_PROMPT)).toBeNull();
  const contents = ada.open!.inventory, slot = contents.item.findIndex(id => id !== 0);
  expect(view.app.ui.frame.find(boxCell(slot))!.label).toBe(itemLabel(reg, contents.item[slot]!));
  if (contents.count[slot]! > 1) expect(shown(view, boxCell(slot) + 2)).toBe(String(contents.count[slot]));
  expect(shown(view, KEY_OPEN_TAKE_ALL)).toBe("Take all");
  expect(ada.open!.name).toBe("bin");
  expect([ada.open!.takeOnly, ada.open!.inventory.item.some((i) => i !== 0), h.host.holders.count]).toEqual([true, true, 1]);
  // Once the server shuts the emptied bin, another search reports it as searched.
  const bin = [...h.world.structs.held].flatMap((chunk) => Array.from({ length: h.world.structs.chunks[chunk]!.mapped }, (_, slot) => chunk * 65536 + slot)).find((ref) => h.host.holders.tag(ref) === "bin")!;
  h.host.items.burnAll(h.host.fixtures.find(bin)!);
  h.host.containers.close(h.client(ada)!);
  h.run(300);
  expect(ada.open).toBe(null);
  expect(view.app.ui.playingField).toBe(true);
  view.app.key("KeyE", true);
  h.run(400);
  view.app.key("KeyE", false);
  h.run(200);
  expect(shown(view, KEY_PROMPT)).toBe("Already searched");
  expect(until(h, () => shown(view, KEY_PROMPT) === "bin  searched", 6)).toBe(true);
  // A hydrant holds nothing and says nothing.
  put(h, ada, { x: 130, z: 118.6 });
  look(h, ada, { x: 130, y: 0.4, z: 120 });
  h.run(300);
  expect(shown(view, KEY_PROMPT)).toBeNull();
  put(h, ada, { x: 65, z: 120 });
  h.host.holders.begin(JSON.stringify([[bin, h.world.tick + 1]]));
  expect(until(h, () => h.host.holders.refilled > 0, 1)).toBe(true);
  put(h, ada, { x: 120, z: 118.6 });
  look(h, ada, { x: 120, y: 0.6, z: 120 });
  expect(until(h, () => shown(view, KEY_PROMPT) === "hold E  search the bin", 1)).toBe(true);
  view.app.key("KeyE", true);
  expect(until(h, () => ada.open !== null, 3)).toBe(true);
  view.app.key("KeyE", false);
  expect(h.host.holders.searched).toBe(2);
});

test("a thumb can keep a bin search held while its progress updates", () => {
  const { h, ada } = camp({ place: { map: file, at: () => ({ x: 120, z: 118.6 }) }, screen: true, god: true, rules: { WorldLootChanceMultiplier: 4 } });
  const view = screen(h, ada), app = view.app;
  app.ui.inputDevice = 2;
  app.ui.layer = touch;
  view.width = 390; view.height = 844;
  look(h, ada, { x: 120, y: 0.6, z: 120 });
  const key = KEY_TOUCH_BUTTON + T_USE, button = () => app.ui.frame.find(key);
  expect(until(h, () => button()?.label === "Hold: search the bin", 5)).toBe(true);
  const x = button()!.x + button()!.w / 2, y = button()!.y + button()!.h / 2;
  app.pointer(0, key, x, y, 0, 1);
  h.run(600);
  expect(button()?.label).toMatch(/^Searching the bin  [1-9]\d*%$/);
  expect(app.touch.held(T_USE)).toBe(true);
  expect(until(h, () => ada.open !== null, 3)).toBe(true);
  app.pointer(1, key, x, y, 0, 1);
  expect(ada.open?.name).toBe("bin");
  expect(app.touch.held(T_USE)).toBe(false);
});

test("a derelict can be searched and looted from the end of its hull", () => {
  const { h, ada } = camp({ place: { map: file, at: () => ({ x: 150, z: 117 }) }, screen: true, god: true, rules: { WorldLootChanceMultiplier: 4 } });
  const view = screen(h, ada);
  const prompt = (x: number, back: number): string | null => {
    put(h, ada, { x, z: 120 - back });
    look(h, ada, { x, y: 0.8, z: 120 });
    h.run(400);
    return shown(view, KEY_PROMPT);
  };
  expect(prompt(150, 3)).toBe("hold E  search the wreck");
  // A dead boat keeps the word that tells it from one that sails.
  const half = reg.halfZ[reg.index.get(hull)!]!;
  expect(prompt(180, half + 1.5)).toBe("hold E  search the derelict");
  view.app.key("KeyE", true);
  expect(until(h, () => ada.open !== null, 6)).toBe(true);
  view.app.key("KeyE", false);
  h.run(300);
  expect(shown(view, KEY_OPEN_TITLE)?.toLowerCase()).toBe(ada.open!.name);
  const item = ada.open!.inventory.item[0]!, count = ada.open!.inventory.count[0]!;
  expect(count).toBeGreaterThan(0);
  const before = ada.inventory!.total(item);
  shiftClick(view, boxCell(0));
  expect(until(h, () => ada.inventory!.total(item) === before + count, 1)).toBe(true);
  put(h, ada, { x: 195, z: 120 });
  expect(until(h, () => ada.open === null, 1)).toBe(true);
});

test("where the server searches no street things a bin says nothing, and a wreck still does", () => {
  const { h, ada } = camp({ place: { map: file, at: () => ({ x: 120, z: 118.6 }) }, screen: true, god: true, rules: { StreetLootEnabled: false } });
  const view = screen(h, ada);
  look(h, ada, { x: 120, y: 0.6, z: 120 });
  h.run(600);
  expect(shown(view, KEY_PROMPT)).toBeNull();
  put(h, ada, { x: 150, z: 117 });
  look(h, ada, { x: 150, y: 0.8, z: 120 });
  h.run(400);
  expect(shown(view, KEY_PROMPT)).toBe("hold E  search the wreck");
});

test("a searched wreck keeps its name and its slots while stacks transfer or the bag fills", () => {
  const { h, ada, me } = camp({ place: { map: file, at: () => ({ x: 150, z: 117 }) },
    screen: true, god: true, rules: { WorldLootChanceMultiplier: 4 } });
  const view = screen(h, ada);
  look(h, ada, { x: 150, y: .8, z: 120 });
  view.app.key("KeyE", true);
  expect(until(h, () => ada.open?.kind === reg.index.get(wreck), 5)).toBe(true);
  view.app.key("KeyE", false);
  h.run(120);
  const frame = view.app.ui.frame;
  expect(shown(view, KEY_OPEN_TITLE)).toMatch(/^Abandoned /);
  const open = h.host.records.byPid.get(h.client(ada)!.open)!;
  const contents = h.host.items.inv(open);
  const fiber = reg.index.get("core:fiber")!;
  contents.set(0, fiber, 3, 0, 0, 0);
  contents.set(1, fiber, 4, 0, 0, 0);
  h.run(300);
  const name = shown(view, KEY_OPEN_TITLE), [x, y] = [frame.find(boxCell(1))!.x, frame.find(boxCell(1))!.y];
  const before = ada.inventory!.total(fiber);
  shiftClick(view, boxCell(0));
  expect(until(h, () => ada.inventory!.total(fiber) === before + 3, 2)).toBe(true);
  h.run(120);
  // The taken stack leaves an empty slot, and the next stays where it was.
  expect(frame.find(boxCell(0))?.label).toBe("Empty slot");
  expect([frame.find(boxCell(1))?.x, frame.find(boxCell(1))?.y]).toEqual([x, y]);
  const bag = h.host.items.inv(me);
  for (let i = 0; i < bag.bag; i++) if (!bag.item[i]) bag.set(i, fiber, 100, 0, 0, 0);
  h.run(300);
  expect(frame.find(KEY_OPEN_TAKE_ALL)?.interactive).toBe(false);
  expect(ada.open!.inventory.count[1]).toBe(4);
  for (let i = 0; i < bag.bag; i++) bag.remove(i, bag.count[i]!);
  h.run(300);
  view.app.pointer(0, KEY_OPEN_TAKE_ALL, 0, 0, 0);
  expect(until(h, () => ada.open?.inventory.used() === 0, 3)).toBe(true);
  expect(shown(view, KEY_OPEN_TITLE)).toBe(name);
  view.app.key("Escape", true);
  view.app.key("Escape", false);
  expect(until(h, () => !ada.open && !view.app.ui.opened("inventory"), 2)).toBe(true);
});

test("a scrolled card clears the actual touch belt artwork by twelve CSS pixels", () => {
  const f = new UiFrame();
  f.begin(390 / 844);
  f.unit = .9;
  const artY = f.height - 18 / f.unit;
  f.add(KEY_HOTBAR + 1, K_PANEL, 0, artY, 21, 21, S_LABEL);
  f.add(KEY_HOTBAR + 4, K_PANEL, 24, artY + 2, 19, 19, S_LABEL);
  const bottom = f.height - panelClearance(f, true);
  expect((artY - bottom) * f.unit).toBeCloseTo(12, 6);
});
