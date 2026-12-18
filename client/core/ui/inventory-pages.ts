import type { Registry } from "../../../shared/content/registry.ts";
import { BOX_OPEN, BOX_SELF } from "../../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, FLAG_ON, type Inventory } from "../../../shared/sim/items.ts";
import type { ClientSession } from "../session.ts";
import { rangeButton } from "../range-guide.ts";
import { itemLabel, kilograms } from "./item-words.ts";
import { K_INPUT, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { S_INPUT, S_LABEL } from "./style.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { clockWords, KEY_STATION_VIEW } from "./station.ts";
import {
  KEY_INV_HALF,
  KEY_INV_USE,
  KEY_VEHICLE_FLIP,
  KEY_VEHICLE_PULL,
  KEY_VEHICLE_RECOVER,
  KEY_VEHICLE_REFUEL,
  KEY_VEHICLE_REPAIR,
} from "./inventory.ts";
import { ON_MAIN, ON_SIDE, type DropMap } from "./drop-map.ts";
import { RAIL_BAND } from "./rail-band.ts";
import { SHEET_BAG, qualityClass, sheetBody, sheetHead, sheetPage, type Sheet } from "./stat-sheet.ts";
import { SORTS, SORT_SLOT, sortSlots, tileBar } from "./stack-tools.ts";

export function canFeedStimberry(s: ClientSession, reg: Registry, item: number): boolean {
  return !!s.subject?.owned && reg.ids[s.open?.kind ?? 0] === "core:daeodon" && reg.ids[item] === "core:stimberry";
}

export const STORED = 12700000,
  CARRIED = 13000000,
  STORE_KEYS = 13300000;
/** A tile's freshness or wear bar: from STORE_BAR, the box's by slot, then the bag's from STORE_BAR + 4096. */
export const STORE_BAR = STORE_KEYS + 1000;
export const STORE_END = STORE_BAR + 8192;
export const TRANSFER = STORE_KEYS + 1,
  SOURCE = STORE_KEYS + 2,
  BAG = STORE_KEYS + 3,
  DETAILS = STORE_KEYS + 4;
export const EMPTY = STORE_KEYS + 7;
/** Beside the pack, the box's own Half stack and Fit saddle / Feed dose: the pack has Split and Use on the old keys. */
export const BOX_HALF = STORE_KEYS + 8,
  BOX_USE = STORE_KEYS + 9;
/**
 * Over the side shown: the field that finds a stack by name; Take all, which takes what it finds into the bag, or on the
 * bag's side Store all; and the sort. GEAR is the worn gear's tab where one column shows.
 */
export const BOX_SEARCH = STORE_KEYS + 15,
  BOX_ALL = STORE_KEYS + 16,
  BOX_SORT = STORE_KEYS + 17,
  GEAR = STORE_KEYS + 18;
export const PULL_AMMO = STORE_KEYS + 23, SPLIT_AMMO = STORE_KEYS + 24;
export const LOAD_ELEMENT = STORE_KEYS + 19, GENERATOR_SWITCH = STORE_KEYS + 20, SHIELD_CONTROLS = STORE_KEYS + 21;

export const BOX_BACK = STORE_KEYS + 25, BOX_NEXT = STORE_KEYS + 26;
const PAGE_SIZE = 60;

export const GENERATOR_RANGE = STORE_KEYS + 22;

export function generatorOpen(s: ClientSession, reg: Registry): boolean {
  return !!s.station && reg.ids[reg.stationBase[s.station.kind]!] === "core:tek_generator";
}

/** The first whole Element that fits, leaving blueprints and equipped slots alone. */
export function elementSlot(s: ClientSession, reg: Registry): number {
  const box = s.open, bag = s.inventory, element = reg.index.get("core:element");
  if (!box || box.takeOnly || !bag || !element) return -1;
  for (let i = bag.item.indexOf(element); i >= 0 && i < bag.bag; i = bag.item.indexOf(element, i + 1)) {
    if (bag.flags[i]! & FLAG_BLUEPRINT) continue;
    if (box.inventory.room(element, bag.quality[i]!, reg, bag.flags[i]!, bag.editionOf(i), bag.dyeOf(i)) > 0) return i;
  }
  return -1;
}
const readable = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface Service {
  handle: number;
  fuel: boolean;
  repair: boolean;
  boat: boolean;
  car: boolean;
  recover: boolean;
  lines: string[];
}

/**
 * An open tame's sheet, the name being typed for it or null, and where the middle column stands when there are three.
 * Beside a box that is not a tame, the survivor's sheet stands in the middle.
 */
export interface TameView {
  sheet: Sheet;
  typed: string | null;
  mid: { x: number; w: number } | null;
}

/** Whether a stack is one a search finds: its name holds the words, or there are none. */
export function found(reg: Registry, item: number, term: string): boolean {
  return !term || itemLabel(reg, item).toLowerCase().includes(term);
}

export class InventoryPages {
  page = 0;
  side = BOX_OPEN;
  details = true;
  empty = false;
  /** Where one column shows, the worn gear in place of the bag. */
  gear = false;
  /** What the box's search field holds. */
  filter = "";
  /** The box's sort (SORTS), kept from box to box. */
  sort = SORT_SLOT;
  /** The bag's search and sort, which are the pack's (survivor-pack.ts). */
  bag: { filter: string; sort: number } = { filter: "", sort: SORT_SLOT };
  private visit: object | null = null;
  controlSeq = 0;
  controlError = "";

  bind(source: object | null): void {
    if (this.visit === source) return;
    this.visit = source;
    this.page = 0;
    this.controlSeq = 0;
    this.controlError = "";
    this.side = BOX_OPEN;
    this.details = true;
    this.empty = this.gear = false;
    this.filter = "";
  }

  /** The bag slots of `inv`, the bag's with `self`, that its side's search finds, in its sort's order; with `empties` the empty ones too. */
  listed(reg: Registry, inv: Inventory, self: boolean, empties = false): number[] {
    const term = (self ? this.bag.filter : this.filter).toLowerCase().trim();
    const slots: number[] = [];
    for (let slot = 0; slot < inv.bag; slot++) if (inv.item[slot] ? found(reg, inv.item[slot]!, term) : empties && !term) slots.push(slot);
    return sortSlots(reg, inv, slots, self ? this.bag.sort : this.sort);
  }

  draw(
    f: UiFrame,
    s: ClientSession,
    reg: Registry,
    touch: boolean,
    held: number,
    heldBox: number,
    half: boolean,
    service: Service | null,
    board: string,
    station: boolean,
    palette: Uint8Array | null,
    map: DropMap | null = null,
    beside = 0,
    tame: TameView | null = null,
    gear: ((x: number, y: number, w: number) => number) | null = null,
  ): void {
    void palette;
    const source = s.open!,
      own = s.inventory!,
      subject = s.subject;
    const kind = reg.ids[source.kind ?? 0];
    const corpse = kind === "core:corpse" || kind === "core:bag" || kind === "core:cache";
    this.bind(source);
    // Beside the pack (`beside` is this panel's width), the box shows its own contents alone.
    if (beside) this.side = BOX_OPEN;
    if (beside || !gear || this.side !== BOX_SELF) this.gear = false;
    const on = beside ? ON_SIDE : ON_MAIN;
    const creature = !!subject && !!tame && !service && !board,
      vehicle = !!service || !!board;
    const id = station ? "station-inventory" : vehicle ? (this.details ? "service" : "cargo") : creature ? "tame" : corpse ? "corpse" : "storage";
    const generator = station && generatorOpen(s, reg), shield = source.deviceRef !== undefined;
    const category = generator ? "Power generator" : shield ? "Tek shield" : station ? "Crafting station" : vehicle ? "Vehicle systems" : creature ? "Creature inventory" : corpse ? "Recovery" : "Field storage";
    const title = readable(source.name || (corpse ? "Lost equipment" : kind?.split(":")[1]?.replaceAll("_", " ") || "Storage"));
    const compact = f.width * f.unit < 640;
    const top = Math.max(RAIL_BAND + 8, f.height * f.unit < 550 ? 12 : compact ? 54 : Math.min(160, f.height * f.unit * 0.16));
    const { x, y, w, u } = panelBox(f, beside || 620, false, top);
    // Three columns: the tame's sheet stands in the middle, a page of its own, or beside a plain box the survivor's.
    if (tame?.mid) sheetPage(f, "midPage", creature ? "tame-sheet" : "survivor", tame.sheet, SHEET_BAG, tame.mid.x, y, tame.mid.w, u, touch, tame.typed);
    const start = f.count,
      pad = 16 * u,
      gap = 5 * u,
      left = x + pad,
      inner = w - 2 * pad,
      right = left + inner;
    let word = STORE_KEYS + 40;
    const label = (xx: number, yy: number, ww: number, str: string, muted = false) =>
      panelWords(f, word++, xx, yy, ww, str, muted ? "muted" : "label");
    let cy: number;
    let field;
    if (creature) {
      // A tame's column is headed by its sheet, or beside the middle sheet by its name alone.
      let head: number;
      if (tame.mid) {
        panelField(f, STORE_KEYS + 10, x, y, w, 76 * u, true);
        label(left, y + 6 * u, inner, category, true).panelClass = "panel-muted wreck-eyebrow";
        panelWords(f, STORE_KEYS + 12, left, y + 27 * u, inner, tame.sheet.name, "title");
        head = y + 76 * u;
      } else head = sheetHead(f, tame.sheet, SHEET_BAG, x, y, w, u, tame.typed);
      field = panelField(f, STORE_KEYS + 11, x, head, w, 1);
      cy = head;
      if (!beside) {
        // One column: the tame, the bag and the worn gear take turns in it.
        const tabs: [number, string, boolean][] = [[SOURCE, "Creature", this.side === BOX_OPEN], [BAG, "My bag", this.side === BOX_SELF && !this.gear]];
        if (gear) tabs.push([GEAR, "Gear", this.gear]);
        const bw = (inner - gap * (tabs.length - 1)) / tabs.length;
        tabs.forEach(([key, text, lit], i) => panelButton(f, key, left + i * (bw + gap), cy + 10 * u, bw, 44 * u, text, true, lit));
        cy += 54 * u;
      }
      if (this.side === BOX_OPEN && !tame.mid) cy = sheetBody(f, tame.sheet, SHEET_BAG, x, cy, w, u, touch);
      cy += 14 * u;
    } else {
      // The tabs: the contents, where one column shows the bag and the worn gear, and a station's crafting or a vehicle's
      // service. Beside the pack a plain box has none.
      const tabs: [number, string, boolean, boolean][] = [[SOURCE, vehicle ? "Cargo" : "Contents", true, this.side === BOX_OPEN && !(vehicle && this.details)]];
      if (!beside) tabs.push([BAG, "My bag", !source.takeOnly, this.side === BOX_SELF && !this.gear]);
      if (!beside && gear) tabs.push([GEAR, "Gear", true, this.gear]);
      if ((station && !generator) || vehicle) tabs.push([station ? KEY_STATION_VIEW : DETAILS, station ? "Crafting" : "Service", true, !station && this.details]);
      const headH = (tabs.length > 1 ? 124 : 76) * u;
      panelField(f, STORE_KEYS + 10, x, y, w, headH, true);
      field = panelField(f, STORE_KEYS + 11, x, y + headH, w, 1);
      label(left, y + 8 * u, inner, category).panelClass = "wreck-eyebrow";
      panelWords(f, STORE_KEYS + 12, left, y + 29 * u, inner, title, "title");
      const bw = (inner - gap * (tabs.length - 1)) / tabs.length;
      if (tabs.length > 1) tabs.forEach(([key, text, on, lit], i) => panelButton(f, key, left + i * (bw + gap), y + 73 * u, bw, 44 * u, text, on, lit));
      cy = y + headH + 14 * u;
    }
    const line = (a: string, b: string) => {
      label(left, cy, inner * 0.52, a, true);
      label(left + inner * 0.52, cy, inner * 0.48, b);
      cy += 26 * u;
    };
    const pair = (a: number, aw: string, b: number, bw: string, ae = true, be = true) => {
      const cell = (inner - gap) / 2;
      panelButton(f, a, left, cy, cell, 44 * u, aw, ae);
      panelButton(f, b, right - cell, cy, cell, 44 * u, bw, be);
      cy += 49 * u;
    };
    if (source.inventory.dedicated) {
      const bin = source.inventory, item = bin.resource();
      if (item) line(readable(itemLabel(reg, item)), bin.total(item).toLocaleString() + " stored");
      else {
        label(left, cy, inner, "Store one nonperishable resource at a time.", true);
        cy += 26 * u;
      }
    }
    if (source.turretRef !== undefined && this.side === BOX_OPEN) {
      label(left, cy, inner, this.controlError || "Stored ammo · tribe turrets in sight", true);
      cy += 26 * u;
      pair(PULL_AMMO, "Pull all nearby", SPLIT_AMMO, "Split evenly", !this.controlSeq, !this.controlSeq);
    }
    if (generator || shield) {
      const stock = source.inventory.total(reg.index.get("core:element")!);
      const lit = generator && !!reg.burning[s.station!.kind];
      const remaining = lit ? s.station!.out - s.serverTick : 0;
      const state = shield ? "Shield fuel · " + stock + " Element stored"
        : lit ? (remaining > 0 ? "On · " + clockWords(remaining / TICK_RATE) + " left" : "On")
        : stock ? "Off · Ready" : "Off · Needs Element";
      label(left, cy, inner, state);
      cy += 26 * u;
      if (lit || this.controlError) {
        label(left, cy, inner, this.controlError || "Stopping wastes the current Element.", true);
        cy += 26 * u;
      }
      pair(LOAD_ELEMENT, "Load 1 Element", shield ? SHIELD_CONTROLS : GENERATOR_SWITCH,
        shield ? "Shield controls" : lit ? "Turn off" : "Turn on",
        elementSlot(s, reg) >= 0, !this.controlSeq && (shield || lit || stock > 0));
    }
    const guide = generator && !source.takeOnly && s.generatorRange > 0 && rangeButton(s, s.station!.ref);
    if (guide) {
      panelButton(f, GENERATOR_RANGE, left, cy, inner, 44 * u, guide, true);
      cy += 49 * u;
    }
    if (vehicle && this.details && this.side === BOX_OPEN) {
      if (board) label(left, cy, inner, board);
      if (service) {
        pair(KEY_VEHICLE_REFUEL, "Refuel", KEY_VEHICLE_REPAIR, service.boat ? "Repair / pump" : "Repair", service.fuel, service.repair);
        if (service.car) {
          const bw = (inner - 2 * gap) / 3;
          [KEY_VEHICLE_RECOVER, KEY_VEHICLE_PULL, KEY_VEHICLE_FLIP].forEach((key, i) =>
            panelButton(f, key, left + i * (bw + gap), cy, bw, 44 * u, ["Push", "Pull", "Flip"][i]!, i === 2 || service.recover),
          );
          cy += 49 * u;
        } else if (service.boat) {
          panelButton(f, KEY_VEHICLE_RECOVER, left, cy, inner, 44 * u, "Push toward water", service.recover);
          cy += 49 * u;
        }
        for (const detail of service.lines) {
          label(left, cy, inner, detail);
          cy += 24 * u;
        }
      } else cy += 27 * u;
    } else if (this.gear && gear) {
      cy = gear(x, cy - 14 * u, w);
    } else {
      const self = this.side === BOX_SELF;
      const inv = self ? own : source.inventory;
      const term = (self ? this.bag.filter : this.filter).toLowerCase().trim();
      const slots = this.listed(reg, inv, self, this.empty);
      const count = inv.item.subarray(0, inv.bag).reduce((a, b) => a + Number(b !== 0), 0);
      const selected = held >= 0 && heldBox === this.side && !!inv.item[held];
      const name = selected ? readable(itemLabel(reg, inv.item[held]!)) : self ? "Survivor pack" : "Contents";
      // A tame's load is as the server weighs it.
      const load = creature && !self ? (subject!.capacity > 0 ? `${kilograms(subject!.load)} / ${kilograms(subject!.capacity)} kg · ` : `${kilograms(inv.weight(reg))} kg · `) : "";
      line(name, `${load}${count} / ${inv.bag} slots`);
      // The search, then the sort and Take all or Store all, which move what the search finds: one row where it is wide.
      // Narrow, the two buttons take the row in halves, as the pair under them does.
      const wide = inner >= 480 * u,
        tool = wide ? Math.min(150 * u, (inner - gap) / 2) : (inner - gap) / 2,
        searchW = wide ? inner - 2 * (tool + gap) : inner;
      const search = f.add(BOX_SEARCH, K_INPUT, left, cy, searchW, 44 * u, S_INPUT);
      search.panelClass = "panel-search";
      search.label = "Find an item";
      search.text = self ? this.bag.filter : this.filter;
      search.interactive = true;
      if (!wide) cy += 49 * u;
      const mode = self ? this.bag.sort : this.sort;
      panelButton(f, BOX_SORT, wide ? left + searchW + gap : left, cy, tool, 44 * u, "Sort: " + SORTS[mode]).label =
        "Sorted by " + SORTS[mode]!.toLowerCase() + ": press for the next sort";
      const all = panelButton(f, BOX_ALL, right - tool, cy, tool, 44 * u, self ? "Store all" : "Take all", !(self && source.takeOnly) && slots.some((slot) => inv.item[slot] !== 0));
      all.label = self ? (term ? "Store every stack found in the box" : "Store every stack in the box") : term ? "Take every stack found into the bag" : "Take every stack into the bag";
      cy += 49 * u;
      const dest = this.side === BOX_OPEN ? own : source.inventory;
      const mayMove = selected && (this.side === BOX_OPEN || !source.takeOnly) && dest.room(inv.item[held]!, inv.quality[held]!, reg, inv.flags[held]! & ~FLAG_ON, inv.editionOf(held), inv.dyeOf(held)) > 0;
      pair(
        TRANSFER,
        this.side === BOX_OPEN ? "Take stack" : "Store stack",
        beside ? BOX_HALF : KEY_INV_HALF,
        half && selected ? "Half selected" : "Half stack",
        mayMove,
        selected && inv.count[held]! > 1,
      );
      if (selected) {
        // A saddle is fitted to an open tame from either side; a dose is fed from its own; a piece of gear in the bag is worn.
        const id = inv.item[held]!,
          saddle = creature && !!reg.saddleFits[id],
          dose = creature && this.side === BOX_OPEN && reg.doseTorpor[id]! > 0,
          berry = creature && this.side === BOX_OPEN && canFeedStimberry(s, reg, id),
          wear = this.side === BOX_SELF && (reg.wearSlot[id]! >= 0 || reg.garmentSlot[id]! >= 0);
        if (saddle || dose || berry || wear) {
          panelButton(f, beside ? BOX_USE : KEY_INV_USE, left, cy, inner, 44 * u, saddle ? "Fit saddle" : dose ? "Feed dose" : berry ? "Feed Stimberry" : "Wear");
          cy += 49 * u;
        }
      }
      panelButton(f, EMPTY, left, cy, inner, 44 * u, this.empty ? "Hide empty slots" : "Show empty slots").panelClass = "station-link panel-label";
      cy += 48 * u;
      const cols = compact ? 3 : 4;
      const cell = (inner - (cols - 1) * gap) / cols,
        hh = 98 * u;
      const pages = !self && inv.bag > 512 ? Math.ceil(slots.length / PAGE_SIZE) : 1;
      let shown = slots;
      if (!self) this.page = Math.max(0, Math.min(this.page, pages - 1));
      if (pages > 1) {
        pair(BOX_BACK, "Previous", BOX_NEXT, `Next · ${this.page + 1}/${pages}`, this.page > 0, this.page + 1 < pages);
        shown = slots.slice(this.page * PAGE_SIZE, (this.page + 1) * PAGE_SIZE);
      }
      shown.forEach((slot, i) => {
        const item = inv.item[slot]!,
          key = (this.side === BOX_SELF ? CARRIED : STORED) + slot * 4;
        const bx = left + (i % cols) * (cell + gap),
          by = cy + Math.floor(i / cols) * (hh + gap);
        const title = item ? readable(itemLabel(reg, item)) : "Empty";
        const b = panelButton(f, key, bx, by, cell, hh, "", true, selected && held === slot);
        b.panelClass = (selected && held === slot ? "panel-slot panel-selected" : "panel-slot") + (item ? qualityClass(inv.quality[slot]!) : "");
        // A mouse drags a stack; a finger keeps the column's scroll.
        b.grab = !touch;
        map?.card(this.side, slot, bx, by, cell, hh, on);
        b.label = title;
        const size = Math.min(57 * u, cell - 12 * u);
        if (item) f.picture(key + 1, bx + (cell - size) / 2, by + 12 * u, size, size, S_LABEL, "ui:inspect/" + reg.ids[item]);
        panelWords(f, key + 2, bx + 6 * u, by + hh - 25 * u, cell - 12 * u, title);
        const badge = !item ? "" : inv.flags[slot]! & FLAG_BLUEPRINT ? "BP" : "×" + inv.count[slot];
        panelWords(f, key + 3, bx + 6 * u, by + 2 * u, cell - 12 * u, badge, "muted");
        tileBar(f, STORE_BAR + (self ? 4096 : 0) + slot, bx + 6 * u, by + hh - 5 * u, cell - 12 * u, reg, inv, slot, s.serverTick);
      });
      cy += Math.max(1, Math.ceil(shown.length / cols)) * (hh + gap);
      if (!slots.length) label(left, cy - hh, inner, term ? "No matching items." : "No items.", true);
    }
    const bottom = cy + 14 * u;
    field.h = bottom - field.y;
    map?.panel(this.side, x, y, w, bottom - y, on);
    const main = f.panelPage;
    finishPanel(f, id, title, start, bottom, touch);
    f.panelPage!.visit = source;
    // Beside the pack this column scrolls on its own over the pack's page, which keeps the main one.
    if (beside) {
      f.sidePage = { ...f.panelPage!, nonmodal: true };
      f.panelPage = main;
    }
  }
}

export function storedSlot(key: number): [number, number] | null {
  const which = key >= CARRIED && key < STORE_KEYS ? BOX_SELF : key >= STORED && key < CARRIED ? BOX_OPEN : -1;
  if (which < 0) return null;
  const delta = key - (which === BOX_SELF ? CARRIED : STORED);
  return delta % 4 ? null : [which, delta / 4];
}
