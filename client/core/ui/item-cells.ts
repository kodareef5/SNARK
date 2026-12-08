// The item menu's cells (inventory.ts): a slot's plate, picture, count and wear bar; which slots a shelf shows under a
// search; and where a point falls among the drawn cells, by arithmetic over the shelves' rectangles and their scroll.

import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { BOX_OPEN, BOX_SELF } from "../../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, QUALITY_MUL, type Inventory } from "../../../shared/sim/items.ts";
import { itemLabel } from "./item-words.ts";
import { K_BAR, K_BUTTON, fitText, lineHeight, type UiFrame, type UiNode } from "./nodes.ts";
import { tile } from "./dock-visual.ts";
import { S_FOOD, S_HUD_CAPTION, S_HUD_COUNT, S_OXYGEN, S_SLOT, S_SLOT_HELD, S_SLOT_TEXT } from "./style.ts";

/** The menu's own keys start here; the cells of the bag and the box follow, four keys a slot. */
export const KEY_ITEM = 15_000_000;
export const KEY_OWN_CELL = 15_100_000;
export const KEY_BOX_CELL = 15_400_000;
export const ITEM_BAND = 700_000;
const CELL_KEYS = 4;
/** Room for a cell's keys in each half: 65,536 slots. */
const CELL_ROOM = 65536 * CELL_KEYS;

/** The plate of own slot `slot` (bag, hotbar, armour or wardrobe); +1 its picture, +2 its count, +3 its bar. */
export const ownCell = (slot: number): number => KEY_OWN_CELL + slot * CELL_KEYS;
/** The plate of the open box's slot `slot`. */
export const boxCell = (slot: number): number => KEY_BOX_CELL + slot * CELL_KEYS;

/** The box of the plate `key` names (BOX_SELF or BOX_OPEN), or -1 for a key that is no plate. */
export function cellBox(key: number): number {
  const own = key - KEY_OWN_CELL, box = key - KEY_BOX_CELL;
  if (own >= 0 && own < CELL_ROOM && own % CELL_KEYS === 0) return BOX_SELF;
  if (box >= 0 && box < CELL_ROOM && box % CELL_KEYS === 0) return BOX_OPEN;
  return -1;
}

/** The slot of the plate `key` names. Call after cellBox. */
export function cellSlot(key: number): number {
  return (key - (key >= KEY_BOX_CELL ? KEY_BOX_CELL : KEY_OWN_CELL)) / CELL_KEYS;
}

/** The share of wear left (durability, or a vessel's water) of a slot, or -1 where it has none to show. */
export function wearLeft(reg: Registry, inv: Inventory, slot: number): number {
  const item = inv.item[slot]!;
  if (item === 0 || (inv.flags[slot]! & FLAG_BLUEPRINT) !== 0) return -1;
  const holds = (reg.defs[item] as ItemDef | null)?.use?.holds?.water ?? 0;
  const most = holds || (reg.stack[item] === 1 ? Math.round(reg.uses[item]! * (QUALITY_MUL[inv.quality[slot]!] ?? 1)) : 0);
  return most > 0 ? Math.max(0, Math.min(1, inv.dur[slot]! / most)) : -1;
}

/** The share of freshness left of a slot's top item at `tick`, or -1 for one that does not spoil. */
export function freshLeft(reg: Registry, inv: Inventory, slot: number, tick: number): number {
  const at = inv.spoilAt[slot]!, span = reg.spoilTicks[inv.item[slot]!]! * inv.keep;
  if (at === 0 || span <= 0 || at === 0xffffffff) return -1;
  return Math.max(0, Math.min(1, (at - tick) / span));
}

/** What a cell shows in its corner: "BP" for a blueprint, the count of a stack, or the rounds in a weapon. */
export function cellCount(reg: Registry, inv: Inventory, slot: number): string {
  const item = inv.item[slot]!;
  if ((inv.flags[slot]! & FLAG_BLUEPRINT) !== 0) return "BP";
  if (inv.count[slot]! > 1) return countWords(inv.count[slot]!);
  return (reg.defs[item] as ItemDef | null)?.weapon?.ammo ? countWords(inv.loaded[slot]!) : "";
}

/** Counts as strings made once: a count is at most 65,535. */
const COUNTS: string[] = [];
export function countWords(n: number): string {
  return (COUNTS[n] ??= String(n));
}

/** How a cell is drawn this frame. */
export const LOOK_LIT = 1;
export const LOOK_DIM = 2;
export const LOOK_GHOST = 4;

/**
 * Slot `slot` of `inv` as the cell `key`, `s` across at `x`, `y`: the glass tile (its lit one when chosen or aimed at),
 * the item's picture, its count and its bar. `name` is what an empty slot says, if anything. Returns the plate.
 */
export function drawCell(f: UiFrame, key: number, x: number, y: number, s: number, reg: Registry, inv: Inventory, slot: number, look: number, tick: number, name: string): UiNode {
  const lit = (look & LOOK_LIT) !== 0, item = inv.item[slot]!;
  const rim = s * 0.92, o = (s - rim) / 2;
  const plate = tile(f, key, x + o, y + o, rim, rim, lit) ?? f.add(key, K_BUTTON, x, y, s, s, lit ? S_SLOT_HELD : S_SLOT);
  plate.interactive = true;
  plate.grab = true;
  plate.alpha = (look & LOOK_DIM) !== 0 ? 0.35 : 1;
  if (item === 0) {
    plate.label = name ? `Empty ${name} slot` : "Empty slot";
    if (name) f.text(key + 2, x + 3, y + (s - 15) / 2, s - 6, S_HUD_CAPTION, name).alpha = 0.7 * plate.alpha;
    return plate;
  }
  plate.label = itemLabel(reg, item);
  const ghost = (look & LOOK_GHOST) !== 0 ? 0.3 : plate.alpha;
  const inset = Math.round(s * 0.14);
  const count = cellCount(reg, inv, slot);
  // Without a picture the name stands in, at the top where a count sits under it.
  const pic = f.picture(key + 1, x + inset, y + inset, s - inset * 2, s - inset * 2, S_SLOT_TEXT, reg.ids[item]!)
    ?? f.text(key + 1, x + 3, count ? y + 4 : y + (s - lineHeight(S_SLOT_TEXT)) / 2, s - 6, S_SLOT_TEXT, fitText(plate.label, s - 6, S_SLOT_TEXT));
  pic.alpha = ghost;
  if (count) f.text(key + 2, x + 2, y + s - 19, s - 6, S_HUD_COUNT, count).alpha = ghost;
  // A bar shows wear once there is some, and freshness always.
  const wear = wearLeft(reg, inv, slot), fresh = wear < 0 ? freshLeft(reg, inv, slot, tick) : -1;
  if ((wear >= 0 && wear < 1) || fresh >= 0) {
    const bar = f.add(key + 3, K_BAR, x + inset, y + s - 5, s - inset * 2, 2, wear >= 0 ? S_OXYGEN : S_FOOD);
    bar.value = wear >= 0 ? wear : fresh;
    bar.alpha = ghost;
  }
  return plate;
}

/** Lower-case item names, made once per item, for the search. */
export class ItemNames {
  private reg: Registry | null = null;
  private names: (string | undefined)[] = [];

  of(reg: Registry, item: number): string {
    if (reg !== this.reg) {
      this.reg = reg;
      this.names = [];
    }
    return (this.names[item] ??= itemLabel(reg, item).toLowerCase());
  }
}

/**
 * Which slots a shelf shows: every slot from `from` to `end` with no search, else the filled ones whose name holds the
 * search, in slot order. Made again only when the search or the inventory changes.
 */
export class ShelfList {
  list = new Int32Array(64);
  count = 0;
  filtered = false;
  private query = "\0";
  private inv: Inventory | null = null;
  private stamp = -1;

  update(inv: Inventory, from: number, end: number, query: string, stamp: number, reg: Registry, names: ItemNames): void {
    if (inv === this.inv && stamp === this.stamp && query === this.query) return;
    this.inv = inv;
    this.stamp = stamp;
    this.query = query;
    const term = query.trim().toLowerCase();
    this.filtered = term !== "";
    if (this.list.length < end - from) this.list = new Int32Array(end - from);
    let n = 0;
    for (let s = from; s < end; s++) {
      const item = inv.item[s]!;
      if (!this.filtered || (item !== 0 && names.of(reg, item).includes(term))) this.list[n++] = s;
    }
    this.count = n;
  }

  /** Forgets what it was made from, so the next update makes it again. */
  reset(): void {
    this.inv = null;
    this.query = "\0";
  }
}

/** A shelf as drawn this frame, for hit tests: its box, its window and its cells' grid. `box` is -1 when none is drawn. */
export class ShelfArea {
  box = -1;
  /** Its index in UiFrame.shelves, whose scroll it reads. */
  index = -1;
  x = 0;
  y = 0;
  w = 0;
  h = 0;
  rows = 1;
  cols = 1;
  pitch = 56;
  cell = 52;
  /** The mouth: its name, search and buttons. A drop on it goes wherever the stack fits. */
  mx = 0;
  my = 0;
  mw = 0;
  mh = 0;
  readonly shown = new ShelfList();

  clear(): void {
    this.box = this.index = -1;
    this.mw = this.mh = 0;
  }

  /** The slot drawn at screen point `x`, `y` with the shelf scrolled `scroll`, or -2 past the last cell, or -1 off it. */
  slotAt(x: number, y: number, scroll: number): number {
    if (this.box < 0 || x < this.x || x >= this.x + this.w || y < this.y || y >= this.y + this.h) return -1;
    const col = Math.floor((x - this.x + scroll) / this.pitch), row = Math.floor((y - this.y) / this.pitch);
    const i = col * this.rows + Math.min(this.rows - 1, row);
    return i < this.shown.count ? this.shown.list[i]! : -2;
  }

  inMouth(x: number, y: number): boolean {
    return this.box >= 0 && x >= this.mx && x < this.mx + this.mw && y >= this.my && y < this.my + this.mh;
  }
}

/** Cells drawn outside the shelves (the hotbar's and the gear's), for hit tests: their boxes and slots. */
export class CellSpots {
  count = 0;
  readonly x = new Float32Array(24);
  readonly y = new Float32Array(24);
  readonly s = new Float32Array(24);
  readonly slot = new Int32Array(24);

  add(x: number, y: number, s: number, slot: number): void {
    if (this.count >= 24) return;
    const i = this.count++;
    this.x[i] = x;
    this.y[i] = y;
    this.s[i] = s;
    this.slot[i] = slot;
  }

  /** The own slot whose cell holds the point, or -1. */
  at(x: number, y: number): number {
    for (let i = 0; i < this.count; i++) if (x >= this.x[i]! && x < this.x[i]! + this.s[i]! && y >= this.y[i]! && y < this.y[i]! + this.s[i]!) return this.slot[i]!;
    return -1;
  }
}
