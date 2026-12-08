// The item menu: the bag and whatever box is open, each a shelf that scrolls sideways under a mouth that names it; over
// them a stage (the gear, a creature's details, a vehicle's service); under them a seam that says what the chosen stack
// is and acts on it, and the hotbar. Moves are drawn at once on shadows of the bag and the box (moves.ts), which the
// server's answers put right. A station's crafting keeps its own page (station-work.ts) and shows its storage here.

import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { BOX_OPEN, BOX_SELF, CMD_ATTACH, CMD_CLOSE, CMD_CRAFT_BLUEPRINT, CMD_DETACH, CMD_DROP, CMD_FEED, CMD_LOAD, CMD_REPAIR, CMD_UNLOAD, CMD_USE, MOVE_AUTO } from "../../../shared/net/protocol.ts";
import { joins } from "../../../shared/sim/item-moves.ts";
import { ARMOR_SLOTS, FLAG_BLUEPRINT, FLAG_ON, HOTBAR_SLOTS, QUALITY_MUL, QUALITY_NAMES, blueprintCost, fitsSlot, type Inventory } from "../../../shared/sim/items.ts";
import { ballInfo } from "../balls.ts";
import { takeInHand, useLabel } from "../hand.ts";
import { hotbarCell, hotbarLeft, hotbarTop } from "../hud/layout.ts";
import type { ClientSession } from "../session.ts";
import { inventoryDock } from "./bag-dock.ts";
import { ContainerVisit } from "./container-visit.ts";
import { line } from "./dock-visual.ts";
import { MOD_ALT, MOD_CTRL, MOD_SHIFT } from "./events.ts";
import { badge } from "./field-tray.ts";
import { CellSpots, ITEM_BAND, ItemNames, KEY_ITEM, LOOK_DIM, LOOK_GHOST, LOOK_LIT, ShelfArea, boxCell, cellBox, cellCount, cellSlot, countWords, drawCell, ownCell } from "./item-cells.ts";
import { CreatureStage, KEY_VEHICLE_SERVICE, VehicleStage } from "./item-stage.ts";
import { itemLabel, kilograms } from "./item-words.ts";
import { PendingMoves } from "./moves.ts";
import { K_BUTTON, K_INPUT, K_PANEL, fitText, lineHeight, textWidth, type UiFrame, type UiNode } from "./nodes.ts";
import { RAIL_BAND } from "./rail-band.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { shelf } from "./shelf-math.ts";
import { KEY_STATION_VIEW, StationPanel } from "./station.ts";
import { STATION_WORK_BANDS, StationWork } from "./station-work.ts";
import { S_BUTTON, S_HUD_COUNT, S_HUD_KEY, S_LABEL, S_PANEL, S_SLOT_TEXT, S_TITLE, S_WARNING_LEFT, addStyles } from "./style.ts";
import { Transfer } from "./transfer.ts";

export { itemLabel, waitWords } from "./item-words.ts";
export { KEY_OPEN_LEVEL, KEY_OPEN_MATE, KEY_OPEN_ORDER, KEY_OPEN_SHELL, KEY_OPEN_UNSADDLE, KEY_OPEN_WANDER, KEY_VEHICLE_FLIP, KEY_VEHICLE_PULL, KEY_VEHICLE_RECOVER, KEY_VEHICLE_REFUEL, KEY_VEHICLE_REPAIR, KEY_VEHICLE_SERVICE, shellOrderLabel } from "./item-stage.ts";
export { boxCell, ownCell } from "./item-cells.ts";

/** The bag's mouth and its name; the seam's line; the box's mouth and its name. */
export const KEY_INV_PANEL = 290;
export const KEY_INV_TITLE = 291;
export const KEY_INV_INFO = 292;
export const KEY_OPEN_PANEL = 293;
export const KEY_OPEN_TITLE = 294;
/** Everything the open box shows, into the bag. */
export const KEY_OPEN_TAKE_ALL = 2907;

const K = KEY_ITEM;
export const KEY_BAG_SEARCH = K + 3;
export const KEY_STORE_ALL = K + 4;
export const KEY_BOX_SEARCH = K + 7;
/** On a creature or a vehicle: its details on the stage, or none. */
export const KEY_DETAILS = K + 8;
const KEY_BAG_SLOTS = K + 1, KEY_BAG_WEIGHT = K + 2, KEY_BOX_SLOTS = K + 5, KEY_BOX_WEIGHT = K + 6, KEY_BAG_NONE = K + 10, KEY_BOX_NONE = K + 11;
const KEY_SEAM = K + 20, KEY_SEAM_PICTURE = K + 21, KEY_BOX_SHELF = K + 30, KEY_BAG_SHELF = K + 31;
/** The seam's buttons, by action (ACT_), for the chosen stack; each key's badge is its key + 500 and + 600. */
export const KEY_SEAM_ACT = K + 100;
/** The seam's second line of words, on a narrow touch screen with no buttons. */
export const KEY_SEAM_REST = K + 22;
export const ACT_USE = 0, ACT_MOVE = 1, ACT_HALF = 2, ACT_ONE = 3, ACT_HOTBAR = 4, ACT_DROP = 5, ACT_REPAIR = 6, ACT_UNLOAD = 7, ACT_DETACH = 8, ACT_MORE = 9;
/** By touch, what a drag carries: + 0 all, + 1 half, + 2 one. */
export const KEY_AMOUNT = K + 120;
/** The small menu: its panel, its rows from + 1, and the hotbar's digits from KEY_MENU_DIGIT. */
export const KEY_MENU = K + 1000;
export const KEY_MENU_DIGIT = K + 1020;
const KEY_BELT_DIGIT = K + 2100, KEY_BELT_HELD = K + 2120, KEY_GEAR_TITLE = K + 3000, KEY_SUMMARY = K + 3010, KEY_GHOST = K + 4000;

/** Milliseconds between two clicks or taps that send a stack across. */
const DOUBLE_MS = 350;
const SHAKE_MS = 320;
const ARMOR_NAMES: readonly string[] = ["head", "torso", "hands", "legs", "feet"];
/** The wardrobe beside the armour, row by row: hat, top, outer, bottom, shoes (WARDROBE_NAMES order is top, bottom, outer, shoes, hat). */
const CLOTHES_ROWS: readonly number[] = [4, 0, 2, 1, 3];
const CLOTHES_NAMES: readonly string[] = ["top", "bottom", "outer", "shoes", "hat"];
const ACT_WORDS: readonly string[] = ["Use", "Move", "Half", "One", "Hotbar", "Drop", "Repair", "Unload", "Detach", "More"];
const ACT_KEYS: readonly string[] = ["E", "T", "⇧T", "⌥T", "1–0", "Q", "", "", "", ""];
const AMOUNT_WORDS: readonly string[] = ["All", "Half", "1"];
const AMOUNT_LABELS: readonly string[] = ["A drag moves the stack", "A drag moves half", "A drag moves one"];
const DIGITS: readonly string[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
/** The search fields, in the interface face rather than the console's. */
const S_SEARCH = addStyles([{ fill: 0x0c2b45cc, ink: 0xffffff, font: 14, align: 0, shadow: false, sans: true }]);
/** Where a drag would land: nowhere, a slot, wherever the stack fits, or the ground. */
const T_NONE = 0, T_SLOT = 1, T_AUTO = 2, T_DROP = 3;

/** A kind's id as a name: "core:supply_capsule" reads "Supply capsule". */
function readable(id: string): string {
  const name = id.slice(id.indexOf(":") + 1).replaceAll("_", " ");
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : "Storage";
}

/** Whether the blueprint in `slot` can be made where it lies: by hand from the bag, at a station from the station's. */
export function craftable(reg: Registry, inv: Inventory, slot: number, inBag: boolean): boolean {
  const item = inv.item[slot]!, needs = reg.recipeOf[item], q = inv.quality[slot]!;
  if (!needs?.length || (reg.craftAt[item] === 0) !== inBag) return false;
  for (let k = 0; k + 1 < needs.length; k += 2) if (inv.total(needs[k]!) < blueprintCost(needs[k + 1]!, q)) return false;
  return true;
}

/** The open box's title: its name with a capital, a wreck named by its model, else its kind's name. */
export function boxTitle(reg: Registry, name: string, kind: number): string {
  if (name === "wreck") {
    const def = reg.defs[kind];
    const mesh = def?.type === "structure" ? def.mesh?.split(":").pop() : "";
    const model = mesh?.match(/^(.+?)_(?:abandoned|stripped|shell)(?:_|$)/)?.[1];
    return model ? "Abandoned " + model.replaceAll("_", " ") : "Wreck";
  }
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : readable(reg.ids[kind] ?? "");
}

/** The info line of a blueprint: its quality, what it makes, and what making one takes at that quality. */
export function blueprintInfo(reg: Registry, item: number, q: number): string {
  const needs = reg.recipeOf[item];
  const cost: string[] = [];
  for (let k = 0; needs && k + 1 < needs.length; k += 2) cost.push(`${blueprintCost(needs[k + 1]!, q)} ${itemLabel(reg, needs[k]!)}`);
  return `${QUALITY_NAMES[q] ?? ""} ${itemLabel(reg, item)} blueprint: ${cost.join(", ")}`;
}

/** What the seam says of the stack in `slot`: its name and count, then its weight, wear, spoiling, load and make. */
export function stackWords(reg: Registry, inv: Inventory, slot: number, tick: number, session: ClientSession | null, box: number): string {
  const item = inv.item[slot]!, spoil = inv.spoilAt[slot]!, q = inv.quality[slot]!;
  if ((inv.flags[slot]! & FLAG_BLUEPRINT) !== 0) return blueprintInfo(reg, item, q);
  // A soul ball says what it holds and the charge it has left (client/core/balls.ts).
  if (reg.ballFull[item] !== 0 || reg.ballEmpty[item] !== 0) return ballInfo(reg, item, session?.kept[box === BOX_OPEN ? 1 : 0]!.get(slot), spoil, tick);
  let info = `${itemLabel(reg, item)} ×${inv.count[slot]}  ${kilograms(reg.weight[item]! * inv.count[slot]!)} kg`;
  if (spoil > 0 && spoil !== 0xffffffff) info += `  spoils in ${Math.max(0, Math.ceil((spoil - tick) / 30))} s`;
  const uses = reg.uses[item]!;
  if (uses > 0 && reg.stack[item] === 1) {
    info = `${itemLabel(reg, item)}  ${inv.dur[slot]}/${Math.round(uses * (QUALITY_MUL[q] ?? 1))}  ${kilograms(reg.weight[item]!)} kg`;
    if (inv.ammo[slot] !== 0) info += `  ${inv.loaded[slot]} ${itemLabel(reg, inv.ammo[slot]!)}`;
    if (inv.attach[slot] !== 0) info += `  + ${itemLabel(reg, inv.attach[slot]!)}`;
  }
  // An edition and a dye are named by number until editions have names.
  const edition = inv.editionOf(slot), dye = inv.dyeOf(slot);
  if (edition !== 0) info += `  edition ${edition}`;
  if (dye !== 0) info += `  dyed ${dye & 0xff}/${(dye >>> 8) & 0xff}/${(dye >>> 16) & 0xff}`;
  // A vessel holds its water as its durability (server/use.ts).
  const holds = (reg.defs[item] as ItemDef | null)?.use?.holds;
  if (holds) info += `  water ${inv.dur[slot]}/${holds.water}`;
  if (q > 0) info = `${QUALITY_NAMES[q]} ${info}`;
  return info;
}

export class InventoryScreen implements Screen {
  readonly name = "inventory";
  readonly layer = "modal";
  readonly group = "bag";
  readonly hotkey = "KeyI";
  readonly dock = inventoryDock;
  readonly catchAll = true;
  readonly bands = [{ from: 270, count: 30 }, { from: KEY_STATION_VIEW, count: 1 }, { from: KEY_VEHICLE_SERVICE, count: KEY_OPEN_TAKE_ALL + 1 - KEY_VEHICLE_SERVICE }, ...STATION_WORK_BANDS, { from: KEY_ITEM, count: ITEM_BAND }];
  open = false;
  /** The last thing used was a finger: the menu lays out for touch. */
  touch = false;
  /** The app starts the world preview; the menu never makes a vehicle itself. */
  onDeploy: ((slot: number) => void) | null = null;
  /** Take all and Store all, while they are still asking for stacks. */
  readonly taking = new Transfer();
  /** Moves in flight, and the bag and box as they will be once they land. */
  readonly pending = new PendingMoves();
  /** The chosen stack, which the seam shows and acts on: its box and slot, `held` -1 for none. */
  heldBox = BOX_SELF;
  held = -1;
  /** The stack under the pointer. */
  hoverBox = BOX_SELF;
  hover = -1;
  /** The node the arrows have reached, 0 for none. */
  cursor = 0;
  /** A stack picked up by Enter: its box, slot and count (0 all). `carry` -1 for none. */
  carryBox = BOX_SELF;
  carry = -1;
  private carryCount = 0;
  /** What a finger's drag and Move carry: 0 the stack, 1 half, 2 one. */
  amount = 0;
  bagQuery = "";
  boxQuery = "";
  /** On a creature or a vehicle: its details shown, hidden, or (null) shown where they fit. */
  details: boolean | null = null;
  private editing = 0;
  private readonly visit: ContainerVisit;
  private readonly station = new StationPanel();
  private readonly work = new StationWork();
  private readonly creature = new CreatureStage();
  private readonly vehicle = new VehicleStage();
  private readonly names = new ItemNames();
  private readonly bagArea = new ShelfArea();
  private readonly boxArea = new ShelfArea();
  private readonly belt = new CellSpots();
  private readonly gear = new CellSpots();
  private at: ScreenCtx | null = null;
  private reg: Registry | null = null;
  private owner = -1;
  private now = 0;
  private detailsShown = false;
  private scrollReset = false;
  /** A press on a cell that has not yet lifted or let go. */
  private pressKey = 0;
  private pressBox = BOX_SELF;
  private pressSlot = -1;
  dragging = false;
  private dragBox = BOX_SELF;
  private dragSlot = -1;
  private dragCount = 0;
  private dragX = 0;
  private dragY = 0;
  private tKind = T_NONE;
  private tBox = BOX_SELF;
  private tSlot = -1;
  private tOk = false;
  private clickKey = 0;
  private clickAt = -1e9;
  private shakeBox = BOX_SELF;
  private shakeSlot = -1;
  private shakeAt = -1e9;
  private revertSeen = -1;
  /** A refusal the seam says for a moment. */
  private note = "";
  private noteAt = -1e9;
  /** The small menu: the stack it is for (`menuSlot` -1 for none), where it opened, and its rows by action. */
  private menuBox = BOX_SELF;
  menuSlot = -1;
  private menuX = 0;
  private menuY = 0;
  private readonly menuActs: number[] = [];
  /** Where the seam's Drop button is, a drag's target too. */
  private dropX = 0;
  private dropY = 0;
  private dropW = 0;
  private dropH = 0;
  /** Words cached until what they say changes. */
  private readonly infoKey = new Float64Array(7);
  private info = "";
  private bagWords = ["", ""];
  private boxWords = ["", ""];
  private summary = ["", "", ""];
  private wordsVersion = -1;
  private wordsWeight: [number, number] | null = null;
  private wordsLevel = -1;
  private readonly seamActs: number[] = [];
  /** The seam's line as last fitted to its room. */
  private saidWords = "";
  private saidRoom = -1;
  private saidFit = "";
  private saidSpill = -1;
  private saidRest = "";
  /** The open box's title, made again when its name or kind changes. */
  private titleName = "\0";
  private titleKind = -1;
  private title = "";

  /** Keeps the container and its close state if the screen arrived after the server opened it. */
  constructor(open = false, visit = new ContainerVisit()) {
    this.open = open;
    this.visit = visit;
  }

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.open = true;
  }

  hidesHud(): boolean {
    return this.open;
  }

  keyboard(): boolean {
    return this.editing !== 0;
  }

  typing(): boolean {
    return this.editing !== 0;
  }

  text(key: number, value: string): boolean {
    if (key === KEY_BAG_SEARCH) this.bagQuery = value;
    else if (key === KEY_BOX_SEARCH) this.boxQuery = value;
    else return false;
    return true;
  }

  result(seq: number, code: number, c: ScreenCtx): void {
    this.work.answer(seq, code);
    this.vehicle.result(seq, code);
    this.taking.result(seq, code, c.session?.tickClock ?? 0);
    this.pending.result(seq, code, this.now);
  }

  dismiss(c: ScreenCtx): void {
    if (this.menuSlot >= 0) this.menuSlot = -1;
    else this.close(c);
  }

  letGo(): void {
    this.dragging = false;
    this.pressKey = 0;
  }

  /** Also closes the open container. */
  close(c?: ScreenCtx): void {
    this.shut(c?.session ?? null);
  }

  /** Closes it, and closes the container the server has open. */
  shut(session: ClientSession | null): void {
    this.open = false;
    this.visit.dismiss();
    this.held = this.hover = this.carry = this.menuSlot = -1;
    this.cursor = this.editing = this.pressKey = 0;
    this.dragging = false;
    this.bagQuery = this.boxQuery = "";
    this.taking.stop();
    this.pending.clear();
    this.vehicle.reset();
    if (session?.open) session.command(CMD_CLOSE);
  }

  /** A container the server has just opened brings the screen up with it. True on the frame it does. */
  absorb(c: ScreenCtx): boolean {
    this.touch = c.inputDevice === 2;
    return this.opened(c.session);
  }

  private opened(session: ClientSession | null): boolean {
    const opened = this.visit.update(session?.open ?? null, this);
    if (opened) {
      if (this.heldBox === BOX_OPEN) this.held = -1;
      this.hover = this.carry = this.menuSlot = -1;
      this.boxQuery = "";
      this.details = null;
      this.scrollReset = true;
      this.vehicle.reset();
    }
    return opened;
  }

  /** The bag, or the open box, as the menu draws it: with the moves in flight applied. */
  private inv(which: number): Inventory | null {
    const s = this.at?.session;
    if (!s) return null;
    if (which === BOX_SELF) return this.pending.bag ?? s.inventory;
    const box = this.visit.visible(s.open);
    return box ? this.pending.box ?? box.inventory : null;
  }

  // ---- building ----

  build(f: UiFrame, c: ScreenCtx): void {
    this.at = c;
    this.owner = f.owner;
    this.now = c.hud?.hotbarNow ?? this.now;
    this.touch = c.inputDevice === 2;
    const s = c.session, reg = c.registry;
    this.opened(s);
    if (!this.open || !s?.inventory || !reg) return;
    this.reg = reg;
    const box = this.visit.visible(s.open);
    this.taking.update(s);
    if (box && s.station) {
      this.work.bind(box);
      if (!this.work.storage) {
        this.work.draw(f, s, reg, this.station.liveRows(s, reg), this.touch);
        return;
      }
    }
    this.pending.update(s, this.now);
    const own = this.pending.bag ?? s.inventory, other = box ? this.pending.box ?? box.inventory : null;
    this.settle(own, other);
    if (this.pending.revertedAt !== this.revertSeen && this.pending.revertedAt >= 0) {
      this.revertSeen = this.pending.revertedAt;
      this.shake(this.pending.revertBox, this.pending.revertSlot, "The server refused that move.");
    }
    f.dragging = this.dragging;
    this.lay(f, c, s, reg, own, other);
  }

  /** Lets go of a choice, a carry or a drag whose stack has gone. */
  private settle(own: Inventory, other: Inventory | null): void {
    const gone = (box: number, slot: number): boolean => {
      const inv = box === BOX_OPEN ? other : own;
      return !inv || slot >= inv.cap || inv.item[slot] === 0;
    };
    if (this.held >= 0 && gone(this.heldBox, this.held)) this.held = -1;
    if (this.carry >= 0 && gone(this.carryBox, this.carry)) this.carry = -1;
    if (this.menuSlot >= 0 && gone(this.menuBox, this.menuSlot)) this.menuSlot = -1;
    if (this.dragging && gone(this.dragBox, this.dragSlot)) this.dragging = false;
    if (this.hover >= 0 && this.hoverBox === BOX_OPEN && !other) this.hover = -1;
  }

  private lay(f: UiFrame, c: ScreenCtx, s: ClientSession, reg: Registry, own: Inventory, other: Inventory | null): void {
    const box = this.visit.visible(s.open);
    this.words(s, reg);
    const u = 1 / f.unit, touch = this.touch, narrow = f.width < 640;
    const ctl = touch ? Math.max(30, Math.ceil(44 * u)) : 26;
    const cell = touch ? Math.max(52, Math.ceil(44 * u)) : 52, pitch = cell + 4;
    // A wide window keeps the menu at eighteen columns, centred: more is hard to read and costs nodes.
    const mouthW = narrow ? 0 : touch ? 250 : 176, room0 = f.width - f.left - f.right - 16;
    const W = Math.min(room0, mouthW + 18 * pitch), L = f.left + 8 + Math.round((room0 - W) / 2);
    // The rail band is in CSS pixels; the rail draws there, and its close button.
    const top = f.top + RAIL_BAND / f.unit;

    // The hotbar, where play shows it; by touch a row big enough for a finger, or two on a phone held upright.
    const hasGear = own.hotbar >= 0;
    let bx = 0, by = 0, bc = 0, bstep = 0, bcols = 10;
    if (!touch) {
      bc = hotbarCell(f, HOTBAR_SLOTS);
      bx = hotbarLeft(f, HOTBAR_SLOTS);
      by = hotbarTop(f, HOTBAR_SLOTS);
      bstep = bc + 3;
    } else {
      bc = cell;
      bstep = pitch;
      bcols = narrow ? 5 : 10;
      bx = Math.round((f.width - (bcols * bstep - 4)) / 2);
      by = f.height - f.bottom - 8 - (HOTBAR_SLOTS / bcols) * bstep + 4;
    }
    const seamH = touch ? (narrow ? ctl * 2 + 12 : ctl + 8) : 34;
    const seamY = (hasGear ? by : f.height - f.bottom - 8) - 8 - seamH;

    // Rows: as many as are asked for, less where the window is short; the stage keeps what is left.
    const header = narrow ? lineHeight(S_LABEL) + ctl + 8 : 0;
    // A mouth beside one row still holds a line of words over its controls.
    const shelfH = (rows: number): number => header + Math.max(rows * pitch - 4, mouthW > 0 ? lineHeight(S_LABEL) + 2 + ctl : 0);
    const room = seamY - 8 - (top + 4);
    const want = touch ? (narrow ? 3 : 2) : 4;
    let boxRows = other ? want : 0, bagRows = !other && hasGear && !touch ? 3 : want;
    const stackH = (): number => (other ? shelfH(boxRows) + 12 : 0) + shelfH(bagRows);
    while (stackH() > room && (boxRows > 1 || bagRows > 1)) {
      if (boxRows > 1) boxRows--;
      else bagRows--;
    }
    const least = touch ? 96 : 104;
    // The stage: the gear with no box open, or an open creature's or vehicle's details where they fit or are asked for.
    let stageH = 0;
    if (other) this.vehicle.read(s, reg, own, this.now, W);
    else this.vehicle.active = false;
    const creature = other && s.subject && !this.vehicle.active ? s.subject : null;
    const detailed = !!creature || this.vehicle.active;
    this.detailsShown = false;
    if (detailed && this.details !== false) {
      const need = this.vehicle.active ? this.vehicle.height(W, ctl, least) : this.creature.height(creature!, W, ctl, least);
      const total = (rows: number): number => shelfH(rows) + 12 + shelfH(bagRows) + need + 12;
      // A vehicle's service is why its hold is open: it may take the box down to one row.
      const floor = this.details || this.vehicle.active ? 1 : Math.min(2, want);
      let rows = boxRows;
      while (rows > floor && total(rows) > room) rows--;
      if (total(rows) <= room || this.details) {
        boxRows = rows;
        stageH = Math.max(0, Math.min(need, room - stackH() - 12));
        this.detailsShown = stageH > 0;
      }
    }
    const gearTall = 5 * pitch - 4 + lineHeight(S_LABEL), gearWide = 2 * pitch - 4 + lineHeight(S_LABEL);
    if (!other && hasGear) {
      while (bagRows > 1 && stackH() + gearWide + 12 > room) bagRows--;
      stageH = room - stackH() - 12 >= gearTall ? gearTall : room - stackH() - 12 >= gearWide ? gearWide : 0;
    }

    // From the seam up: the bag, the box, then the stage in what is left under the rail.
    const bagY = seamY - 8 - shelfH(bagRows);
    const boxY = bagY - 12 - shelfH(boxRows);
    const stageY = top + 4;
    this.gear.count = this.belt.count = 0;
    if (stageH > 0) {
      const stageBottom = (other ? boxY : bagY) - 12;
      if (!other) this.drawGear(f, s, reg, own, L, stageY, W, stageBottom - stageY, pitch, cell);
      else if (this.vehicle.active) this.vehicle.draw(f, L, stageY, W, stageBottom - stageY, ctl, least);
      else if (creature) this.creature.draw(f, creature, L, stageY, W, ctl, least);
    }
    this.boxArea.clear();
    if (other && box && (box.name !== this.titleName || (box.kind ?? 0) !== this.titleKind)) {
      this.titleName = box.name;
      this.titleKind = box.kind ?? 0;
      this.title = boxTitle(reg, box.name, this.titleKind);
    }
    if (other && box) this.drawShelf(f, s, reg, BOX_OPEN, other, this.title, boxY, boxRows, L, W, mouthW, header, pitch, cell, ctl, detailed, !!s.station);
    this.drawShelf(f, s, reg, BOX_SELF, own, "Bag", bagY, bagRows, L, W, mouthW, header, pitch, cell, ctl, false, false);
    this.scrollReset = false;
    if (hasGear) this.drawBelt(f, s, reg, own, bx, by, bc, bstep, bcols);
    this.drawSeam(f, c, s, reg, L, seamY, W, seamH, ctl);
    if (this.menuSlot >= 0) this.drawMenu(f, reg, ctl);
    if (this.dragging) this.drawGhost(f, reg, cell);
  }

  /** How cell `slot` of `which` is drawn this frame: lit, dimmed for a drag it refuses, or faded while carried. */
  private look(which: number, slot: number, key: number): number {
    let look = 0;
    if ((this.held === slot && this.heldBox === which) || (this.hover === slot && this.hoverBox === which) || this.cursor === key) look |= LOOK_LIT;
    if (this.dragging) {
      if (this.dragBox === which && this.dragSlot === slot) look |= this.dragCount === 0 ? LOOK_GHOST : 0;
      else if (this.refuses(this.dragBox, this.dragSlot, which, slot)) look |= LOOK_DIM;
      if (this.tKind === T_SLOT && this.tBox === which && this.tSlot === slot && this.tOk) look |= LOOK_LIT;
    }
    if (this.carry === slot && this.carryBox === which) look |= LOOK_GHOST;
    return look;
  }

  /** A cell's sideways shake after a refused move, or 0. */
  private shift(which: number, slot: number): number {
    const t = this.now - this.shakeAt;
    return this.shakeSlot === slot && this.shakeBox === which && t >= 0 && t < SHAKE_MS ? Math.sin(t / 22) * 5 * (1 - t / SHAKE_MS) : 0;
  }

  private drawShelf(f: UiFrame, s: ClientSession, reg: Registry, which: number, inv: Inventory, name: string, y: number, rows: number, L: number, W: number, mouthW: number, header: number, pitch: number, cell: number, ctl: number, detailed: boolean, station: boolean): void {
    const area = which === BOX_OPEN ? this.boxArea : this.bagArea, own = which === BOX_SELF;
    const h = header + Math.max(rows * pitch - 4, mouthW > 0 ? lineHeight(S_LABEL) + 2 + ctl : 0);
    // Interactive, so a pointer that leaves the cells for the panel stops aiming at a stack.
    f.add(own ? KEY_INV_PANEL : KEY_OPEN_PANEL, K_PANEL, L - 4, y - 4, W + 8, h + 8, S_PANEL).interactive = true;
    // The mouth: to the left, or on a narrow window a header over the shelf.
    const mx = L, my = y, mw = mouthW > 0 ? mouthW - 8 : W, mh = mouthW > 0 ? h : header - 4;
    area.mx = mx;
    area.my = my;
    area.mw = mw;
    area.mh = mh;
    const words = own ? this.bagWords : this.boxWords;
    const lh = lineHeight(S_LABEL), th = lineHeight(S_TITLE);
    const button = which === BOX_OPEN || (!!this.visit.visible(s.open) && !s.open!.takeOnly);
    const chip = which === BOX_OPEN && (detailed || station);
    const stacked = mouthW > 0 && mh >= th + lh + ctl * 2 + 12;
    let ty = my;
    if (mouthW > 0 && mh >= th + ctl + 8) {
      f.text(own ? KEY_INV_TITLE : KEY_OPEN_TITLE, mx, ty, mw, S_TITLE, fitText(name, mw, S_TITLE));
      ty += th;
    } else if (mouthW === 0) {
      f.text(own ? KEY_INV_TITLE : KEY_OPEN_TITLE, mx, ty, mw * 0.5, S_LABEL, fitText(name, mw * 0.5, S_LABEL));
    } else {
      // A one-row mouth: the name and its slots, or the bag's weight, share a line over the search.
      f.text(own ? KEY_INV_TITLE : KEY_OPEN_TITLE, mx, ty, mw * 0.55, S_LABEL, fitText(name, mw * 0.55, S_LABEL));
      const over = own && !!s.carryWeight && s.carryWeight[0] > s.carryWeight[1];
      f.text(own ? KEY_BAG_WEIGHT : KEY_BOX_SLOTS, mx + mw * 0.55, ty, mw * 0.45, over ? S_WARNING_LEFT : S_LABEL, own ? words[1]! : words[0]!).label = own ? "Weight" : "Slots used";
      ty += lh + 2;
    }
    const wx = mouthW > 0 ? mx : mx + mw * 0.5;
    const ww = mouthW > 0 ? mw : mw * 0.5;
    if (mouthW === 0 || mh >= th + lh + ctl + 8) {
      const slots = f.text(own ? KEY_BAG_SLOTS : KEY_BOX_SLOTS, wx, ty, ww * 0.45, S_LABEL, words[0]!);
      slots.label = "Slots used";
      const over = own && !!s.carryWeight && s.carryWeight[0] > s.carryWeight[1];
      f.text(own ? KEY_BAG_WEIGHT : KEY_BOX_WEIGHT, wx + ww * 0.45, ty, ww * 0.55, over ? S_WARNING_LEFT : S_LABEL, words[1]!);
      ty += lh + 4;
    }
    // The search, then Take all or Store all and the chip; side by side where the mouth is short.
    const bw = button ? Math.min(this.touch ? 96 : 84, mw * 0.4) : 0, cw = chip ? Math.min(this.touch ? 84 : 64, mw * 0.3) : 0;
    const searchKey = own ? KEY_BAG_SEARCH : KEY_BOX_SEARCH;
    const sw = stacked ? mw : mw - bw - cw - (bw ? 4 : 0) - (cw ? 4 : 0);
    const search = f.add(searchKey, K_INPUT, mx, ty, sw, ctl, S_SEARCH);
    search.text = own ? this.bagQuery : this.boxQuery;
    search.label = own ? (this.touch ? "Search the bag" : "Search the bag  ( / )") : "Search the box";
    search.panelClass = "panel-search";
    search.interactive = true;
    search.focus = this.editing === searchKey;
    let rx = stacked ? mx : mx + sw + 4;
    if (stacked) ty += ctl + 4;
    if (button) {
      const b = f.add(own ? KEY_STORE_ALL : KEY_OPEN_TAKE_ALL, K_BUTTON, rx, ty, stacked ? (cw ? mw - cw - 4 : mw) : bw, ctl, S_BUTTON);
      b.text = own ? "Store all" : "Take all";
      // Off while the other side has no empty slot.
      const room = (this.inv(own ? BOX_OPEN : BOX_SELF)?.free() ?? -1) >= 0;
      b.label = !room ? (own ? "The box is full" : "The bag is full") : own ? "Store what the bag shows in the box" : "Take what the box shows";
      b.interactive = room;
      b.alpha = room ? 1 : 0.45;
      rx += b.w + 4;
    }
    if (chip) {
      const b = f.add(station ? KEY_STATION_VIEW : KEY_DETAILS, K_BUTTON, stacked ? mx + mw - cw : rx, ty, cw, ctl, S_BUTTON);
      b.text = station ? "Craft" : "Details";
      b.label = station ? "Back to crafting" : this.detailsShown ? "Hide the details" : "Show the details";
      b.interactive = true;
      if (!station && this.detailsShown) b.tint = 0x3d7a9a;
    }

    // The shelf: slots column by column; only the columns in view, and two each side, are drawn.
    const sx = mouthW > 0 ? L + mouthW : L, sy = y + header, sw2 = L + W - sx, sh = rows * pitch - 4;
    const from = 0, end = inv.bag;
    area.shown.update(inv, from, end, own ? this.bagQuery : this.boxQuery, this.pending.version * 4096 + inv.version, reg, this.names);
    const n = area.shown.count, cols = Math.max(1, Math.ceil(n / rows));
    const mark = shelf(f, own ? KEY_BAG_SHELF : KEY_BOX_SHELF, sx, sy, sw2, sh, cols * pitch - 4);
    area.box = mark > 0 ? which : -1;
    area.index = mark - 1;
    area.x = sx;
    area.y = sy;
    area.w = sw2;
    area.h = sh;
    area.rows = rows;
    area.cols = cols;
    area.pitch = pitch;
    area.cell = cell;
    if (mark === 0) return;
    const sh0 = f.shelves[mark - 1]!;
    if (this.scrollReset && !own) sh0.scrollTo = 0;
    this.autoScroll(area, sh0);
    const scroll = Math.max(0, Math.min(sh0.scrollLeft, cols * pitch - sw2));
    const c0 = Math.max(0, Math.floor(scroll / pitch) - 2), c1 = Math.min(cols, Math.ceil((scroll + sw2) / pitch) + 2);
    const tick = s.serverTick;
    f.onShelf = mark;
    for (let col = c0; col < c1; col++) {
      for (let r = 0; r < rows; r++) {
        const i = col * rows + r;
        if (i >= n) break;
        const slot = area.shown.list[i]!, key = own ? ownCell(slot) : boxCell(slot);
        drawCell(f, key, sx + col * pitch + this.shift(which, slot), sy + r * pitch, cell, reg, inv, slot, this.look(which, slot, key), tick, "");
      }
    }
    f.onShelf = 0;
    if (n === 0 && area.shown.filtered) f.text(own ? KEY_BAG_NONE : KEY_BOX_NONE, sx, sy + sh / 2 - 8, sw2, S_LABEL, "No stack matches the search.");
  }

  /** While a drag rests near a shelf's end, the shelf scrolls toward it. */
  private autoScroll(area: ShelfArea, sh: UiFrame["shelves"][number]): void {
    if (!this.dragging || this.dragY < area.y || this.dragY >= area.y + area.h) return;
    const edge = Math.min(40, area.w / 6);
    if (this.dragX < area.x + edge && sh.scrollLeft > 0) sh.scrollTo = Math.max(0, sh.scrollLeft - 12);
    else if (this.dragX > area.x + area.w - edge && sh.scrollLeft < sh.contentW - area.w) sh.scrollTo = sh.scrollLeft + 12;
  }

  /** The mouths' and the summary's words, made again when the bag, the box, the load or the level change. */
  private words(s: ClientSession, reg: Registry): void {
    const v = this.pending.version * 4096 + (s.inventory?.version ?? 0) + (s.open?.inventory.version ?? 0) * 7;
    if (v === this.wordsVersion && s.carryWeight === this.wordsWeight && s.progress.level === this.wordsLevel) return;
    this.wordsVersion = v;
    this.wordsWeight = s.carryWeight;
    this.wordsLevel = s.progress.level;
    const own = this.inv(BOX_SELF), box = this.inv(BOX_OPEN);
    if (own) {
      let used = 0;
      for (let i = 0; i < own.bag; i++) if (own.item[i] !== 0) used++;
      this.bagWords[0] = `${used}/${own.bag}`;
      const load = s.carryWeight;
      this.bagWords[1] = load ? `${kilograms(load[0])}/${kilograms(load[1])} kg` : `${kilograms(own.weight(reg))} kg`;
      let armour = 0;
      for (let i = 0; own.armor >= 0 && i < ARMOR_SLOTS; i++) {
        const item = own.item[own.armor + i]!, wear = (reg.defs[item] as ItemDef | null)?.wear;
        if (item !== 0 && wear) armour += wear.armor * (QUALITY_MUL[own.quality[own.armor + i]!] ?? 1);
      }
      this.summary[0] = `Level ${s.progress.level}`;
      this.summary[1] = `Weight ${this.bagWords[1]}`;
      this.summary[2] = `Armour ${Math.round(armour)}`;
    }
    if (box) {
      let used = 0;
      for (let i = 0; i < box.bag; i++) if (box.item[i] !== 0) used++;
      this.boxWords[0] = `${used}/${box.bag}`;
      this.boxWords[1] = `${kilograms(box.weight(reg))} kg`;
    }
  }

  /** The ten gear slots, armour beside clothes, and a summary beside them. */
  private drawGear(f: UiFrame, s: ClientSession, reg: Registry, own: Inventory, x: number, y: number, w: number, h: number, pitch: number, cell: number): void {
    const lh = lineHeight(S_LABEL), tall = h >= 5 * pitch - 4 + lh, tick = s.serverTick;
    f.text(KEY_GEAR_TITLE, x, y, tall ? pitch * 2 : pitch * 5, S_LABEL, tall ? "Armour · clothes" : "Armour, then clothes");
    const gy = y + lh;
    for (let i = 0; i < 10; i++) {
      const armour = i < ARMOR_SLOTS, k = armour ? i : CLOTHES_ROWS[i - ARMOR_SLOTS]!;
      const slot = armour ? own.armor + k : own.wardrobe + k, key = ownCell(slot);
      const col = tall ? (armour ? 0 : 1) : armour ? i : i - ARMOR_SLOTS, row = tall ? (armour ? i : i - ARMOR_SLOTS) : armour ? 0 : 1;
      const cx = x + col * pitch, cy = gy + row * pitch;
      drawCell(f, key, cx + this.shift(BOX_SELF, slot), cy, cell, reg, own, slot, this.look(BOX_SELF, slot, key), tick, armour ? ARMOR_NAMES[k]! : CLOTHES_NAMES[k]!);
      this.gear.add(cx, cy, cell, slot);
    }
    const sx = x + (tall ? 2 : 5) * pitch + 12;
    const over = !!s.carryWeight && s.carryWeight[0] > s.carryWeight[1];
    for (let i = 0; i < 3; i++) f.text(KEY_SUMMARY + i, sx, gy + i * (lh + 4), Math.max(0, w - (sx - x)), i === 1 && over ? S_WARNING_LEFT : S_LABEL, this.summary[i]!);
  }

  /** The hotbar, where play draws it: its cells take drops and start drags, and its digits show. */
  private drawBelt(f: UiFrame, s: ClientSession, reg: Registry, own: Inventory, x: number, y: number, c: number, step: number, cols: number): void {
    const tick = s.serverTick;
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const slot = own.hotbar + i, key = ownCell(slot);
      const cx = x + (i % cols) * step, cy = y + Math.floor(i / cols) * step;
      drawCell(f, key, cx + this.shift(BOX_SELF, slot), cy, c, reg, own, slot, this.look(BOX_SELF, slot, key), tick, "");
      f.text(KEY_BELT_DIGIT + i, cx + 4, cy + 2, 12, S_HUD_KEY, DIGITS[i]!).alpha = 0.8;
      if (s.held === i) line(f, KEY_BELT_HELD, cx + 4, cy + c - 3, c - 8, 2, 0xa6e3f4, 0.9);
      this.belt.add(cx, cy, c, slot);
    }
  }

  /** The stack the seam shows: the chosen one, else the one under the pointer or the arrows. Its box in `seamBox`. */
  private seamBox = BOX_SELF;
  private seamSlot(): number {
    if (this.carry >= 0) return (this.seamBox = this.carryBox), this.carry;
    if (this.held >= 0) return (this.seamBox = this.heldBox), this.held;
    return this.aimed();
  }

  /** The stack under the pointer, else under the arrows, its box in `seamBox`; -1 for none. */
  private aimed(): number {
    if (this.hover >= 0 && this.inv(this.hoverBox)?.item[this.hover]) return (this.seamBox = this.hoverBox), this.hover;
    const which = cellBox(this.cursor);
    if (which >= 0 && this.inv(which)?.item[cellSlot(this.cursor)]) return (this.seamBox = which), cellSlot(this.cursor);
    return -1;
  }

  private drawSeam(f: UiFrame, c: ScreenCtx, s: ClientSession, reg: Registry, L: number, y: number, W: number, h: number, ctl: number): void {
    const touch = this.touch, narrow = f.width < 640;
    f.add(KEY_SEAM, K_PANEL, L - 4, y, W + 8, h, S_PANEL).interactive = true;
    const slot = this.seamSlot(), which = this.seamBox, inv = slot >= 0 ? this.inv(which) : null;
    const chosen = slot >= 0 && (this.held >= 0 || this.carry >= 0);
    this.dropW = 0;
    // The acts: by touch big buttons, with the mouse buttons that show their keys.
    this.seamActs.length = 0;
    if (chosen && inv) {
      this.seamActs.push(ACT_USE, ACT_MOVE);
      // By touch Hotbar has its own button, unless Move already sends there.
      if (touch && this.acrossWord(which, slot, reg, inv) !== "To hotbar") this.seamActs.push(ACT_HOTBAR);
      else if (inv.count[slot]! > 1) this.seamActs.push(ACT_HALF);
      if (which === BOX_SELF) this.seamActs.push(ACT_DROP);
      if (touch) this.seamActs.push(ACT_MORE);
      else if (which === BOX_SELF) this.extraActs(reg, inv, slot, this.seamActs);
    }
    const amountW = touch ? 3 * Math.max(44, ctl) + 8 : 0;
    let bx = L + W;
    const rowY = touch && narrow ? y + ctl + 8 : y + (h - ctl) / 2;
    if (touch) {
      const aw = Math.max(44, ctl);
      for (let i = 0; i < 3; i++) {
        const b = f.add(KEY_AMOUNT + i, K_BUTTON, L + W - (3 - i) * (aw + 2) + 2, y + 4, aw, ctl, S_BUTTON);
        b.text = AMOUNT_WORDS[i]!;
        b.label = AMOUNT_LABELS[i]!;
        b.interactive = true;
        if (this.amount === i) b.tint = 0x3d7a9a;
      }
      if (!narrow) bx -= amountW;
    }
    const n = this.seamActs.length;
    const each = touch ? Math.min(110, ((narrow ? W : bx - L - 200) - 4 * (n - 1)) / Math.max(1, n)) : 0;
    let right = narrow && touch ? L + n * (each + 4) - 4 : bx;
    for (let k = n - 1; k >= 0; k--) {
      const act = this.seamActs[k]!;
      const word = this.actWord(act, which, slot, reg, inv!);
      const keyText = touch ? "" : ACT_KEYS[act]!;
      const kw = keyText ? Math.ceil(textWidth(keyText, S_HUD_KEY)) + 9 : 0;
      const w = touch ? each : Math.ceil(textWidth(word, S_BUTTON)) + 18 + kw * 2;
      const key = KEY_SEAM_ACT + act;
      const b = f.add(key, K_BUTTON, right - w, rowY, w, ctl, S_BUTTON);
      b.text = word;
      b.label = word;
      b.interactive = true;
      // A blueprint short of materials stays pressable, to say why.
      if (word === "Craft" && !craftable(reg, inv!, slot, which === BOX_SELF)) b.alpha = 0.45;
      if (keyText) badge(f, key, right - 4, rowY + (ctl - lineHeight(S_HUD_KEY)) / 2, keyText);
      if (act === ACT_DROP) {
        this.dropX = b.x;
        this.dropY = b.y;
        this.dropW = b.w;
        this.dropH = b.h;
      }
      right -= w + 4;
    }
    // The line: the stack's name and state, or what to do.
    const pictured = !!inv && slot >= 0 && !narrow, textX = L + (pictured ? h : 0);
    const textR = touch && narrow ? L + W - amountW - 4 : right - 4;
    if (pictured) f.picture(KEY_SEAM_PICTURE, L, y + 2, h - 4, h - 4, S_SLOT_TEXT, reg.ids[inv.item[slot]!]!);
    const lineY = touch && narrow ? y + 4 + (ctl - lineHeight(S_LABEL)) / 2 : y + (h - lineHeight(S_LABEL)) / 2;
    const say = this.seamWords(c, s, reg, inv, which, slot), room = Math.max(0, textR - textX);
    // On a narrow touch screen with no buttons, the words take two lines beside the amounts.
    const spill = touch && narrow && n === 0 ? room : 0;
    if (say !== this.saidWords || room !== this.saidRoom || spill !== this.saidSpill) {
      this.saidWords = say;
      this.saidRoom = room;
      this.saidSpill = spill;
      this.saidFit = fitText(say, room, S_LABEL);
      this.saidRest = "";
      if (spill > 0 && this.saidFit !== say) {
        let cut = 0;
        for (let i = say.indexOf(" "); i > 0 && textWidth(say.slice(0, i), S_LABEL) <= room; i = say.indexOf(" ", i + 1)) cut = i;
        if (cut > 0) {
          this.saidFit = say.slice(0, cut);
          this.saidRest = fitText(say.slice(cut + 1), spill, S_LABEL);
        }
      }
    }
    const look = this.now - this.noteAt < 2500 ? S_WARNING_LEFT : S_LABEL;
    const half = this.saidRest ? lineHeight(S_LABEL) / 2 : 0;
    const said = f.text(KEY_INV_INFO, textX, lineY - half, room, look, this.saidFit);
    said.label = say;
    if (this.saidRest) f.text(KEY_SEAM_REST, textX, lineY + half, room, look, this.saidRest);
  }

  /** Repair, Unload and Detach, where they apply to own slot `slot`. */
  private extraActs(reg: Registry, inv: Inventory, slot: number, out: number[]): void {
    const item = inv.item[slot]!;
    if (reg.uses[item]! > 0 && reg.stack[item] === 1 && (inv.flags[slot]! & FLAG_BLUEPRINT) === 0) out.push(ACT_REPAIR);
    if (inv.loaded[slot]! > 0) out.push(ACT_UNLOAD);
    if (inv.attach[slot] !== 0) out.push(ACT_DETACH);
  }

  /** The seam's words, cached while the stack, its state and the second stay the same. */
  private seamWords(c: ScreenCtx, s: ClientSession, reg: Registry, inv: Inventory | null, which: number, slot: number): string {
    if (this.now - this.noteAt < 2500) return this.note;
    if (this.carry >= 0) return "Carrying: arrows to a slot, then Enter to put it down. Escape lets go.";
    if (!inv || slot < 0) {
      if (this.touch) return "Tap a stack to choose it. Drag it up or down to move it, or swipe sideways to scroll.";
      return c.inputDevice === 1 ? "Choose a stack, then Move, Use or Drop it." : "Click a stack to choose it, drag to move it. Double-click sends it across. Right-click for more.";
    }
    const tick = s.serverTick, k = this.infoKey;
    if (k[0] !== which || k[1] !== slot || k[2] !== this.pending.version || k[3] !== inv.item[slot] || k[4] !== inv.count[slot] || k[5] !== inv.dur[slot] || k[6] !== Math.floor(tick / 30)) {
      k[0] = which;
      k[1] = slot;
      k[2] = this.pending.version;
      k[3] = inv.item[slot]!;
      k[4] = inv.count[slot]!;
      k[5] = inv.dur[slot]!;
      k[6] = Math.floor(tick / 30);
      this.info = stackWords(reg, inv, slot, tick, s, which);
    }
    return this.info;
  }

  /** What an act's button says for the stack in `slot` of `which`. */
  private actWord(act: number, which: number, slot: number, reg: Registry, inv: Inventory): string {
    if (act === ACT_USE) return this.useWord(which, slot, reg, inv);
    if (act === ACT_MOVE) return this.acrossWord(which, slot, reg, inv);
    return ACT_WORDS[act]!;
  }

  private useWord(which: number, slot: number, reg: Registry, inv: Inventory): string {
    if (which === BOX_SELF) return useLabel(reg, inv, slot);
    const item = inv.item[slot]!, s = this.at?.session;
    if ((inv.flags[slot]! & FLAG_BLUEPRINT) !== 0 && s?.station) return "Craft";
    if (s?.subject && reg.saddleFits[item]) return "Saddle";
    if (s?.subject && reg.doseTorpor[item]! > 0) return "Feed";
    return "Take";
  }

  /** Where Move sends the stack: into the bag, the box, onto the body or the hotbar. */
  private acrossWord(which: number, slot: number, reg: Registry, inv: Inventory): string {
    if (which === BOX_OPEN) return "Take";
    const box = this.at?.session ? this.visit.visible(this.at.session.open) : null;
    if (box && !box.takeOnly) return "Store";
    if (slot >= inv.bag) return "To bag";
    return this.wearSlot(reg, inv, slot) >= 0 ? "Wear" : "To hotbar";
  }

  /** The small menu: what the stack can do, each with its key. */
  private openMenu(which: number, slot: number, x: number, y: number): void {
    this.menuBox = which;
    this.menuSlot = slot;
    this.menuX = x;
    this.menuY = y;
  }

  private drawMenu(f: UiFrame, reg: Registry, ctl: number): void {
    const inv = this.inv(this.menuBox), slot = this.menuSlot;
    if (!inv || !inv.item[slot]) return;
    const acts = this.menuActs;
    acts.length = 0;
    acts.push(ACT_USE, ACT_MOVE);
    if (inv.count[slot]! > 1) acts.push(ACT_HALF, ACT_ONE);
    if (this.menuBox === BOX_SELF) {
      acts.push(ACT_DROP);
      this.extraActs(reg, inv, slot, acts);
    }
    const touch = this.touch, rh = touch ? ctl : 24, w = touch ? 5 * 46 + 8 : 198, digitRows = touch ? 2 : 1, per = 10 / digitRows;
    const dw = (w - 8 - 2 * (per - 1)) / per, h = (acts.length + digitRows) * (rh + 2) + 8 + lineHeight(S_HUD_KEY);
    const x = Math.max(f.left + 4, Math.min(f.width - f.right - w - 4, this.menuX));
    const y = Math.max(f.top + RAIL_BAND / f.unit, Math.min(f.height - f.bottom - h - 4, this.menuY));
    f.add(KEY_MENU, K_PANEL, x, y, w, h, S_PANEL);
    let ry = y + 4;
    for (let i = 0; i < acts.length; i++) {
      const act = acts[i]!, key = KEY_MENU + 1 + i, word = this.actWord(act, this.menuBox, slot, reg, inv);
      const b = f.add(key, K_BUTTON, x + 4, ry, w - 8, rh, S_BUTTON);
      b.text = word;
      b.label = word;
      b.interactive = true;
      if (word === "Craft" && !craftable(reg, inv, slot, this.menuBox === BOX_SELF)) b.alpha = 0.45;
      if (!touch && ACT_KEYS[act]) badge(f, key, x + w - 8, ry + (rh - lineHeight(S_HUD_KEY)) / 2, ACT_KEYS[act]!);
      ry += rh + 2;
    }
    f.text(KEY_MENU + 40, x + 6, ry, w - 12, S_HUD_KEY, touch ? "To hotbar slot" : "To hotbar slot (1–0)");
    ry += lineHeight(S_HUD_KEY);
    for (let d = 0; d < 10; d++) {
      const b = f.add(KEY_MENU_DIGIT + d, K_BUTTON, x + 4 + (d % per) * (dw + 2), ry + Math.floor(d / per) * (rh + 2), dw, rh, S_BUTTON);
      b.text = DIGITS[d]!;
      b.label = `To hotbar slot ${DIGITS[d]}`;
      b.interactive = true;
    }
  }

  private drawGhost(f: UiFrame, reg: Registry, cell: number): void {
    const inv = this.inv(this.dragBox);
    if (!inv) return;
    const item = inv.item[this.dragSlot]!, s = cell * 0.8, x = this.dragX - s / 2, y = this.dragY - s / 2;
    const pic = f.picture(KEY_GHOST, x, y, s, s, S_SLOT_TEXT, reg.ids[item]!) ?? f.text(KEY_GHOST, x, y + s / 2 - 8, s, S_SLOT_TEXT, fitText(itemLabel(reg, item), s, S_SLOT_TEXT));
    pic.alpha = this.tKind === T_NONE || this.tOk ? 0.9 : 0.45;
    const count = this.dragCount ? countWords(this.dragCount) : cellCount(reg, inv, this.dragSlot);
    if (count) f.text(KEY_GHOST + 1, x, y + s - 14, s, S_HUD_COUNT, count);
  }

  // ---- pointer ----

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    this.at = c;
    const s = c.session, reg = c.registry ?? this.reg;
    if (!s || !reg || !this.open) return false;
    const box = this.visit.visible(s.open);
    if (box && s.station) {
      if (kind === 0 && key === KEY_STATION_VIEW) {
        this.work.storage = false;
        this.letGo();
        return true;
      }
      if (!this.work.storage) {
        if (kind === 0) this.work.click(key, s, reg, this.taking, () => this.station.rows(s, reg));
        return true;
      }
    }
    if (kind === 2) return this.moved(key, x, y);
    if (kind === 4) return this.lift(key, x, y, c);
    if (kind === 3) {
      this.letGo();
      return true;
    }
    if (kind === 1) return this.release(key, x, y, button, c);
    return this.down(key, x, y, button, c, s);
  }

  private moved(key: number, x: number, y: number): boolean {
    if (this.dragging) {
      this.dragX = x;
      this.dragY = y;
      this.aim(x, y);
      return true;
    }
    const which = cellBox(key);
    if (which >= 0) {
      this.hoverBox = which;
      this.hover = cellSlot(key);
    } else this.hover = -1;
    return true;
  }

  private down(key: number, x: number, y: number, button: number, c: ScreenCtx, s: ClientSession): boolean {
    if (this.editing && key !== this.editing) this.editing = 0;
    const which = cellBox(key);
    const inMenu = key >= KEY_MENU && key < KEY_MENU + 100;
    if (this.menuSlot >= 0 && !inMenu) {
      this.menuSlot = -1;
      if (which < 0) return true;
    }
    if (which >= 0) {
      const slot = cellSlot(key), inv = this.inv(which);
      this.pressKey = 0;
      if (button === 2 || (c.mods & MOD_CTRL) !== 0) {
        if (inv?.item[slot]) this.openMenu(which, slot, x, y);
        return true;
      }
      if (button !== 0) return true;
      this.pressKey = key;
      this.pressBox = which;
      this.pressSlot = slot;
      return true;
    }
    this.pressKey = 0;
    if (key === KEY_BAG_SEARCH || key === KEY_BOX_SEARCH) {
      this.editing = key;
      c.focusTo(key);
    } else if (key === KEY_STORE_ALL) this.taking.begin(s, BOX_SELF, this.bagArea.shown.list, this.bagArea.shown.count);
    else if (key === KEY_OPEN_TAKE_ALL) this.taking.begin(s, BOX_OPEN, this.boxArea.shown.list, this.boxArea.shown.count);
    else if (key === KEY_DETAILS) this.details = !this.detailsShown;
    else if (key >= KEY_AMOUNT && key < KEY_AMOUNT + 3) this.amount = key - KEY_AMOUNT;
    else if (key >= KEY_SEAM_ACT && key < KEY_SEAM_ACT + 10) {
      const slot = this.seamSlot();
      if (slot >= 0) this.act(key - KEY_SEAM_ACT, this.seamBox, slot, x, y);
    } else if (inMenu) {
      const box = this.menuBox, slot = this.menuSlot, i = key - KEY_MENU - 1;
      this.menuSlot = -1;
      if (slot < 0) return true;
      if (key >= KEY_MENU_DIGIT && key < KEY_MENU_DIGIT + 10) this.toHotbar(box, slot, key - KEY_MENU_DIGIT, 0);
      else if (i >= 0 && i < this.menuActs.length) this.act(this.menuActs[i]!, box, slot, x, y);
    } else if (!this.creature.press(key, s)) this.vehicle.press(key, s);
    return true;
  }

  private release(key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    if (this.dragging) {
      this.dropAt(x, y);
      return true;
    }
    const pk = this.pressKey;
    this.pressKey = 0;
    if (pk === 0 || pk !== key || button !== 0) return true;
    const which = this.pressBox, slot = this.pressSlot, inv = this.inv(which);
    if (this.carry >= 0) {
      this.move(this.carryBox, this.carry, which, slot, this.carryCount);
      this.carry = -1;
      return true;
    }
    if (!inv || inv.item[slot] === 0) {
      this.held = -1;
      this.clickKey = 0;
      return true;
    }
    const twice = key === this.clickKey && this.now - this.clickAt < DOUBLE_MS;
    if ((c.mods & MOD_SHIFT) !== 0 || twice) {
      this.clickKey = 0;
      this.across(which, slot, this.touch ? this.share(which, slot, this.amount) : 0);
      return true;
    }
    this.heldBox = which;
    this.held = slot;
    this.clickKey = key;
    this.clickAt = this.now;
    return true;
  }

  private lift(key: number, x: number, y: number, c: ScreenCtx): boolean {
    if (this.pressKey !== key) return true;
    const which = this.pressBox, slot = this.pressSlot, inv = this.inv(which);
    this.pressKey = 0;
    if (!inv || inv.item[slot] === 0) return true;
    const mods = c.mods, amount = this.touch || c.finger > 0 ? this.amount : (mods & MOD_SHIFT) !== 0 ? 1 : (mods & MOD_ALT) !== 0 ? 2 : 0;
    this.dragging = true;
    this.dragBox = which;
    this.dragSlot = slot;
    this.dragCount = this.share(which, slot, amount);
    this.dragX = x;
    this.dragY = y;
    this.menuSlot = this.carry = -1;
    this.aim(x, y);
    return true;
  }

  /** The count `amount` (0 all, 1 half, 2 one) takes of a stack: 0 for all of it. */
  private share(which: number, slot: number, amount: number): number {
    const n = this.inv(which)?.count[slot] ?? 0;
    return amount === 0 || n <= 1 ? 0 : amount === 1 ? Math.max(1, n >> 1) : 1;
  }

  /** Where a drag at `x`, `y` would land, and whether the stack may go there. */
  private aim(x: number, y: number): void {
    this.tKind = T_NONE;
    this.tSlot = -1;
    const f = this.at?.frame;
    for (const area of [this.boxArea, this.bagArea]) {
      if (area.box < 0) continue;
      if (area.inMouth(x, y)) {
        this.tKind = T_AUTO;
        this.tBox = area.box;
        break;
      }
      const slot = area.slotAt(x, y, f?.shelves[area.index]?.scrollLeft ?? 0);
      if (slot === -1) continue;
      this.tBox = area.box;
      this.tKind = slot === -2 ? T_AUTO : T_SLOT;
      this.tSlot = slot === -2 ? MOVE_AUTO : slot;
      break;
    }
    if (this.tKind === T_NONE) {
      const at = this.belt.at(x, y) >= 0 ? this.belt.at(x, y) : this.gear.at(x, y);
      if (at >= 0) {
        this.tKind = T_SLOT;
        this.tBox = BOX_SELF;
        this.tSlot = at;
      } else if (this.dropW > 0 && x >= this.dropX && x < this.dropX + this.dropW && y >= this.dropY && y < this.dropY + this.dropH) this.tKind = T_DROP;
    }
    if (this.tKind === T_AUTO) this.tSlot = MOVE_AUTO;
    this.tOk = this.tKind === T_DROP ? this.dragBox === BOX_SELF : this.tKind !== T_NONE && !this.refuses(this.dragBox, this.dragSlot, this.tBox, this.tSlot);
  }

  private dropAt(x: number, y: number): void {
    this.aim(x, y);
    this.dragging = false;
    this.pressKey = 0;
    if (this.tKind === T_NONE) return;
    if (this.tKind === T_DROP) this.drop(this.dragBox, this.dragSlot, this.dragCount);
    else if (!(this.tKind === T_SLOT && this.tBox === this.dragBox && this.tSlot === this.dragSlot)) this.move(this.dragBox, this.dragSlot, this.tBox, this.tSlot, this.dragCount);
    this.tKind = T_NONE;
  }

  // ---- keys ----

  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    this.at = c;
    if (code === "AltLeft" || code === "AltRight") this.alt = down;
    if (!this.open) return false;
    if (this.editing) {
      if (code !== "Escape" && code !== "Enter" && code !== "NumpadEnter") return false;
      if (down) this.editing = 0;
      return true;
    }
    const s = c.session;
    if (!s || (s.station && this.visit.visible(s.open) && !this.work.storage)) return false;
    if (code === "Escape") {
      if (!down) return false;
      if (this.menuSlot >= 0) this.menuSlot = -1;
      else if (this.dragging) this.letGo();
      else if (this.carry >= 0) this.carry = -1;
      else return false;
      return true;
    }
    if (code.startsWith("Arrow")) {
      if (down) this.nav(code === "ArrowLeft" ? -1 : code === "ArrowRight" ? 1 : 0, code === "ArrowUp" ? -1 : code === "ArrowDown" ? 1 : 0, c.frame);
      return true;
    }
    if (code === "Slash") {
      if (down && !repeat) {
        this.editing = KEY_BAG_SEARCH;
        c.focusTo(KEY_BAG_SEARCH);
      }
      return true;
    }
    if (code === "Enter" || code === "NumpadEnter" || code === "Space") return this.enter(down && !repeat, c);
    const digit = code.startsWith("Digit") ? (Number(code.slice(5)) + 9) % 10 : -1;
    if (code !== "KeyE" && code !== "KeyT" && code !== "KeyQ" && digit < 0) return false;
    let slot = this.aimed();
    if (slot < 0 && this.held >= 0) {
      slot = this.held;
      this.seamBox = this.heldBox;
    }
    if (slot < 0) return false;
    const which = this.seamBox;
    if (!down || repeat) return true;
    if (code === "KeyE") this.act(ACT_USE, which, slot, 0, 0);
    else if (code === "KeyT") this.across(which, slot, this.share(which, slot, c.shift ? 1 : this.altHeld(c) ? 2 : 0));
    else if (code === "KeyQ") this.drop(which, slot, 0);
    else this.toHotbar(which, slot, digit, 0);
    return true;
  }

  /** Alt or Option is held: the key rows do not say, so the last key event's state is kept. */
  private alt = false;
  private altHeld(c: ScreenCtx): boolean {
    return this.alt || (c.mods & MOD_ALT) !== 0;
  }

  /** Enter or Space on what the arrows reached: a cell picks up or puts down, anything else is pressed. */
  private enter(now: boolean, c: ScreenCtx): boolean {
    const n = this.cursor ? c.frame.find(this.cursor) : null;
    if (!n) return false;
    if (!now) return true;
    const which = cellBox(n.key);
    if (which < 0) {
      this.pointer(0, n.key, n.x + n.w / 2, n.y + n.h / 2, 0, c);
      return true;
    }
    const slot = cellSlot(n.key), inv = this.inv(which);
    if (this.carry >= 0) {
      if (!(this.carryBox === which && this.carry === slot)) this.move(this.carryBox, this.carry, which, slot, this.carryCount);
      this.carry = -1;
    } else if (inv?.item[slot]) {
      this.carryBox = which;
      this.carry = slot;
      this.carryCount = this.share(which, slot, c.shift ? 1 : 0);
    }
    return true;
  }

  /** The arrows: the nearest of the menu's controls that way, and a shelf scrolled to show it. */
  private nav(dx: number, dy: number, f: UiFrame): void {
    this.hover = -1;
    const from = this.cursor ? f.find(this.cursor) : null;
    if (!from) {
      const first = this.bagArea.shown.count > 0 ? ownCell(this.bagArea.shown.list[0]!) : 0;
      this.cursor = first;
      return;
    }
    const fx = this.centre(f, from, true), fy = from.y + from.h / 2;
    let best = 0, score = Infinity;
    for (let i = 0; i < f.count; i++) {
      const n = f.nodes[i]!;
      if (n.owner !== this.owner || !n.interactive || n.inPlay || n.kind === K_PANEL || n.key === from.key) continue;
      const ddx = this.centre(f, n, true) - fx, ddy = n.y + n.h / 2 - fy;
      const along = dx !== 0 ? ddx * dx : ddy * dy, aside = dx !== 0 ? Math.abs(ddy) : Math.abs(ddx);
      if (along <= 2) continue;
      const v = along + aside * 3;
      if (v < score) {
        score = v;
        best = n.key;
      }
    }
    if (!best) return;
    this.cursor = best;
    const n = f.find(best)!;
    if (n.kind !== K_INPUT && cellBox(best) < 0) this.at?.focusTo(best);
    if (n.shelf > 0) {
      const sh = f.shelves[n.shelf - 1]!, at = n.x - sh.x;
      if (at < sh.scrollLeft) sh.scrollTo = Math.max(0, at - 4);
      else if (at + n.w > sh.scrollLeft + sh.w) sh.scrollTo = at + n.w - sh.w + 4;
    }
  }

  /** A node's centre across the screen, its shelf's scroll taken off. */
  private centre(f: UiFrame, n: UiNode, scrolled: boolean): number {
    return n.x + n.w / 2 - (scrolled && n.shelf > 0 ? f.shelves[n.shelf - 1]!.scrollLeft : 0);
  }

  // ---- acts ----

  private act(act: number, which: number, slot: number, x: number, y: number): void {
    const s = this.at?.session, reg = this.reg, inv = this.inv(which);
    if (!s || !reg || !inv || !inv.item[slot]) return;
    if (act === ACT_USE) this.use(which, slot);
    else if (act === ACT_MOVE) this.across(which, slot, this.touch ? this.share(which, slot, this.amount) : 0);
    else if (act === ACT_HALF) this.across(which, slot, this.share(which, slot, 1));
    else if (act === ACT_ONE) this.across(which, slot, this.share(which, slot, 2));
    else if (act === ACT_HOTBAR) this.toHotbar(which, slot, -1, this.touch ? this.share(which, slot, this.amount) : 0);
    else if (act === ACT_DROP) this.drop(which, slot, this.touch ? this.share(which, slot, this.amount) : 0);
    else if (act === ACT_MORE) this.openMenu(which, slot, x - 120, y - 300);
    else if (which === BOX_SELF && (act === ACT_REPAIR || act === ACT_UNLOAD || act === ACT_DETACH)) {
      const op = act === ACT_REPAIR ? CMD_REPAIR : act === ACT_UNLOAD ? CMD_UNLOAD : CMD_DETACH;
      s.command(op, (w) => w.varint(slot));
    }
  }

  /** Uses the stack as its button says (useLabel); in a creature's box a dose is fed and a saddle put on. */
  private use(which: number, slot: number): void {
    const s = this.at?.session, reg = this.reg, inv = this.inv(which);
    if (!s || !reg || !inv) return;
    const item = inv.item[slot]!;
    if (which === BOX_OPEN) {
      // A blueprint in a station makes its item there.
      if ((inv.flags[slot]! & FLAG_BLUEPRINT) !== 0 && s.station) this.craft(which, slot);
      else if (s.subject && (reg.doseTorpor[item]! > 0 || reg.saddleFits[item] !== 0)) s.command(CMD_FEED, (w) => (w.varint(slot), w.u16(item)));
      else this.across(which, slot, 0);
      return;
    }
    const does = useLabel(reg, inv, slot);
    if (does === "Assemble") {
      this.onDeploy?.(slot);
      if (this.onDeploy) this.shut(s);
    } else if (does === "Place") {
      this.at?.startBuilding(item);
      this.shut(s);
    } else if (does === "Hold") takeInHand(s, reg, which, slot);
    else if (does === "Craft") this.craft(which, slot);
    else s.command(CMD_USE, (w) => (w.varint(slot), w.u16(item)));
  }

  /** Makes one from the blueprint in `slot`, or says why it cannot. */
  private craft(which: number, slot: number): void {
    const s = this.at?.session, reg = this.reg, inv = this.inv(which);
    if (!s || !reg || !inv) return;
    if (craftable(reg, inv, slot, which === BOX_SELF)) s.command(CMD_CRAFT_BLUEPRINT, (w) => (w.bits(which, 1), w.varint(slot), w.u8(1)));
    else {
      const byHand = reg.craftAt[inv.item[slot]!] === 0;
      this.shake(which, slot, byHand !== (which === BOX_SELF) ? (byHand ? "That is made by hand, from the bag." : "That is made at a station.") : "Not enough materials.");
    }
  }

  /** The gear slot a stack in the bag is worn in, or -1. */
  private wearSlot(reg: Registry, inv: Inventory, slot: number): number {
    const item = inv.item[slot]!;
    if (inv.armor < 0 || (inv.flags[slot]! & FLAG_BLUEPRINT) !== 0) return -1;
    if (reg.wearSlot[item]! >= 0) return inv.armor + reg.wearSlot[item]!;
    if ((reg.garmentSlot?.[item] ?? -1) >= 0) return inv.wardrobe + reg.garmentSlot[item]!;
    return -1;
  }

  /** Sends a stack across: between the bag and the open box, else onto the body or the hotbar, and from those to the bag. */
  private across(which: number, slot: number, count: number): void {
    const s = this.at?.session, reg = this.reg, inv = this.inv(which);
    if (!s || !reg || !inv) return;
    const box = this.visit.visible(s.open);
    if (which === BOX_OPEN) this.move(BOX_OPEN, slot, BOX_SELF, MOVE_AUTO, count);
    else if (box && !box.takeOnly) this.move(BOX_SELF, slot, BOX_OPEN, MOVE_AUTO, count);
    else if (slot >= inv.bag) this.move(BOX_SELF, slot, BOX_SELF, MOVE_AUTO, count);
    else if (this.wearSlot(reg, inv, slot) >= 0) this.move(BOX_SELF, slot, BOX_SELF, this.wearSlot(reg, inv, slot), 0);
    else this.toHotbar(which, slot, -1, count);
  }

  /** Puts a stack on hotbar slot `d`, or with -1 onto its like there or the first empty one. */
  private toHotbar(which: number, slot: number, d: number, count: number): void {
    const own = this.inv(BOX_SELF), from = this.inv(which), reg = this.reg;
    if (!own || !from || !reg || own.hotbar < 0) return;
    let to = d >= 0 ? own.hotbar + d : -1;
    for (let i = 0; to < 0 && i < HOTBAR_SLOTS; i++) if (joins(from, slot, own, own.hotbar + i, reg) && !(which === BOX_SELF && own.hotbar + i === slot)) to = own.hotbar + i;
    for (let i = 0; to < 0 && i < HOTBAR_SLOTS; i++) if (own.item[own.hotbar + i] === 0) to = own.hotbar + i;
    if (to < 0) return this.shake(which, slot, "The hotbar is full.");
    if (which === BOX_SELF && to === slot) return;
    this.move(which, slot, BOX_SELF, to, count);
  }

  private drop(which: number, slot: number, count: number): void {
    const s = this.at?.session, inv = this.inv(which);
    if (!s || !inv || !inv.item[slot]) return;
    if (which !== BOX_SELF) return this.shake(which, slot, "Take it into the bag to drop it.");
    const item = inv.item[slot]!;
    s.command(CMD_DROP, (w) => (w.varint(slot), w.u16(count), w.u16(item)));
  }

  /**
   * Moves `count` (0 all) of a stack to a slot or to MOVE_AUTO. A round or a part put on a weapon that takes it loads or
   * fits it. Out of a box only taken from, a stack put on one it does not join goes wherever it fits.
   */
  private move(fromBox: number, from: number, toBox: number, to: number, count: number): boolean {
    const s = this.at?.session, reg = this.reg, a = this.inv(fromBox), b = this.inv(toBox);
    if (!s || !reg || !a || !b || !a.item[from]) return false;
    if (fromBox === toBox && from === to) return false;
    const box = this.visit.visible(s.open);
    if (toBox === BOX_OPEN && fromBox !== BOX_OPEN && box?.takeOnly) {
      this.shake(fromBox, from, "Nothing goes into this box.");
      return false;
    }
    if (to !== MOVE_AUTO && this.refuses(fromBox, from, toBox, to)) {
      this.shake(fromBox, from, "That slot does not take it.");
      return false;
    }
    const item = a.item[from]!;
    const weapon = fromBox === BOX_SELF && toBox === BOX_SELF && to !== MOVE_AUTO ? (reg.defs[b.item[to]!] as ItemDef | null)?.weapon : undefined;
    const what = reg.ids[item] ?? "";
    if (weapon?.ammo?.includes(what)) {
      s.command(CMD_LOAD, (w) => (w.varint(to), w.u16(item)));
      return true;
    }
    if (weapon?.fits?.includes(what)) {
      s.command(CMD_ATTACH, (w) => (w.varint(to), w.varint(from)));
      return true;
    }
    if (fromBox === BOX_OPEN && toBox === BOX_SELF && box?.takeOnly && to !== MOVE_AUTO && b.item[to] !== 0 && !joins(a, from, b, to, reg)) to = MOVE_AUTO;
    if (this.pending.send(s, fromBox, from, toBox, to, count, this.now) === 0) {
      this.shake(fromBox, from, "That does not fit.");
      return false;
    }
    return true;
  }

  /**
   * Whether a stack moved from `from` of `fromBox` to `slot` of `box` breaks the slot rules the server moves by (fitsSlot):
   * it does not fit there, what lies there would swap back into a slot that does not take it, or the box takes nothing.
   */
  private refuses(fromBox: number, from: number, box: number, slot: number): boolean {
    const reg = this.reg, a = this.inv(fromBox), b = this.inv(box), open = this.at?.session?.open;
    if (!reg || !a || !b || from >= a.cap || a.item[from] === 0) return false;
    if (box === BOX_OPEN && fromBox !== BOX_OPEN && open?.takeOnly) return true;
    if (slot === MOVE_AUTO) return b.room(a.item[from]!, a.quality[from]!, reg, a.flags[from]! & ~FLAG_ON, a.editionOf(from), a.dyeOf(from)) <= 0;
    if (slot >= b.cap) return true;
    const item = a.item[from]!, flags = a.flags[from]! & ~FLAG_ON, other = b.item[slot]!;
    if (!fitsSlot(b, slot, item, reg, flags)) return true;
    // A round or a part put down on a weapon that takes it loads or fits it, and never swaps.
    if (fromBox === BOX_SELF && box === BOX_SELF) {
      const weapon = (reg.defs[other] as ItemDef | null)?.weapon, what = reg.ids[item] ?? "";
      if (weapon?.ammo?.includes(what) || weapon?.fits?.includes(what)) return false;
    }
    if (fromBox === BOX_OPEN && box === BOX_SELF && open?.takeOnly) return false;
    return other !== 0 && (other !== item || b.flags[slot] !== flags) && !fitsSlot(a, from, other, reg, b.flags[slot]!);
  }

  /** Shakes a cell and says why for a moment. */
  private shake(which: number, slot: number, why: string): void {
    this.shakeBox = which;
    this.shakeSlot = slot;
    this.shakeAt = this.now;
    this.note = why;
    this.noteAt = this.now;
  }
}
