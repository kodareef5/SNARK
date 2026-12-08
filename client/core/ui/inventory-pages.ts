import type { Registry } from "../../../shared/content/registry.ts";
import { BOX_OPEN, BOX_SELF } from "../../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, FLAG_ON } from "../../../shared/sim/items.ts";
import type { ClientSession } from "../session.ts";
import { itemLabel, kilograms } from "./item-words.ts";
import { K_INPUT, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { S_INPUT, S_LABEL } from "./style.ts";
import { KEY_STATION_VIEW } from "./station.ts";
import {
  KEY_INV_HALF,
  KEY_INV_USE,
  KEY_OPEN_TAKE_ALL,
  KEY_VEHICLE_FLIP,
  KEY_VEHICLE_PULL,
  KEY_VEHICLE_RECOVER,
  KEY_VEHICLE_REFUEL,
  KEY_VEHICLE_REPAIR,
} from "./inventory.ts";
import { ON_MAIN, ON_SIDE, type DropMap } from "./drop-map.ts";
import { RAIL_BAND } from "./rail-band.ts";
import { SHEET_BAG, qualityClass, sheetBody, sheetHead, sheetPage, type Sheet } from "./stat-sheet.ts";

export const STORED = 12700000,
  CARRIED = 13000000,
  STORE_KEYS = 13300000;
export const STORE_END = STORE_KEYS + 1000;
export const TRANSFER = STORE_KEYS + 1,
  SOURCE = STORE_KEYS + 2,
  BAG = STORE_KEYS + 3,
  DETAILS = STORE_KEYS + 4;
export const EMPTY = STORE_KEYS + 7;
/** Beside the pack, the box's own Half stack and Fit saddle / Feed dose: the pack has Split and Use on the old keys. */
export const BOX_HALF = STORE_KEYS + 8,
  BOX_USE = STORE_KEYS + 9;
/** A tame's contents: the field that finds a stack by name, and Transfer all, which takes what it finds into the bag. */
export const BOX_SEARCH = STORE_KEYS + 15,
  BOX_ALL = STORE_KEYS + 16;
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
  side = BOX_OPEN;
  details = true;
  empty = false;
  /** What the tame's search field holds. */
  filter = "";
  private visit: object | null = null;

  bind(source: object | null): void {
    if (this.visit === source) return;
    this.visit = source;
    this.side = BOX_OPEN;
    this.details = true;
    this.empty = false;
    this.filter = "";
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
    const on = beside ? ON_SIDE : ON_MAIN;
    const creature = !!subject && !!tame && !service && !board,
      vehicle = !!service || !!board;
    const id = station ? "station-inventory" : vehicle ? (this.details ? "service" : "cargo") : creature ? "tame" : corpse ? "corpse" : "storage";
    const category = station ? "Crafting station" : vehicle ? "Vehicle systems" : creature ? "Creature inventory" : corpse ? "Recovery" : "Field storage";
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
        // One column: the tame and the bag take turns in it.
        const bw = (inner - gap) / 2;
        panelButton(f, SOURCE, left, cy + 10 * u, bw, 44 * u, "Creature", true, this.side === BOX_OPEN);
        panelButton(f, BAG, right - bw, cy + 10 * u, bw, 44 * u, "My bag", true, this.side === BOX_SELF);
        cy += 54 * u;
      }
      if (this.side === BOX_OPEN && !tame.mid) cy = sheetBody(f, tame.sheet, SHEET_BAG, x, cy, w, u, touch);
      cy += 14 * u;
    } else {
      panelField(f, STORE_KEYS + 10, x, y, w, 124 * u, true);
      field = panelField(f, STORE_KEYS + 11, x, y + 124 * u, w, 1);
      label(left, y + 8 * u, inner, category).panelClass = "wreck-eyebrow";
      panelWords(f, STORE_KEYS + 12, left, y + 29 * u, inner, title, "title");
      const tabY = y + 73 * u;
      const third = station || vehicle;
      const bw = (inner - gap * (third ? 2 : 1)) / (third ? 3 : 2);
      panelButton(f, SOURCE, left, tabY, bw, 44 * u, vehicle ? "Cargo" : "Contents", true, this.side === BOX_OPEN && !(vehicle && this.details));
      if (beside) panelButton(f, KEY_OPEN_TAKE_ALL, left + bw + gap, tabY, bw, 44 * u, "Take all", source.inventory.item.some((id) => id !== 0));
      else panelButton(f, BAG, left + bw + gap, tabY, bw, 44 * u, "My bag", !source.takeOnly, this.side === BOX_SELF);
      if (third) panelButton(f, station ? KEY_STATION_VIEW : DETAILS, right - bw, tabY, bw, 44 * u, station ? "Crafting" : "Service", true, !station && this.details);
      cy = y + 138 * u;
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
    } else {
      const inv = this.side === BOX_SELF ? own : source.inventory;
      const term = creature && this.side === BOX_OPEN ? this.filter.toLowerCase().trim() : "";
      const slots: number[] = [];
      for (let slot = 0; slot < inv.bag; slot++) if (inv.item[slot] ? found(reg, inv.item[slot]!, term) : this.empty && !term) slots.push(slot);
      const count = inv.item.subarray(0, inv.bag).reduce((a, b) => a + Number(b !== 0), 0);
      const selected = held >= 0 && heldBox === this.side && !!inv.item[held];
      const name = selected ? readable(itemLabel(reg, inv.item[held]!)) : this.side === BOX_SELF ? "Survivor pack" : "Contents";
      if (creature && this.side === BOX_OPEN) {
        // The tame's load, as the server weighs it, then its slots; under them a search and Transfer all.
        const load = subject!.capacity > 0 ? `${kilograms(subject!.load)} / ${kilograms(subject!.capacity)} kg` : `${kilograms(inv.weight(reg))} kg`;
        line(name, `${load} · ${count} / ${inv.bag} slots`);
        const allW = Math.min(150 * u, inner * 0.4);
        const search = f.add(BOX_SEARCH, K_INPUT, left, cy, inner - allW - gap, 44 * u, S_INPUT);
        search.panelClass = "panel-search";
        search.label = "Find an item";
        search.text = this.filter;
        search.interactive = true;
        const all = panelButton(f, BOX_ALL, right - allW, cy, allW, 44 * u, "Transfer all", slots.some((slot) => inv.item[slot] !== 0));
        all.label = term ? "Take every stack found into the bag" : "Take every stack into the bag";
        cy += 49 * u;
      } else line(name, count + " / " + inv.bag + " slots");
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
          wear = this.side === BOX_SELF && (reg.wearSlot[id]! >= 0 || reg.garmentSlot[id]! >= 0);
        if (saddle || dose || wear) {
          panelButton(f, beside ? BOX_USE : KEY_INV_USE, left, cy, inner, 44 * u, saddle ? "Fit saddle" : dose ? "Feed dose" : "Wear");
          cy += 49 * u;
        }
      }
      if ((source.takeOnly || corpse) && this.side === BOX_OPEN && !beside) {
        panelButton(f, KEY_OPEN_TAKE_ALL, left, cy, inner, 44 * u, "Take all", count > 0);
        cy += 49 * u;
      } else {
        panelButton(f, EMPTY, left, cy, inner, 44 * u, this.empty ? "Hide empty slots" : "Show empty slots").panelClass =
          "station-link panel-label";
        cy += 48 * u;
      }
      const cols = compact ? 3 : 4;
      const cell = (inner - (cols - 1) * gap) / cols,
        hh = 98 * u;
      slots.forEach((slot, i) => {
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
      });
      cy += Math.max(1, Math.ceil(slots.length / cols)) * (hh + gap);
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
