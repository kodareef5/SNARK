import type { Registry } from "../../../shared/content/registry.ts";
import { BOX_OPEN, BOX_SELF } from "../../../shared/net/protocol.ts";
import { ARMOR_SLOTS, FLAG_BLUEPRINT, FLAG_ON, QUALITY_MUL, WARDROBE_NAMES, WARDROBE_SLOTS } from "../../../shared/sim/items.ts";
import type { ClientSession } from "../session.ts";
import { itemLabel, waitWords } from "./item-words.ts";
import { type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { S_LABEL } from "./style.ts";
import { KEY_STATION_VIEW } from "./station.ts";
import {
  KEY_INV_HALF,
  KEY_INV_USE,
  KEY_OPEN_LEVEL,
  KEY_OPEN_MATE, KEY_OPEN_SHELL, shellOrderLabel,
  KEY_OPEN_ORDER,
  KEY_OPEN_TAKE_ALL,
  KEY_OPEN_UNSADDLE,
  KEY_OPEN_WANDER,
  KEY_VEHICLE_FLIP,
  KEY_VEHICLE_PULL,
  KEY_VEHICLE_RECOVER,
  KEY_VEHICLE_REFUEL,
  KEY_VEHICLE_REPAIR,
} from "./inventory.ts";
import { CARD } from "./equipment-card.ts";
import { ON_MAIN, ON_SIDE, type DropMap } from "./drop-map.ts";
import { RAIL_BAND } from "./rail-band.ts";

export const STORED = 12700000,
  CARRIED = 13000000,
  STORE_KEYS = 13300000;
export const STORE_END = STORE_KEYS + 1000;
export const EQUIP_FROM = 14000000;
export const LEAVE = STORE_KEYS,
  TRANSFER = STORE_KEYS + 1,
  SOURCE = STORE_KEYS + 2,
  BAG = STORE_KEYS + 3,
  DETAILS = STORE_KEYS + 4;
export const ARMOR = STORE_KEYS + 5,
  CLOTHES = STORE_KEYS + 6,
  EMPTY = STORE_KEYS + 7;
/** Beside the pack, the box's own Half stack and Fit saddle / Feed dose: the pack has Split and Use on the old keys. */
export const BOX_HALF = STORE_KEYS + 8,
  BOX_USE = STORE_KEYS + 9;
const readable = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const percent = (n: number) => Math.round(n * 100) + "%";
const ARMOR_NAMES = ["Head", "Torso", "Hands", "Legs", "Feet"];
const ORDERS = ["Passive", "Neutral", "Aggressive", "Attack your target"];

export interface Service {
  handle: number;
  fuel: boolean;
  repair: boolean;
  boat: boolean;
  car: boolean;
  recover: boolean;
  lines: string[];
}

export class InventoryPages {
  side = BOX_OPEN;
  details = true;
  wardrobe = false;
  breeding = false;
  empty = false;
  private visit: object | null = null;

  bind(source: object | null): void {
    if (this.visit === source) return;
    this.visit = source;
    this.side = BOX_OPEN;
    this.details = true;
    this.empty = this.breeding = false;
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
    gear: boolean,
    palette: Uint8Array | null,
    map: DropMap | null = null,
    beside = 0,
  ): void {
    const source = gear ? null : s.open,
      own = s.inventory!,
      subject = source && s.subject;
    const kind = reg.ids[source?.kind ?? 0];
    const corpse = kind === "core:corpse" || kind === "core:bag" || kind === "core:cache";
    this.bind(gear ? null : source);
    // Beside the pack (`beside` is this panel's width), the box keeps the left and shows its own contents alone.
    if (beside) this.side = BOX_OPEN;
    const on = beside ? ON_SIDE : ON_MAIN;
    const creature = !!subject && !service && !board,
      vehicle = !!service || !!board;
    const breed = creature && subject.breeds && this.breeding;
    const id = gear
      ? this.wardrobe
        ? "wardrobe"
        : "equipment"
      : station
        ? "station-inventory"
        : vehicle
          ? this.details
            ? "service"
            : "cargo"
          : creature
            ? breed
              ? "breeding"
              : "tame"
            : corpse
              ? "corpse"
              : "storage";
    const category = gear
      ? "Survivor pack"
      : station
        ? "Crafting station"
        : vehicle
          ? "Vehicle systems"
          : creature
            ? "Creature inventory"
            : corpse
              ? "Recovery"
              : "Field storage";
    const title = gear
      ? this.wardrobe
        ? "Wardrobe"
        : "Equipped armor"
      : readable(source?.name || (corpse ? "Lost equipment" : kind?.split(":")[1]?.replaceAll("_", " ") || "Storage"));
    const compact = f.width * f.unit < 640;
    const top = Math.max(RAIL_BAND + 8, f.height * f.unit < 550 ? 12 : compact ? 54 : Math.min(160, f.height * f.unit * 0.16));
    const { x, y, w, u } = panelBox(f, beside || 620, beside > 0, top);
    const start = f.count,
      pad = 16 * u,
      gap = 5 * u,
      left = x + pad,
      inner = w - 2 * pad,
      right = left + inner;
    panelField(f, STORE_KEYS + 10, x, y, w, 124 * u, true);
    const field = panelField(f, STORE_KEYS + 11, x, y + 124 * u, w, 1);
    let word = STORE_KEYS + 40;
    const label = (xx: number, yy: number, ww: number, str: string, muted = false) =>
      panelWords(f, word++, xx, yy, ww, str, muted ? "muted" : "label");
    const titleWidth = gear ? inner - 68 * u : inner;
    label(left, y + 8 * u, titleWidth, category).panelClass = "wreck-eyebrow";
    panelWords(f, STORE_KEYS + 12, left, y + 29 * u, titleWidth, title, "title");
    if (gear) panelButton(f, LEAVE, right - 62 * u, y + 8 * u, 62 * u, 44 * u, "Back").label = "Back to bag";
    const tabY = y + 73 * u;
    if (gear) {
      const bw = (inner - gap) / 2;
      panelButton(f, ARMOR, left, tabY, bw, 44 * u, "Armor", true, !this.wardrobe);
      panelButton(f, CLOTHES, left + bw + gap, tabY, bw, 44 * u, "Wardrobe", true, this.wardrobe);
    } else {
      const third = station || creature || vehicle;
      const bw = (inner - gap * (third ? 2 : 1)) / (third ? 3 : 2);
      panelButton(
        f,
        SOURCE,
        left,
        tabY,
        bw,
        44 * u,
        vehicle ? "Cargo" : "Contents",
        true,
        this.side === BOX_OPEN && !(vehicle && this.details),
      );
      if (beside) panelButton(f, KEY_OPEN_TAKE_ALL, left + bw + gap, tabY, bw, 44 * u, "Take all", !!source?.inventory.item.some((id) => id !== 0));
      else panelButton(f, BAG, left + bw + gap, tabY, bw, 44 * u, "My bag", !source?.takeOnly, this.side === BOX_SELF);
      if (third)
        panelButton(
          f,
          station ? KEY_STATION_VIEW : DETAILS,
          right - bw,
          tabY,
          bw,
          44 * u,
          station ? "Crafting" : vehicle ? "Service" : subject?.breeds ? "Breeding" : "Orders",
          true,
          !station && this.details,
        );
    }
    let cy = y + 138 * u;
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
      if (creature && this.side === BOX_OPEN && subject) {
        line("Level", String(subject.level));
        if (subject.taming) {
          line("Taming", percent(subject.progress));
          line("Effectiveness", percent(subject.te));
        }
        line("Torpor / food", percent(subject.torpor) + " / " + percent(subject.food));
        if (subject.owned && subject.shell) {
          panelButton(f, KEY_OPEN_SHELL, left, cy, inner, 44 * u, shellOrderLabel(subject.shell));
          cy += 49 * u;
        }
        if (subject.breeds && this.details) {
          line("Sex", subject.female ? "Female" : "Male");
          line("Maturity", (["Baby", "Juvenile", "Adolescent", "Adult"][subject.stage] || "Adult") + " · " + percent(subject.maturity));
          if (subject.mating) line("Mating", subject.wait ? "Ready in " + waitWords(subject.wait) : percent(subject.mate));
        }
        if (subject.owned && this.details) {
          pair(KEY_OPEN_ORDER, subject.following ? "Stay" : "Follow", KEY_OPEN_ORDER + 1, ORDERS[subject.stance] || "Stance");
          panelButton(f, KEY_OPEN_WANDER, left, cy, inner, 44 * u, subject.wandering ? "Stop wandering" : "Wander");
          cy += 49 * u;
          if (subject.breeds && subject.stage >= 3) {
            panelButton(f, KEY_OPEN_MATE, left, cy, inner, 44 * u, subject.mating ? "Disable mating" : "Enable mating");
            cy += 49 * u;
          }
          if (subject.saddled) {
            panelButton(f, KEY_OPEN_UNSADDLE, left, cy, inner, 44 * u, "Remove saddle");
            cy += 49 * u;
          }
          if (subject.points) {
            line("Available levels", String(subject.points));
            const cols = compact ? 3 : 4,
              bw = (inner - gap * (cols - 1)) / cols;
            ["Health", "Stamina", "Oxygen", "Food", "Weight", "Melee", "Speed"].forEach((stat, i) =>
              panelButton(
                f,
                KEY_OPEN_LEVEL + i,
                left + (i % cols) * (bw + gap),
                cy + Math.floor(i / cols) * 49 * u,
                bw,
                44 * u,
                "+ " + stat,
              ),
            );
            cy += Math.ceil(7 / cols) * 49 * u;
          }
        }
        cy += 8 * u;
      }
      const inv = gear || this.side === BOX_SELF ? own : source!.inventory;
      const first = gear ? (this.wardrobe ? own.wardrobe : own.armor) : 0;
      const end = gear ? first + (this.wardrobe ? WARDROBE_SLOTS : ARMOR_SLOTS) : inv.bag;
      const slots: number[] = [];
      for (let slot = Math.max(0, first); slot < end; slot++) if (gear || this.empty || inv.item[slot]) slots.push(slot);
      const count = inv.item.subarray(Math.max(0, first), Math.max(0, end)).reduce((a, b) => a + Number(b !== 0), 0);
      const selected = held >= 0 && heldBox === (gear ? BOX_SELF : this.side) && !!inv.item[held];
      const name = selected
        ? readable(itemLabel(reg, inv.item[held]!))
        : gear
          ? "Select a slot"
          : this.side === BOX_SELF
            ? "Survivor pack"
            : "Contents";
      line(name, count + " / " + Math.max(0, end - first) + " slots");
      if (gear) {
        if (selected) pair(CARD, "Inspect", KEY_INV_USE, "Remove");
        label(left, cy, inner, this.wardrobe ? "Garments and appearance" : "Protection and condition", true);
        cy += 28 * u;
      } else {
        const dest = this.side === BOX_OPEN ? own : source!.inventory;
        const mayMove = selected && (this.side === BOX_OPEN || !source?.takeOnly) && dest.room(inv.item[held]!, inv.quality[held]!, reg, inv.flags[held]! & ~FLAG_ON, inv.editionOf(held), inv.dyeOf(held)) > 0;
        pair(
          TRANSFER,
          this.side === BOX_OPEN ? "Take stack" : "Store stack",
          beside ? BOX_HALF : KEY_INV_HALF,
          half && selected ? "Half selected" : "Half stack",
          mayMove,
          selected && inv.count[held]! > 1,
        );
        if (creature && selected && this.side === BOX_OPEN) {
          const id = inv.item[held]!,
            saddle = !!reg.saddleFits[id],
            dose = reg.doseTorpor[id]! > 0;
          if (saddle || dose) {
            panelButton(f, beside ? BOX_USE : KEY_INV_USE, left, cy, inner, 44 * u, saddle ? "Fit saddle" : "Feed dose");
            cy += 49 * u;
          }
        }
        if ((source?.takeOnly || corpse) && this.side === BOX_OPEN && !beside) {
          panelButton(f, KEY_OPEN_TAKE_ALL, left, cy, inner, 44 * u, "Take all", count > 0);
          cy += 49 * u;
        } else {
          panelButton(f, EMPTY, left, cy, inner, 44 * u, this.empty ? "Hide empty slots" : "Show empty slots").panelClass =
            "station-link panel-label";
          cy += 48 * u;
        }
      }
      const cols = gear ? (compact ? 2 : 3) : compact ? 3 : 4;
      const cell = (inner - (cols - 1) * gap) / cols,
        hh = (gear ? 108 : 98) * u;
      slots.forEach((slot, i) => {
        const item = inv.item[slot]!,
          key = (gear || this.side === BOX_SELF ? CARRIED : STORED) + slot * 4;
        const bx = left + (i % cols) * (cell + gap),
          by = cy + Math.floor(i / cols) * (hh + gap);
        const place = gear ? (this.wardrobe ? WARDROBE_NAMES : ARMOR_NAMES)[slot - first] : "";
        const title = item ? readable(itemLabel(reg, item)) : place ? readable(place) : "Empty";
        const b = panelButton(f, key, bx, by, cell, hh, "", true, selected && held === slot);
        b.panelClass = selected && held === slot ? "panel-slot panel-selected" : "panel-slot";
        // A mouse drags a stack; a finger keeps the column's scroll.
        b.grab = !touch && !gear;
        if (!gear) map?.card(this.side, slot, bx, by, cell, hh, on);
        b.label = place && item ? place + " · " + title : title;
        const size = Math.min(57 * u, cell - 12 * u);
        if (item) f.picture(key + 1, bx + (cell - size) / 2, by + 12 * u, size, size, S_LABEL, "ui:inspect/" + reg.ids[item]);
        panelWords(f, key + 2, bx + 6 * u, by + hh - 25 * u, cell - 12 * u, title);
        const badge = gear && item ? readable(place || "") : !item ? "" : inv.flags[slot]! & FLAG_BLUEPRINT ? "BP" : "×" + inv.count[slot];
        panelWords(f, key + 3, bx + 6 * u, by + 2 * u, cell - 12 * u, badge, "muted");
      });
      cy += Math.max(1, Math.ceil(slots.length / cols)) * (hh + gap);
      if (!slots.length) label(left, cy - hh, inner, "No items.", true);
      if (gear && selected) {
        const item = inv.item[held]!,
          uses = reg.uses[item]!;
        if (uses) line("Condition", inv.dur[held] + " / " + Math.round(uses * (QUALITY_MUL[inv.quality[held]!] || 1)));
        const def = reg.defs[item];
        if (def?.type === "item" && def.wear) {
          line("Armor", String(Math.round(def.wear.armor * (QUALITY_MUL[inv.quality[held]!] || 1))));
        }
        if (this.wardrobe) {
          line("Edition", String(inv.editionOf(held)));
          const dye = inv.dyeOf(held);
          for (let i = 0; i < 3; i++) {
            const c = (dye >>> (8 * i)) & 255;
            if (c && palette) {
              const chip = panelField(f, STORE_KEYS + 20 + i, right - 26 * u, cy, 24 * u, 18 * u);
              chip.panelClass = undefined;
              chip.tint = (palette[c * 4]! << 16) | (palette[c * 4 + 1]! << 8) | palette[c * 4 + 2]!;
            }
            line("Dye region " + (i + 1), c ? "Colour " + c : "Original");
          }
        }
      }
    }
    if (gear) {
      const candidates: number[] = [];
      for (let slot = 0; slot < own.bag; slot++) {
        const d = reg.defs[own.item[slot]!];
        if (d?.type === "item" && !(own.flags[slot]! & FLAG_BLUEPRINT) && (this.wardrobe ? !!d.garment : !!d.wear)) candidates.push(slot);
      }
      if (candidates.length) {
        label(left, cy, inner, this.wardrobe ? "Garments in bag" : "Armor in bag", true);
        cy += 25 * u;
        for (const slot of candidates) {
          const id = own.item[slot]!;
          panelButton(f, EQUIP_FROM + slot, left, cy, inner, 44 * u, "Equip " + readable(itemLabel(reg, id)));
          cy += 49 * u;
        }
      }
    }
    const bottom = cy + 14 * u;
    field.h = bottom - field.y;
    if (!gear) map?.panel(this.side, x, y, w, bottom - y, on);
    const main = f.panelPage;
    finishPanel(f, id, title, start, bottom, touch);
    if (source && !gear) f.panelPage!.visit = source;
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
