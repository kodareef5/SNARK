// The item menu: the bag and the open box as shelves, drags and clicks that move stacks, keys over a stack, a finger's
// lift and amount, refused targets, Take all under a search, a reverted move, and a vault drawn a window at a time.
import { expect, test } from "bun:test";
import type { ClientSession } from "../../client/core/session.ts";
import { ACT_MOVE, InventoryScreen, KEY_AMOUNT, KEY_BOX_SEARCH, KEY_DETAILS, KEY_INV_INFO, KEY_OPEN_ORDER, KEY_OPEN_TAKE_ALL, KEY_SEAM_ACT, KEY_SEAM_REST, KEY_STORE_ALL, boxCell, ownCell } from "../../client/core/ui/inventory.ts";
import { PRESS_LIFT, PRESS_SCROLL, pressTurn } from "../../client/core/ui/shelf-math.ts";
import { MOD_ALT, MOD_SHIFT } from "../../client/core/ui/events.ts";
import { BOX_OPEN, BOX_SELF, CMD_DROP, CMD_MOVE, MOVE_AUTO, RESULT_DENIED } from "../../shared/net/protocol.ts";
import { GEAR_SLOTS, Inventory } from "../../shared/sim/items.ts";
import { MenuDriver, type MenuWindow } from "../fixtures/item-menu.ts";
import { coreRegistry } from "../fixtures/world.ts";

const reg = coreRegistry();
const id = (name: string): number => reg.index.get(`core:${name}`)!;
const [WOOD, STONE, HAT, PICK, ARROW, BERRY] = ["wood", "stone", "cloth_hat", "pick", "arrow_stone", "berry"].map(id) as [number, number, number, number, number, number];

interface Sent {
  op: number;
  args: number[];
  seq: number;
}

/** A session the menu reads, which records its commands instead of sending them. */
function session(box: Inventory | null = null): { s: ClientSession; sent: Sent[] } {
  const sent: Sent[] = [];
  const own = new Inventory(40 + GEAR_SLOTS, 40);
  const put = (inv: Inventory, slot: number, item: number, count: number): void => {
    inv.item[slot] = item;
    inv.count[slot] = count;
    inv.dur[slot] = reg.uses[item]!;
  };
  put(own, 0, WOOD, 40);
  put(own, 1, STONE, 9);
  put(own, 2, HAT, 1);
  put(own, 3, PICK, 1);
  const writer = (args: number[]) => {
    const w = { bits: (v: number) => (args.push(v), w), varint: (v: number) => (args.push(v), w), u8: (v: number) => (args.push(v), w), u16: (v: number) => (args.push(v), w), u32: (v: number) => (args.push(v), w) };
    return w;
  };
  let seq = 0;
  const s = {
    inventory: own, open: box ? { name: "Storage box", inventory: box, takeOnly: false, kind: 0 } : null, registry: reg, tickClock: 100, serverTick: 100,
    subject: null, station: null, carryWeight: [20, 100], progress: { level: 7 }, held: -1, kept: [new Map(), new Map()], looked: null,
    command: (op: number, write?: (w: unknown) => void) => {
      const args: number[] = [];
      write?.(writer(args));
      sent.push({ op, args, seq: ++seq });
      return seq;
    },
  } as unknown as ClientSession;
  return { s, sent };
}

function menu(box: Inventory | null = null, w: MenuWindow = {}): { d: MenuDriver; s: ClientSession; sent: Sent[]; screen: InventoryScreen } {
  const { s, sent } = session(box);
  const screen = new InventoryScreen();
  screen.open = true;
  const d = new MenuDriver(s, reg, screen, w).build();
  return { d, s, sent, screen };
}

const moves = (sent: Sent[]): number[][] => sent.filter((m) => m.op === CMD_MOVE).map((m) => m.args);

test("a drag moves a stack to a slot, to the other shelf, to a hotbar slot and to a gear slot", () => {
  const box = new Inventory(20);
  const { d, s, sent, screen } = menu(box);
  const own = s.inventory!;
  d.drag(ownCell(0), ownCell(5)).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 0, BOX_SELF, 5, 0, WOOD]);
  // The move shows at once, before any answer.
  expect([screen.pending.bag!.item[0], screen.pending.bag!.item[5]]).toEqual([0, WOOD]);
  d.drag(ownCell(1), boxCell(3)).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 1, BOX_OPEN, 3, 0, STONE]);
  d.drag(ownCell(3), ownCell(own.hotbar + 2)).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 3, BOX_SELF, own.hotbar + 2, 0, PICK]);
  // Past the last slot of a shelf, or on its mouth, the stack goes wherever it fits.
  const bag = d.f.shelves.find((sh) => sh.y > d.at(boxCell(0))[1])!;
  d.drag(ownCell(5), [bag.x + bag.w - 4, bag.y + 4]).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 5, BOX_SELF, MOVE_AUTO, 0, WOOD]);
  // A drop on nothing moves nothing.
  const count = sent.length;
  d.drag(ownCell(own.hotbar + 2), [2, 2]).build();
  expect(sent.length).toBe(count);
  // With no box the stage holds the gear, whose slots take drops.
  s.open = null;
  d.build().drag(ownCell(2), ownCell(own.armor)).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 2, BOX_SELF, own.armor, 0, HAT]);
});

test("a click chooses a stack; a double-click or a Shift-click sends it across, and with no box onto the body or the hotbar", () => {
  const box = new Inventory(20);
  const { d, s, sent, screen } = menu(box);
  d.click(ownCell(1)).build();
  expect([screen.heldBox, screen.held]).toEqual([BOX_SELF, 1]);
  expect(d.node(KEY_INV_INFO)!.text).toContain("×9");
  d.now += 120;
  d.click(ownCell(1)).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 1, BOX_OPEN, MOVE_AUTO, 0, STONE]);
  d.click(ownCell(0), MOD_SHIFT).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 0, BOX_OPEN, MOVE_AUTO, 0, WOOD]);
  // Two clicks far apart in time are two choices.
  d.click(ownCell(3)).build();
  d.now += 1000;
  d.click(ownCell(3)).build();
  expect(moves(sent).length).toBe(2);
  // No box: a hat is worn, a pick goes to the hotbar, and from there back to the bag.
  s.open = null;
  d.build();
  const own = s.inventory!;
  d.click(ownCell(2), MOD_SHIFT).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 2, BOX_SELF, own.armor, 0, HAT]);
  d.click(ownCell(3), MOD_SHIFT).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 3, BOX_SELF, own.hotbar, 0, PICK]);
  d.click(ownCell(own.hotbar), MOD_SHIFT).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, own.hotbar, BOX_SELF, MOVE_AUTO, 0, PICK]);
});

test("Shift drags half a stack and Alt drags one", () => {
  const { d, sent } = menu(new Inventory(20));
  d.drag(ownCell(0), boxCell(0), MOD_SHIFT).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 0, BOX_OPEN, 0, 20, WOOD]);
  d.drag(ownCell(0), boxCell(1), MOD_ALT).build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 0, BOX_OPEN, 1, 1, WOOD]);
});

test("E, T, Shift+T, Q and a digit act on the stack under the pointer; over nothing the keys pass on", () => {
  const { d, s, sent, screen } = menu(new Inventory(20));
  const own = s.inventory!;
  expect(d.key("KeyT")).toBe(false);
  expect(d.key("Digit3")).toBe(false);
  d.hover(ownCell(0));
  expect(d.key("KeyT", true)).toBe(true);
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 0, BOX_OPEN, MOVE_AUTO, 20, WOOD]);
  d.build().hover(ownCell(1));
  d.key("Digit3");
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 1, BOX_SELF, own.hotbar + 2, 0, STONE]);
  d.build().hover(ownCell(3));
  d.key("KeyQ");
  expect(sent.at(-1)).toMatchObject({ op: CMD_DROP, args: [3, 0, PICK] });
  // E holds a pick: it goes to the hotbar and is taken in hand.
  const count = sent.length;
  d.key("KeyE");
  expect(sent.length).toBeGreaterThan(count);
  expect(screen.open).toBe(true);
});

test("the arrows move a cursor over the cells, and Enter picks a stack up and puts it down", () => {
  const { d, sent, screen } = menu(new Inventory(20));
  expect(d.key("ArrowRight")).toBe(true);
  d.build();
  expect(screen.cursor).toBe(ownCell(0));
  d.key("Enter");
  d.build();
  expect(screen.carry).toBe(0);
  d.key("ArrowDown");
  d.build();
  expect(screen.cursor).toBe(ownCell(1));
  // Onto the stone: the wood and the stone change places.
  d.key("Enter");
  d.build();
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 0, BOX_SELF, 1, 0, WOOD]);
  expect(screen.carry).toBe(-1);
  // Escape lets go of a carry first, and is left to close the menu after.
  d.key("Enter");
  expect(d.key("Escape")).toBe(true);
  expect(d.key("Escape")).toBe(false);
});

test("by touch the cells are a finger wide, a lift is a drag, a tap chooses, and the toggle sets what a drag carries", () => {
  // The shell lifts a finger moved up or down, or held still; one moved sideways on a shelf that scrolls is a swipe.
  expect([pressTurn(2, 20, 50, true, true), pressTurn(20, 2, 50, true, true), pressTurn(1, 1, 320, true, true)]).toEqual([PRESS_LIFT, PRESS_SCROLL, PRESS_LIFT]);
  for (const w of [{ width: 844, height: 390 }, { width: 390, height: 844 }]) {
    const { d, sent, screen } = menu(new Inventory(30), { ...w, touch: true });
    for (const key of [ownCell(0), boxCell(0), KEY_AMOUNT, KEY_AMOUNT + 2]) {
      const n = d.node(key)!;
      expect(Math.min(n.w, n.h) * d.f.unit, `${w.width} ${key}`).toBeGreaterThanOrEqual(44);
    }
    // With nothing chosen the hint is whole, on a second line where it needs one.
    expect([d.node(KEY_INV_INFO)!.text, d.node(KEY_SEAM_REST)?.text ?? ""].join(" ").trim(), `${w.width}`).toBe(d.node(KEY_INV_INFO)!.label);
    d.click(ownCell(0)).build();
    expect(screen.held).toBe(0);
    expect(d.node(KEY_SEAM_ACT + ACT_MOVE)!.text).toBe("Store");
    d.press(KEY_AMOUNT + 1).build();
    d.drag(ownCell(0), boxCell(2)).build();
    expect(moves(sent).at(-1)).toEqual([BOX_SELF, 0, BOX_OPEN, 2, 20, WOOD]);
    // Every node stays on the screen, under the rail band.
    for (let i = 0; i < d.f.count; i++) {
      const n = d.f.nodes[i]!;
      if (n.shelf > 0) continue;
      expect(n.x >= 0 && n.x + n.w <= d.f.width + 0.5 && n.y + n.h <= d.f.height + 0.5, `${w.width} ${n.key}`).toBe(true);
    }
  }
});

test("a slot that refuses the dragged stack dims, and a drop there sends nothing and shakes", () => {
  const { d, s, sent } = menu();
  const own = s.inventory!;
  d.drag(ownCell(0), ownCell(own.armor), 0, false);
  expect(d.node(ownCell(own.armor))!.alpha).toBeLessThan(1);
  expect(d.node(ownCell(5))!.alpha).toBe(1);
  d.screen.pointer?.(1, ownCell(0), ...d.at(ownCell(own.armor)), 0, d.c);
  expect(moves(sent)).toEqual([]);
  d.now += 60;
  const shaking = d.build().node(ownCell(0))!.x;
  d.now += 600;
  expect(d.build().node(ownCell(0))!.x).not.toBe(shaking);
  // A hat dims every armour slot but the head's.
  d.drag(ownCell(2), ownCell(own.armor + 1), 0, false);
  expect([d.node(ownCell(own.armor))!.alpha, d.node(ownCell(own.armor + 1))!.alpha < 1]).toEqual([1, true]);
});

test("Take all and Store all move only what the search shows", () => {
  const box = new Inventory(20);
  for (const [slot, item] of [[0, WOOD], [1, STONE], [2, WOOD], [5, BERRY]] as const) {
    box.item[slot] = item;
    box.count[slot] = 3;
  }
  const { d, screen, sent } = menu(box);
  screen.text(KEY_BOX_SEARCH, "wood");
  d.build();
  expect(d.node(boxCell(1))).toBeNull();
  d.press(KEY_OPEN_TAKE_ALL).build();
  expect(moves(sent)).toEqual([[BOX_OPEN, 0, BOX_SELF, MOVE_AUTO, 0, WOOD], [BOX_OPEN, 2, BOX_SELF, MOVE_AUTO, 0, WOOD]]);
  screen.text(KEY_BOX_SEARCH, "");
  screen.bagQuery = "sto";
  d.build().press(KEY_STORE_ALL);
  expect(moves(sent).at(-1)).toEqual([BOX_SELF, 1, BOX_OPEN, MOVE_AUTO, 0, STONE]);
});

test("a move the server refuses goes back, and its cell shakes and says so", () => {
  const { d, sent, screen } = menu();
  d.drag(ownCell(0), ownCell(6)).build();
  expect(screen.pending.bag!.item[6]).toBe(WOOD);
  screen.result?.(sent.at(-1)!.seq, RESULT_DENIED, d.c);
  d.build();
  expect([screen.pending.bag!.item[0], screen.pending.bag!.item[6]]).toEqual([WOOD, 0]);
  d.now += 60;
  const shaking = d.build().node(ownCell(0))!.x;
  d.now += 600;
  expect(d.build().node(ownCell(0))!.x).not.toBe(shaking);
  expect(d.node(KEY_INV_INFO)!.text).toContain("refused");
});

test("a vault draws the columns in view and two each side, under 500 nodes, and the rest as it scrolls", () => {
  const vault = new Inventory(350);
  for (let i = 0; i < 350; i++) {
    vault.item[i] = [WOOD, STONE, ARROW][i % 3]!;
    vault.count[i] = 7;
  }
  const { d, s } = menu(vault);
  const own = s.inventory!;
  for (let i = 0; i < own.bag; i++) {
    own.item[i] = own.item[i] || STONE;
    own.count[i] = own.count[i] || 5;
  }
  own.version++;
  d.build();
  const drawn = (): number[] => {
    const slots: number[] = [];
    for (let i = 0; i < d.f.count; i++) if (d.f.nodes[i]!.key >= boxCell(0) && d.f.nodes[i]!.key <= boxCell(349) && (d.f.nodes[i]!.key - boxCell(0)) % 4 === 0) slots.push((d.f.nodes[i]!.key - boxCell(0)) / 4);
    return slots;
  };
  expect(drawn().length).toBeGreaterThan(40);
  expect(drawn().length).toBeLessThan(120);
  expect(d.f.count).toBeLessThanOrEqual(500);
  const shelf = d.f.shelves[0]!;
  shelf.scrollLeft = shelf.contentW - shelf.w;
  d.build();
  expect(drawn()).toContain(349);
  expect(drawn()).not.toContain(0);
  expect(d.f.count).toBeLessThanOrEqual(500);
  // Drawn again and again, it makes no new nodes.
  const made = d.f.nodes.length;
  for (let i = 0; i < 50; i++) d.build();
  expect(d.f.nodes.length).toBe(made);
});

test("with no box the stage shows ten gear slots and a summary; a creature's Details chip shows and hides its orders", () => {
  const { d, s } = menu();
  const own = s.inventory!;
  for (let k = 0; k < 5; k++) expect(d.node(ownCell(own.armor + k))?.interactive).toBe(true);
  for (let k = 0; k < 5; k++) expect(d.node(ownCell(own.wardrobe + k))?.interactive).toBe(true);
  expect(d.node(ownCell(own.armor + 1))!.label).toBe("Empty torso slot");
  expect(d.f.nodes.slice(0, d.f.count).some((n) => n.text === "Level 7")).toBe(true);
  s.open = { name: "Raptor", inventory: new Inventory(20), takeOnly: false, kind: 0 };
  s.subject = { taming: false, owned: true, level: 12, progress: 0, te: 0, torpor: 0, food: 0.8, id: 4, points: 0, stance: 1, following: false, wandering: false, saddled: false, breeds: false, mating: false, female: true, stage: 3, maturity: 1, mate: 0, wait: 0 };
  d.build();
  expect(d.node(KEY_OPEN_ORDER)?.text).toBe("Follow");
  d.press(KEY_DETAILS).build();
  expect(d.node(KEY_OPEN_ORDER)).toBeNull();
  d.press(KEY_DETAILS).build();
  expect(d.node(KEY_OPEN_ORDER)).not.toBeNull();
});

test("Place closes the menu and starts building the piece", () => {
  const { d, s, screen } = menu();
  const piece = id("piece_air_conditioner");
  s.inventory!.item[7] = piece;
  s.inventory!.count[7] = 1;
  s.inventory!.version++;
  d.build().hover(ownCell(7));
  d.key("KeyE");
  expect([d.building, screen.open]).toEqual([[piece], false]);
});
