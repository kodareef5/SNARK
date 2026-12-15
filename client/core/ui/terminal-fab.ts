// The terminal's Fabricate app (planning/workstreams/uplink.md, Terminal): the desk's own station crafting, inside the
// terminal's frame. The rows, what each can make and why not are the station panel's (station.ts StationPanel), and
// the commands are the station's own (station-work.ts); this file only lays them out as a console: a filter by the
// station a recipe comes from (the desk's own, then each it makes as), a search by name, "can make now", a grid of
// recipes, the one chosen with its materials and batches, the queue, and what is ready to take.

import { TICK_RATE } from "../../../shared/coords.ts";
import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { stationMakes } from "../../../shared/content/kinds/stations.ts";
import { RESULT_OK } from "../../../shared/net/protocol.ts";
import { FLAG_BLUEPRINT, QUALITY_NAMES, blueprintCost } from "../../../shared/sim/items.ts";
import { holds } from "../../../shared/sim/alike.ts";
import type { ClientSession } from "../session.ts";
import { ingredientLabel, itemLabel } from "./item-words.ts";
import { K_PANEL, type UiFrame } from "./nodes.ts";
import { MAX_MAKE, StationPanel, burnsIn, clockWords, type StationRow } from "./station.ts";
import { craftRow, lightStation, sendSupply, supplyOffer, type SupplyOffer } from "./station-work.ts";
import { TakeAll } from "./take-all.ts";
import { TK_GO, TK_HEAD, TK_ALARM, TK_BIG, TK_READ_RIGHT, TK_SMALL, TK_TEXT, TK_TILE, TK_TILE_ON, TK_WARN, TK_WELL, field, glass, key, words } from "./tek-kit.ts";

/** Keys the app takes from its base. */
export const FAB_KEYS = 300;
const PANEL = 0, HEAD = 2, POWER = 3, POWER_WORDS = 4, ORIGIN = 10, ORIGINS_MOST = 8, SEARCH = 20, NOW = 21, FOUND = 22, TILE = 30, TILES_MOST = 24,
  BACK = 105, PAGE = 106, ON = 107, WELL = 110, PICTURE = 111, NAME = 112, SUB = 113, WHY = 114, MATERIAL = 120, MATERIALS_MOST = 6, MAT_HEAD = 196,
  BATCH = 140, QUEUE = 144, SUPPLY = 145, JOBS = 150, JOB = 151, JOBS_MOST = 8, OUTS = 170, OUT = 171, OUTS_MOST = 6, NOTE = 190, GRID_WELL = 191;
/** Keys from the base a test presses. */
export const FAB_AT = { origin: ORIGIN, search: SEARCH, now: NOW, tile: TILE, batch: BATCH, queue: QUEUE, out: OUT } as const;
const BATCHES = [1, 5, 10, 0] as const;
const upper = (s: string): string => s.replaceAll("_", " ").toUpperCase();

/** A structure's name in capitals. */
function stationName(reg: Registry, kind: number): string {
  const d = reg.defs[kind] as { label?: string } | null, id = reg.ids[kind] ?? "";
  return upper(d?.label ?? id.slice(id.indexOf(":") + 1));
}

export class FabApp {
  readonly base: number;
  /** The station the recipes shown come from, by its base kind; 0 for all. */
  origin = 0;
  search = "";
  typing = false;
  /** Only what can be made now. */
  now = false;
  page = 0;
  private pages = 1;
  /** The recipe chosen, by item and blueprint slot; the batch, an index of BATCHES. */
  private choice: { item: number; slot: number } | null = null;
  batch = 0;
  private readonly panel = new StationPanel();
  readonly taking = new TakeAll();
  private shown: StationRow[] = [];
  private offer: SupplyOffer | null = null;
  private pending = 0;
  note = "";

  constructor(base: number) {
    this.base = base;
  }

  owns(key: number): boolean {
    return key >= this.base && key < this.base + FAB_KEYS;
  }

  text(key: number, value: string): boolean {
    if (key !== this.base + SEARCH) return false;
    this.search = value.slice(0, 40);
    this.page = 0;
    return true;
  }

  /** True where the answer refused what the fabricator asked. */
  result(seq: number, code: number, tick: number): boolean {
    this.taking.result(seq, code, tick);
    if (seq === 0 || seq !== this.pending) return false;
    this.pending = 0;
    this.note = code === RESULT_OK ? "" : "THE STATION COULD NOT DO THAT";
    return code !== RESULT_OK;
  }

  /** The station's rows, by the filters. */
  rows(s: ClientSession, reg: Registry): StationRow[] {
    const want = this.search.trim().toUpperCase();
    return this.panel.liveRows(s, reg).filter((r) =>
      (this.origin === 0 || reg.craftAt[r.item] === this.origin) && (!this.now || (r.why === "" && r.can > 0 && !r.fired)) && (want === "" || upper(itemLabel(reg, r.item)).includes(want)));
  }

  /** The stations a recipe here may come from: the desk's own base kind, then each it makes as. */
  origins(s: ClientSession, reg: Registry): number[] {
    const base = reg.stationBase[s.station!.kind] ?? 0;
    return base === 0 ? [] : [base, ...(reg.stationAlso[base] ?? [])];
  }

  /** `hear` hears a job asked for. */
  press(key: number, s: ClientSession, reg: Registry, hear?: (cue: string) => void): boolean {
    const k = key - this.base;
    if (k < 0 || k >= FAB_KEYS) return false;
    this.typing = k === SEARCH;
    const station = s.station, box = s.open;
    if (!station || !box) return true;
    if (k >= ORIGIN && k < ORIGIN + ORIGINS_MOST) {
      this.origin = k === ORIGIN ? 0 : (this.origins(s, reg)[k - ORIGIN - 1] ?? 0);
      this.page = 0;
    } else if (k === NOW) [this.now, this.page] = [!this.now, 0];
    else if (k === BACK || k === ON) this.page = Math.max(0, Math.min(this.pages - 1, this.page + (k === BACK ? -1 : 1)));
    else if (k >= TILE && k < TILE + TILES_MOST * 3 && (k - TILE) % 3 === 0) {
      const r = this.shown[(k - TILE) / 3];
      if (r) [this.choice, this.note] = [{ item: r.item, slot: r.slot }, ""];
    } else if (k >= BATCH && k < BATCH + BATCHES.length) this.batch = k - BATCH;
    else if (k === QUEUE) {
      const row = this.chosen(s, reg);
      const n = BATCHES[this.batch] || (row?.can ?? 0);
      if (row && !row.fired && !row.why && !this.pending && n >= 1 && n <= row.can && n <= MAX_MAKE) this.pending = craftRow(s, row, n, hear);
    } else if (k === SUPPLY) {
      if (this.offer && !this.pending) this.pending = sendSupply(s, this.offer);
    } else if (k === POWER) {
      if (reg.lights[station.kind] && (reg.burning[station.kind] || this.fuelled(s, reg))) lightStation(s, station.ref);
    } else if (k >= OUT && k < OUT + OUTS_MOST * 3 && (k - OUT) % 3 === 2) {
      const slot = this.outSlots(s, reg)[(k - OUT - 2) / 3];
      if (slot !== undefined) this.taking.one(s, slot);
    }
    return true;
  }

  private fuelled(s: ClientSession, reg: Registry): boolean {
    const inv = s.open!.inventory;
    return inv.item.some((id, k) => id !== 0 && !(inv.flags[k]! & FLAG_BLUEPRINT) && burnsIn(reg, s.station!.kind, id));
  }

  /** The row chosen, among all the station's, else the first that can be made, else the first. */
  private chosen(s: ClientSession, reg: Registry): StationRow | undefined {
    const all = this.panel.liveRows(s, reg), c = this.choice;
    return (c && all.find((r) => r.item === c.item && r.slot === c.slot)) || all.find((r) => r.why === "" && r.can > 0) || all[0];
  }

  /** The box's slots that hold what it made, ready to take. */
  private outSlots(s: ClientSession, reg: Registry): number[] {
    const inv = s.open!.inventory, kind = s.station!.kind, out: number[] = [];
    for (let i = 0; i < inv.cap && out.length < OUTS_MOST; i++) if (inv.item[i] && !(inv.flags[i]! & FLAG_BLUEPRINT) && stationMakes(reg, kind, inv.item[i]!)) out.push(i);
    return out;
  }

  /** Draws it in the box (x, y, w, h). */
  build(f: UiFrame, x: number, y: number, w: number, h: number, s: ClientSession, reg: Registry): void {
    const b = this.base, station = s.station, box = s.open;
    glass(f, b + PANEL, x, y, w, h);
    if (!station || !box) {
      words(f, b + HEAD, x + 14, y + 12, w - 28, TK_HEAD, "FABRICATE · WAITING FOR THE STATION");
      return;
    }
    this.taking.update(s);
    const tick = s.serverTick, kind = station.kind, PAD = 14, lw = Math.round(w * 0.56), gx = x + PAD, gw = lw - PAD * 2;
    words(f, b + HEAD, gx, y + 12, gw, TK_HEAD, `FABRICATE · ${upper(box.name || stationName(reg, reg.stationBase[kind] || kind))}`);
    // Its power, where it is turned on and off.
    if (reg.lights[kind]) {
      const lit = !!reg.burning[kind], fuel = this.fuelled(s, reg), powered = !!reg.powered[kind];
      key(f, b + POWER, x + w - PAD - 96, y + 6, 96, 26, lit ? (powered ? "POWER OFF" : "PUT OUT") : powered ? "POWER ON" : "LIGHT", lit || fuel, lit);
      const left = station.out > tick ? `RUNS ${clockWords((station.out - tick) / TICK_RATE)}` : lit ? "RUNNING" : fuel ? "FUEL READY" : "NEEDS FUEL";
      words(f, b + POWER_WORDS, x + lw, y + 12, w - lw - PAD - 104, lit ? TK_SMALL : TK_WARN, left);
    }
    // The filters: where a recipe comes from, its name, what can be made now.
    const origins = this.origins(s, reg), across = Math.min(origins.length + 1, ORIGINS_MOST), ow = gw / across;
    for (let i = 0; i < across; i++) {
      const k = i === 0 ? 0 : origins[i - 1]!;
      key(f, b + ORIGIN + i, gx + i * ow, y + 38, ow - 3, 26, i === 0 ? "ALL" : i === 1 ? `OWN · ${stationName(reg, k)}` : stationName(reg, k), true, this.origin === k);
    }
    field(f, b + SEARCH, gx, y + 70, gw - 128, 28, this.search, this.typing, "Search recipes by name");
    key(f, b + NOW, gx + gw - 124, y + 70, 124, 28, "CAN MAKE NOW", true, this.now);
    const rows = this.rows(s, reg), all = this.panel.liveRows(s, reg);
    words(f, b + FOUND, gx, y + 104, gw, TK_SMALL, `${rows.length} OF ${all.length} RECIPES`);
    // The grid, in pages.
    const top = y + 122, cols = 4, tw = gw / cols, th = 76, fit = Math.max(1, Math.min(TILES_MOST / cols, Math.floor((y + h - PAD - 30 - top) / th)));
    const per = cols * fit;
    this.pages = Math.max(1, Math.ceil(rows.length / per));
    this.page = Math.min(this.page, this.pages - 1);
    this.shown = rows.slice(this.page * per, (this.page + 1) * per);
    f.add(b + GRID_WELL, K_PANEL, gx - 4, top - 4, gw + 8, fit * th + 8, TK_WELL);
    const row = this.chosen(s, reg);
    this.shown.forEach((r, i) => {
      const tx = gx + (i % cols) * tw, ty = top + Math.floor(i / cols) * th, on = r === row;
      const tile = key(f, b + TILE + i * 3, tx + 2, ty + 2, tw - 4, th - 4, "", true, on, TK_TILE);
      tile.style = on ? TK_TILE_ON : TK_TILE;
      tile.label = upper(itemLabel(reg, r.item)) + (r.why ? `: ${r.why}` : "");
      const pic = f.picture(b + TILE + i * 3 + 1, tx + tw / 2 - 18, ty + 7, 36, 36, TK_SMALL, "ui:inspect/" + reg.ids[r.item]);
      if (pic && r.why) pic.alpha = 0.45;
      words(f, b + TILE + i * 3 + 2, tx + 6, ty + 48, tw - 12, r.why ? TK_SMALL : TK_TEXT, upper(itemLabel(reg, r.item))).style = r.why ? TK_SMALL : TK_TEXT;
    });
    if (this.shown.length === 0) words(f, b + TILE + 2, gx + 8, top + 8, gw - 16, TK_SMALL, all.length === 0 ? "THIS STATION MAKES NOTHING" : "NO RECIPE MATCHES");
    const pagesY = top + fit * th + 8;
    if (this.pages > 1) {
      key(f, b + BACK, gx, pagesY, 40, 24, "<", this.page > 0);
      words(f, b + PAGE, gx + 52, pagesY + 4, gw - 104, TK_SMALL, `PAGE ${this.page + 1} / ${this.pages}`);
      key(f, b + ON, gx + gw - 40, pagesY, 40, 24, ">", this.page < this.pages - 1);
    }
    this.detail(f, x + lw, y + 38, w - lw - PAD, h - 38 - PAD, s, reg, row);
  }

  /** The recipe chosen, its batches, the queue and the output, in the box (x, y, w, h). */
  private detail(f: UiFrame, x: number, y: number, w: number, h: number, s: ClientSession, reg: Registry, row: StationRow | undefined): void {
    const b = this.base, inv = s.open!.inventory, station = s.station!, tick = s.serverTick;
    f.add(b + WELL, K_PANEL, x, y, w, h, TK_WELL);
    const left = x + 12, inner = w - 24;
    let top = y + 10;
    this.offer = null;
    if (row) {
      const def = reg.defs[row.item] as ItemDef, q = row.slot < 0 ? -1 : inv.quality[row.slot]!;
      f.picture(b + PICTURE, left, top, 56, 56, TK_SMALL, "ui:inspect/" + reg.ids[row.item]);
      const name = row.slot < 0 ? upper(itemLabel(reg, row.item)) : `${(QUALITY_NAMES[q] || "Primitive").toUpperCase()} ${upper(itemLabel(reg, row.item))} BLUEPRINT`;
      words(f, b + NAME, left + 66, top + 2, inner - 66, TK_BIG, name);
      words(f, b + SUB, left + 66, top + 30, inner - 66, TK_SMALL, `${stationName(reg, reg.craftAt[row.item] ?? 0)} · ${clockWords(def.craft?.seconds ?? 0)} A UNIT`);
      top += 64;
      const count = BATCHES[this.batch] || row.can;
      const why = row.fired ? "MADE BY ITSELF WHILE IT RUNS" : row.why ? row.why.toUpperCase() : count > row.can ? "SHORT ON MATERIALS" : `${row.can} CAN BE MADE`;
      words(f, b + WHY, left, top, inner, row.why || count > row.can ? TK_WARN : TK_TEXT, why);
      top += 22;
      words(f, b + MAT_HEAD, left, top, inner * 0.6, TK_SMALL, "MATERIAL");
      words(f, b + MAT_HEAD + 1, left + inner * 0.6, top, inner * 0.18, TK_SMALL, "NEED");
      words(f, b + MAT_HEAD + 2, left + inner * 0.78, top, inner * 0.22, TK_SMALL, "IN STOCK");
      top += 18;
      const costs = reg.recipeOf[row.item] ?? [];
      for (let k = 0, j = 0; k + 1 < costs.length && j < MATERIALS_MOST; k += 2, j++) {
        const id = costs[k]!, needed = (count || 1) * (q < 0 ? costs[k + 1]! : blueprintCost(costs[k + 1]!, q)), have = holds(reg, inv, id);
        words(f, b + MATERIAL + j * 3, left, top, inner * 0.6, TK_TEXT, upper(ingredientLabel(reg, id)));
        f.text(b + MATERIAL + j * 3 + 1, left + inner * 0.6, top, inner * 0.18, TK_READ_RIGHT, String(needed));
        f.text(b + MATERIAL + j * 3 + 2, left + inner * 0.78, top, inner * 0.22, have < needed ? TK_ALARM : TK_READ_RIGHT, String(have)).style = have < needed ? TK_ALARM : TK_READ_RIGHT;
        top += 20;
      }
      top += 6;
      if (!row.fired) {
        const bw = 44;
        BATCHES.forEach((n, i) => key(f, b + BATCH + i, left + i * (bw + 4), top, bw, 30, n === 0 ? "ALL" : `×${n}`, true, this.batch === i));
        const qx = left + BATCHES.length * (bw + 4) + 4;
        key(f, b + QUEUE, qx, top, left + inner - qx, 30, count > 0 ? `QUEUE ${count}` : "QUEUE", !row.why && count > 0 && count <= row.can && count <= MAX_MAKE && !this.pending, false, TK_GO);
        top += 36;
        this.offer = supplyOffer(s, reg, row, count);
        if (this.offer) {
          key(f, b + SUPPLY, left, top, inner, 28, `SUPPLY ${this.offer.count} ${upper(itemLabel(reg, this.offer.item))} FROM YOUR BAG`, !this.pending);
          top += 34;
        }
      }
    } else words(f, b + NAME, left, top, inner, TK_SMALL, "NO RECIPE");
    if (this.note !== "") {
      words(f, b + NOTE, left, top, inner, TK_WARN, this.note);
      top += 20;
    }
    // The queue, then what is ready.
    top += 4;
    words(f, b + JOBS, left, top, inner, TK_HEAD, `QUEUE · ${station.jobs.length} / 8`);
    top += 18;
    station.jobs.slice(0, JOBS_MOST).forEach((job, i) => {
      if (top > y + h - 70) return;
      const when = job.doneAt > 0 ? clockWords((job.doneAt - tick) / TICK_RATE) : job.rest ? `NEEDS POWER · ${clockWords(job.rest / TICK_RATE)}` : "WAITING";
      words(f, b + JOB + i * 2, left, top, inner * 0.64, TK_TEXT, `${upper(itemLabel(reg, job.item))} ×${job.left}`);
      f.text(b + JOB + i * 2 + 1, left + inner * 0.64, top, inner * 0.36, TK_READ_RIGHT, when);
      top += 18;
    });
    if (station.jobs.length === 0) {
      words(f, b + JOB, left, top, inner, TK_SMALL, "EMPTY");
      top += 18;
    }
    top += 6;
    words(f, b + OUTS, left, top, inner, TK_HEAD, "READY");
    top += 18;
    const outs = this.outSlots(s, reg), own = s.inventory!;
    outs.forEach((slot, i) => {
      if (top > y + h - 30) return;
      f.picture(b + OUT + i * 3, left, top, 24, 24, TK_SMALL, "ui:inspect/" + reg.ids[inv.item[slot]!]);
      words(f, b + OUT + i * 3 + 1, left + 30, top + 4, inner - 110, TK_TEXT, `${upper(itemLabel(reg, inv.item[slot]!))} ×${inv.count[slot]}`);
      key(f, b + OUT + i * 3 + 2, left + inner - 70, top, 70, 24, "TAKE", own.free() >= 0);
      top += 28;
    });
    if (outs.length === 0) words(f, b + OUT + 1, left, top, inner, TK_SMALL, "NOTHING READY");
  }
}
