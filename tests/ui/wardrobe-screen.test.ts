// The item menu's wardrobe: a cell per slot named for it beside the armour, a worn garment's edition and dye on the seam,
// and a dragged stack that a slot would refuse sending nothing.
import { expect, test } from "bun:test";
import { InventoryScreen, KEY_INV_INFO, ownCell } from "../../client/core/ui/inventory.ts";
import { CMD_MOVE } from "../../shared/net/protocol.ts";
import { WARDROBE_NAMES, WARDROBE_SLOTS } from "../../shared/sim/items.ts";
import { Harness } from "../fixtures/net.ts";
import { editionOf } from "../fixtures/editions.ts";
import { MenuDriver } from "../fixtures/item-menu.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;

test("the wardrobe shows each slot, a garment's edition and dye, and refuses misfits", () => {
  const h = new Harness({}, 1, 60, { dev: true });
  try {
    const s = h.join("ada");
    h.run(500);
    const me = h.host.records.byPid.get(h.client(s)!.pid)!;
    const items = h.host.items;
    const inv = items.inv(me);
    expect(items.mintAt(me, inv.wardrobe, id("tee"), 1)).toBe(1);
    const edition = editionOf(h.host, "core:tee");
    expect(items.restyle(me, inv.wardrobe, edition, 12 | (0 << 8) | (40 << 16))).toBe(true);
    expect(items.mint(me, id("jeans"), 1)).toBe(1);
    h.run(300);
    const own = s.inventory!;
    const screen = new InventoryScreen();
    screen.open = true;
    const d = new MenuDriver(s, reg, screen).build();
    const node = (slot: number) => d.node(ownCell(slot))!;
    for (let k = 0; k < WARDROBE_SLOTS; k++) expect(node(own.wardrobe + k).interactive).toBe(true);
    expect(node(own.wardrobe + 2).label).toBe(`Empty ${WARDROBE_NAMES[2]} slot`);
    // Each garment's slot stands in line with the armour slot of its body part: the hat with the head, the top with the torso.
    expect(node(own.wardrobe + 4).y).toBe(node(own.armor).y);
    expect(node(own.wardrobe).y).toBe(node(own.armor + 1).y);
    expect(node(own.wardrobe).x).toBeGreaterThan(node(own.armor + 1).x);
    // Hovered, the tee says its edition and its dye's three colours.
    d.hover(ownCell(own.wardrobe)).build();
    expect(d.node(KEY_INV_INFO)?.text).toContain(`edition ${edition}`);
    expect(d.node(KEY_INV_INFO)?.text).toContain("dyed 12/0/40");
    // The trousers dragged: the top's cell is dimmed and a drop on it sends nothing; the bottom's takes them.
    const sent: number[] = [];
    const command = s.command.bind(s);
    s.command = (op, args) => (sent.push(op), command(op, args));
    const trousers = own.item.indexOf(id("jeans"));
    d.drag(ownCell(trousers), ownCell(own.wardrobe), 0, false);
    expect(node(own.wardrobe).alpha).toBeLessThan(1);
    expect(node(own.wardrobe + 1).alpha).toBeGreaterThan(node(own.wardrobe + 2).alpha);
    screen.pointer(1, ownCell(trousers), ...d.at(ownCell(own.wardrobe)), 0, d.c);
    expect(sent).toEqual([]);
    d.build().drag(ownCell(trousers), ownCell(own.armor + 3)).build();
    expect(sent).toEqual([]);
    d.drag(ownCell(trousers), ownCell(own.wardrobe + 1)).build();
    expect(sent).toEqual([CMD_MOVE]);
    h.run(300);
    expect(own.item[own.wardrobe + 1]).toBe(id("jeans"));
  } finally {
    h.host.shutdown();
  }
});
