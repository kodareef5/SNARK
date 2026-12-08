import { expect, test } from "bun:test";
import { App } from "../../client/core/app.ts";
import { CARD, EquipmentCard } from "../../client/core/ui/equipment-card.ts";
import { KEY_INV_SLOT } from "../../client/core/ui/inventory.ts";
import { FIELD_EQUIPMENT, FIELD_ICONS, FIELD_TOUCH, installFieldIcons } from "../../client/core/ui/field-icons.ts";
import { K_IMAGE, UiFrame } from "../../client/core/ui/nodes.ts";
import { CMD_CRAFT_BLUEPRINT, CMD_MOVE, RESULT_DENIED, RESULT_OK } from "../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, GEAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { Harness } from "../fixtures/net.ts";
import { corePack } from "../fixtures/pack.ts";

test("Assigning from the item card waits for the server before equipping", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  const app = new App(h.join("bag", { latencyMs: 40 }, { manual: true }), h.reg, corePack());
  const run = (ms = 100) => h.run(ms, now => app.frame(now, 1280, 720));
  run(600);
  for (const line of ["enablecheats", "give pick 1"]) { app.session.text(line); run(320); }
  const id = h.reg.index.get("core:pick")!, inv = app.session.inventory!;
  const source = inv.item.indexOf(id), dest = 7;
  expect(source).toBeGreaterThanOrEqual(0);
  app.key("KeyI", true);
  run();
  const press = (key: number) => {
    const node = app.ui.frame.find(key);
    expect(node?.interactive).toBe(true);
    app.pointer(0, key, node!.x + 5, node!.y + 5, 0);
    app.pointer(1, key, node!.x + 5, node!.y + 5, 0);
  };
  press(KEY_INV_SLOT + 3 * source);
  run();
  press(CARD);
  run();
  expect(app.ui.frame.find(CARD + 5)?.text.toLowerCase()).toContain("pick");
  press(CARD + 3);
  run();
  const before = app.session.held;
  press(CARD + 20 + dest * 3);
  expect(app.session.held).toBe(before);
  run(500);
  expect(app.session.inventory!.item[inv.hotbar + dest]).toBe(id);
  expect(app.session.held).toBe(dest);
  expect(app.ui.opened("inventory")).toBe(false);
});

test("Field items and touch contacts keep the remaining catalogue pictures", () => {
  const frame = new UiFrame();
  frame.icons = { place(n, id) { if (id !== "mod:boot") return false; n.image = 101; return true; } };
  installFieldIcons(frame, { icons: "dock.webp", equipment: "equipment.webp", parts: "parts.webp", touch: "contacts.webp" });
  const image = (id: string) => frame.picture(1, 0, 0, 48, 48, 0, id);
  expect(image("core:pick")?.image).toBe(FIELD_ICONS.image);
  const detail = frame.picture(2, 0, 0, 150, 150, 0, "ui:inspect/core:pick")!;
  expect(frame.images[detail.image]?.url).toBe("equipment.webp");
  expect(detail.sw).toBe(FIELD_EQUIPMENT.cell);
  expect(image("ui:glass-touch-look")?.kind).toBe(K_IMAGE);
  expect(image("ui:glass-touch-look")?.sx).toBe(FIELD_TOUCH.cell);
  expect(image("ui:glass-health")?.sy).toBeGreaterThan(0);
  expect(image("mod:boot")?.image).toBe(101);
  expect(image("ui:inspect/mod:boot")?.image).toBe(101);
  expect(image("mod:missing")).toBeNull();
});

test("A canceled swipe or rejected assignment keeps the held item", () => {
  const h = new Harness();
  const session = h.join("bag");
  const inv = session.inventory = new Inventory(25 + GEAR_SLOTS, 25);
  const pick = h.reg.index.get("core:pick")!;
  inv.item[0] = pick;
  inv.count[0] = 1;
  const sent: number[] = [];
  session.command = (op) => { sent.push(op); return sent.length; };
  const card = new EquipmentCard();
  const touch = (kind: number, key: number, y: number) => card.input(kind, key, y, 1, 0, session);
  touch(0, CARD + 1, 100);
  touch(3, CARD + 1, 30);
  expect(card.depth).toBe(0);
  for (const key of [CARD, CARD + 3, CARD + 20, CARD + 20]) touch(0, key, 0);
  expect(sent).toEqual([CMD_MOVE]);
  expect(card.answer(77, RESULT_OK, session)).toBe(false);
  expect(card.answer(1, RESULT_DENIED, session)).toBe(false);
  expect(card.depth).toBe(2);
  inv.item[0] = 0;
  touch(0, CARD + 20, 0);
  expect(sent).toEqual([CMD_MOVE]);
  expect(card.depth).toBe(0);
});

test("the blueprint card reads its cost and keeps the slot sent for crafting", () => {
  const h = new Harness();
  const session = h.join("patterns");
  const inv = session.inventory = new Inventory(25 + GEAR_SLOTS, 25);
  const item = h.reg.index.get("core:pick")!, slot = 4;
  const costs = h.reg.recipeOf[item]!;
  const card = new EquipmentCard(), f = new UiFrame();
  inv.set(slot,item,1,0,0,0,FLAG_BLUEPRINT);
  card.input(0,CARD,0,0,slot,session);
  const draw = () => {
    f.begin(16/9);
    card.draw(f,inv,h.reg,false);
  };
  draw();
  expect(f.panelPage?.id).toBe("blueprint");
  const craft = CARD + 12;
  expect(f.find(craft)?.interactive).toBe(false);
  for(let i=0;i<costs.length;i+=2) inv.set(10+i,costs[i]!,costs[i+1]!,0,0,0);
  draw();
  expect(f.find(craft)?.interactive).toBe(true);
  const ops:number[]=[];
  session.command = op => {ops.push(op);return ops.length;};
  card.input(0,craft,0,0,slot,session);
  expect(ops).toEqual([CMD_CRAFT_BLUEPRINT]);
  inv.set(slot,0,0,0,0,0);
  card.input(0,craft,0,0,slot,session);
  expect(card.depth).toBe(0);
  expect(ops).toHaveLength(1);
});

test("the item card reads a piece's armour and a saddle's, each scaled by its quality", () => {
  const h = new Harness();
  const session = h.join("armour");
  const inv = session.inventory = new Inventory(25 + GEAR_SLOTS, 25);
  const card = new EquipmentCard(), f = new UiFrame();
  const read = (slot: number): string[] => {
    card.reset();
    card.input(0, CARD, 0, 0, slot, session);
    f.begin(16 / 9);
    card.draw(f, inv, h.reg, false);
    return f.nodes.slice(0, f.count).map((n) => n.text);
  };
  inv.set(2, h.reg.index.get("core:flak_shirt")!, 1, 3, 100, 0);
  inv.set(3, h.reg.index.get("core:saddle_raptor")!, 1, 5, 0, 0);
  inv.set(4, h.reg.index.get("core:stone")!, 9, 0, 0, 0);
  // Flak's 100 at journeyman's 1.75 and a raptor saddle's 25 at ascendant's 2.6. A stone has none.
  expect(read(2)).toEqual(expect.arrayContaining(["Journeyman", "Armour", "175.0"]));
  expect(read(3)).toEqual(expect.arrayContaining(["Ascendant", "Saddle armour", "65.0"]));
  expect(read(4).filter((t) => t.endsWith("rmour"))).toEqual([]);
});
