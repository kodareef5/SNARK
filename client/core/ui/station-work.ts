import { resourceHint } from "../../../shared/resource-hints.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import type { ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { stationMakes } from "../../../shared/content/kinds/stations.ts";
import { BOX_OPEN, BOX_SELF, CMD_CRAFT_AT, CMD_CRAFT_BLUEPRINT, CMD_MOVE, CMD_STRUCT, RESULT_OK } from "../../../shared/net/protocol.ts";
import { blueprintCost, FLAG_BLUEPRINT, QUALITY_NAMES } from "../../../shared/sim/items.ts";
import { group, holds } from "../../../shared/sim/alike.ts";
import { STRUCT_LIGHT } from "../../../shared/world/upkeep.ts";
import type { ClientSession } from "../session.ts";
import { ingredientLabel, itemLabel } from "./item-words.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { burnsIn, clockWords, cycleWords, gridWords, MAX_MAKE, type StationRow } from "./station.ts";
import type { TakeAll } from "./take-all.ts";
import { fitText, wrapText, K_PANEL, type UiFrame } from "./nodes.ts";
import { S_HUD_HIT, S_LABEL, S_PANEL } from "./style.ts";
import { RAIL_BAND } from "./rail-band.ts";

export const WORK = 23300;
export const WORK_STORE = WORK + 1;
export const WORK_COUNT = WORK + 3,
  WORK_CRAFT = WORK + 4;
const ALL_RECIPES = WORK + 5,
  LIGHT = WORK + 6,
  MATERIALS = WORK + 7;
const PATTERN = 1500000,
  OUTPUT = 1650000;
export const STATION_WORK_BANDS = [
  { from: WORK, count: 900 },
  { from: PATTERN, count: OUTPUT - PATTERN + 65536 },
];
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const sizes = [1, 5, 10, 0] as const;
type Box = NonNullable<ClientSession["open"]>;

/**
 * Asks the open station to make `n` of `row`: from the engram, or from the blueprint in its slot. Returns the command's
 * sequence number. `hear` hears the job asked for.
 */
export function craftRow(session: ClientSession, row: StationRow, n: number, hear?: (cue: string) => void): number {
  hear?.("craft/queue");
  return row.slot < 0
    ? session.command(CMD_CRAFT_AT, (w) => {
        w.u16(row.item);
        w.u8(n);
      })
    : session.command(CMD_CRAFT_BLUEPRINT, (w) => {
        w.bits(BOX_OPEN, 1);
        w.varint(row.slot);
        w.u8(n);
      });
}

/** Lights or puts out the station at `ref`, or turns it on or off. */
export function lightStation(session: ClientSession, ref: number): number {
  return session.command(CMD_STRUCT, (w) => {
    w.u32(ref);
    w.u8(STRUCT_LIGHT);
  });
}

/** Materials of the survivor's own that the station lacks for `count` of `row`: the first short one, from which slot to which, or null. */
export interface SupplyOffer {
  from: number;
  to: number;
  count: number;
  item: number;
}

export function supplyOffer(session: ClientSession, reg: Registry, row: StationRow, count: number): SupplyOffer | null {
  const inv = session.open!.inventory, own = session.inventory!, costs = row.auto?.needs ?? reg.recipeOf[row.item] ?? [];
  const q = row.slot < 0 ? -1 : inv.quality[row.slot]!;
  for (let k = 0; k + 1 < costs.length; k += 2) {
    const id = costs[k]!, needed = (count || 1) * (q < 0 ? costs[k + 1]! : blueprintCost(costs[k + 1]!, q)), available = holds(reg, inv, id);
    if (available >= needed) continue;
    // The material the recipe names first, then what stands for it: keratin is handed over where chitin is asked for.
    let from = -1;
    for (const kin of group(reg, id)) {
      from = own.item.subarray(0, own.bag).findIndex((it, s) => it === kin && !(own.flags[s]! & FLAG_BLUEPRINT));
      if (from >= 0) break;
    }
    const to = inv.free();
    if (from >= 0 && to >= 0) return { from, to, item: own.item[from]!, count: Math.min(needed - available, own.count[from]!) };
  }
  return null;
}

/** Moves an offer's materials from the survivor's own slots into the station, if they still lie where they were. Returns the sequence number, 0 for none. */
export function sendSupply(session: ClientSession, v: SupplyOffer): number {
  const own = session.inventory, box = session.open;
  if (!box || own?.item[v.from] !== v.item || box.inventory.item[v.to]) return 0;
  return session.command(CMD_MOVE, (w) => {
    w.bits(BOX_SELF, 1);
    w.varint(v.from);
    w.bits(BOX_OPEN, 1);
    w.varint(v.to);
    w.u16(v.count);
    w.u16(v.item);
  });
}

function recipeName(row: StationRow, reg: Registry, box: Box): string {
  const name = upper(itemLabel(reg, row.item));
  return row.slot < 0 ? name : (QUALITY_NAMES[box.inventory.quality[row.slot]!] || "Primitive") + " " + name + " blueprint";
}

export class StationWork {
  private box: Box | null = null;
  storage = false;
  private expanded = false;
  private choice: StationRow | undefined;
  /** The recipe under the mouse, whose recipe the panel shows while it is there. */
  private hovered: StationRow | undefined;
  private patterns: StationRow[] = [];
  private sourceRows?: StationRow[];
  private ranked: StationRow[] = [];
  private size = 0;
  private offer: SupplyOffer | null = null;
  private pending = 0;
  private feedback = "";

  bind(box: Box): void {
    if (box === this.box) return;
    this.box = box;
    this.size = 0;
    this.choice = this.hovered = undefined;
    this.expanded = this.storage = false;
    this.feedback = "";
    this.pending = 0;
  }

  /** True where the answer refused what was asked. */
  answer(seq: number, code: number): boolean {
    if (!seq || seq !== this.pending) return false;
    this.pending = 0;
    this.feedback = code === RESULT_OK ? "" : "The station could not complete that request.";
    return code !== RESULT_OK;
  }

  /** A mouse move over `key`: a recipe's button shows that recipe, anything else the chosen one. */
  hover(key: number): void {
    this.hovered = this.patternOf(key);
  }

  private patternOf(key: number): StationRow | undefined {
    return key >= PATTERN && key < OUTPUT && (key - PATTERN) % 3 === 0 ? this.patterns[(key - PATTERN) / 3] : undefined;
  }

  /** Whether A or E has a recipe to act on: the one under the mouse, or the one whose button has the focus. */
  over(focus: number): boolean {
    return !this.storage && !!(this.hovered ?? this.patternOf(focus));
  }

  /** A or E over a recipe: queues as many as can be made (`n` 0) or `n`, and chooses it. */
  queue(session: ClientSession, focus: number, n: number, rows: () => StationRow[], hear?: (cue: string) => void): void {
    const target = this.hovered ?? this.patternOf(focus);
    const row = target && rows().find((r) => r.slot === target.slot && r.item === target.item);
    if (!row || row.fired || row.why || this.pending) return;
    const units = Math.min(n || row.can, MAX_MAKE);
    this.choice = row;
    if (units >= 1 && units <= row.can) this.pending = craftRow(session, row, units, hear);
  }

  private fuelled(session: ClientSession, reg: Registry): boolean {
    const inv = session.open!.inventory;
    return inv.item.some((id, s) => id !== 0 && !(inv.flags[s]! & FLAG_BLUEPRINT) && burnsIn(reg, session.station!.kind, id));
  }

  draw(f: UiFrame, session: ClientSession, reg: Registry, rows: StationRow[], touch: boolean): void {
    const station = session.station!,
      box = session.open!,
      inv = box.inventory,
      own = session.inventory!;
    this.bind(box);
    // Learned rows lead the shortlist, with the items the station can make now first.
    if (rows !== this.sourceRows) {
      this.sourceRows = rows;
      this.ranked = rows.toSorted((a, b) => +b.learned - +a.learned || +!b.why - +!a.why);
    }
    const ranked = this.ranked;
    const row = rows.find((r) => r.item === this.choice?.item && r.slot === this.choice.slot) ?? ranked[0];
    this.choice = row;
    this.patterns = this.expanded ? ranked : ranked.slice(0, 3);
    if (row && !this.patterns.includes(row)) this.patterns = [...this.patterns.slice(0, 2), row];
    const kind = station.kind,
      base = reg.stationBase[kind] || kind;
    const source = upper(box.name || itemLabel(reg, base).replaceAll("_", " "));
    const tick = session.serverTick,
      lights = !!reg.lights[kind],
      lit = !!reg.burning[kind],
      powered = !!reg.powered[kind];
    const count = row?.fired ? 1 : sizes[this.size] || (row?.can ?? 0);
    const mobile = f.width * f.unit < 642;
    const top = Math.max(RAIL_BAND + 8, f.height * f.unit < 520 ? 12 : mobile ? Math.min(80, f.height * f.unit * 0.09) : Math.min(155, f.height * f.unit * 0.15));
    const { x, y, w, u } = panelBox(f, 608, false, top);
    const inner = w - 32 * u,
      left = x + 16 * u,
      right = left + inner;
    const start = f.count;
    let word = WORK + 60;
    const text = (xx: number, yy: number, ww: number, value: string, muted = false) =>
      panelWords(f, word++, xx, yy, ww, value, muted ? "muted" : "label");
    const heading = (xx: number, yy: number, ww: number, value: string) => {
      const n = text(xx, yy, ww, value);
      n.panelClass = "panel-label station-heading";
      return n;
    };
    const inline = mobile || this.expanded;
    const listW = mobile ? inner : inner * 0.36;
    const headerH = (inline ? 66 : 124) * u;
    panelField(f, WORK + 10, x, y, w, headerH, true);
    text(left + 5 * u, y + 8 * u, inner - 90 * u, "Crafting station").panelClass = "wreck-eyebrow";
    panelWords(f, WORK + 11, left + 5 * u, y + 29 * u, inner - 90 * u, source, "title");
    panelButton(f, WORK_STORE, right - 74 * u, y + 12 * u, 74 * u, 44 * u, "Storage").panelClass = "station-link panel-label";
    const reason =
      this.feedback ||
      (row?.fired
        ? "Automatic recipe"
        : row?.why || (count > (row?.can ?? 0) ? "Short on materials" : row ? row.can + " can be made" : "No recipes"));
    const toolW = 184 * u;
    const queueActions = (at: number): number => {
      if (row && !row.fired) {
        const width = inline ? listW : toolW;
        const end = inline ? left + width : right;
        const batchW = 82 * u, gap = 6 * u, queueW = width - batchW - gap;
        const batchLabel = sizes[this.size] ? "Batch " + sizes[this.size] : "Batch all";
        const batch = panelButton(f, WORK_COUNT, end - width, at, batchW, 44 * u, batchLabel);
        batch.label = "Change batch size. " + batchLabel;
        const verb = count ? "Queue " + count : "Queue";
        const command = verb + " · " + upper(itemLabel(reg, row.item));
        const queue = panelButton(
          f, WORK_CRAFT, end - queueW, at, queueW, 44 * u,
          mobile ? fitText(command, queueW - 20 * u, S_HUD_HIT) : verb,
          !row.why && count > 0 && count <= row.can && count <= MAX_MAKE && !this.pending,
        );
        queue.label = verb + " · " + recipeName(row, reg, box);
        if (queue.interactive) queue.panelClass += " panel-advance";
        at += 49 * u;
      }
      if (inline) {
        text(left, at, listW, upper(reason), true);
        at += 26 * u;
      }
      return at;
    };
    if (!inline) {
      const bar = f.add(WORK + 13, K_PANEL, x, y + 66 * u, w, 58 * u, S_PANEL);
      bar.panelClass = "wreck-toolbar";
      const nameW = row && !row.fired ? inner - toolW - 8 * u : inner;
      heading(left, y + 69 * u, nameW, row ? recipeName(row, reg, box) : "Station");
      text(left, y + 96 * u, nameW, upper(reason), true);
      queueActions(y + 73 * u);
    }
    const body = panelField(f, WORK + 14, x, y + headerH, w, 1);
    let cy = y + headerH + 13 * u;
    if (reg.stationGrid[kind]) {
      text(left, cy, inner, gridWords(lit));
      cy += 33 * u;
    } else if (lights) {
      const fuel = this.fuelled(session, reg);
      const seconds = station.out > tick ? clockWords((station.out - tick) / TICK_RATE) : "";
      text(
        left,
        cy + 10 * u,
        inner - 110 * u,
        lit ? (seconds ? "Fuel lasts " + seconds : "Burning") : fuel ? "Fuel ready" : "Fuel required",
      );
      panelButton(
        f,
        LIGHT,
        right - 102 * u,
        cy,
        102 * u,
        44 * u,
        lit ? (powered ? "Turn off" : "Put out") : powered ? "Turn on" : "Light",
        lit || fuel,
      );
      cy += 51 * u;
    }
    const recipeX = mobile ? left : left + listW + 14 * u,
      recipeW = right - recipeX;
    let detailTop = cy;
    heading(left, cy, listW, "Recipes");
    cy += 29 * u;
    const tabs = mobile && !this.expanded;
    const cellW = tabs ? (listW - 8 * u) / 3 : listW;
    const listTop = cy;
    this.patterns.forEach((r, idx) => {
      const px = left + (tabs ? idx * (cellW + 4 * u) : 0),
        py = cy;
      const bh = (tabs ? 70 : 50) * u;
      const button = panelButton(f, PATTERN + idx * 3, px, py, cellW, bh, "", true, r === row);
      button.label = recipeName(r, reg, box);
      button.panelClass = r === row ? "panel-slot station-selected" : "panel-slot";
      // A recipe that cannot be made now is dark, as in ARK, its picture and name with it.
      const dim = !r.fired && (r.why || r.can < 1) ? 0.45 : 1;
      button.alpha = dim;
      const art = tabs ? 35 * u : 34 * u;
      const picture = f.picture(
        PATTERN + idx * 3 + 1,
        tabs ? px + (cellW - art) / 2 : px + 6 * u,
        py + (tabs ? 4 : 8) * u,
        art,
        art,
        S_LABEL,
        "ui:inspect/" + reg.ids[r.item],
      );
      if (picture) picture.alpha = dim;
      const t = panelWords(
        f,
        PATTERN + idx * 3 + 2,
        tabs ? px + 3 * u : px + 45 * u,
        py + (tabs ? 42 : 13) * u,
        tabs ? cellW - 6 * u : cellW - 48 * u,
        recipeName(r, reg, box),
      );
      t.panelClass = tabs ? "panel-label station-tab" : "panel-label";
      t.alpha = dim;
      if (!tabs) {
        cy += bh + 4 * u;
        if (inline && r === row) {
          detailTop = py;
          cy = queueActions(cy);
        }
      }
    });
    if (tabs && row) cy = queueActions(listTop + 74 * u);
    if (rows.length > 3) {
      panelButton(f, ALL_RECIPES, left, cy, listW, 44 * u, this.expanded ? "Fewer recipes" : "All " + rows.length + " recipes").panelClass =
        "station-link panel-label";
      cy += 48 * u;
    }
    const listBottom = cy;
    let ry = mobile ? cy + 5 * u : detailTop;
    this.offer = null;
    const hovered = this.hovered && rows.find((r) => r.item === this.hovered!.item && r.slot === this.hovered!.slot);
    const shown = hovered ?? row,
      units = shown === row ? count || 1 : 1;
    if (shown) {
      const def = reg.defs[shown.item] as ItemDef,
        q = shown.slot < 0 ? -1 : inv.quality[shown.slot]!;
      const drawing = f.add(WORK + 15, K_PANEL, recipeX, ry, recipeW, 118 * u, S_PANEL);
      drawing.panelClass = "station-drawing";
      text(recipeX + 12 * u, ry + 8 * u, recipeW * 0.48, "Recipe").panelClass = "wreck-eyebrow";
      const name = heading(recipeX + 12 * u, ry + 34 * u, recipeW * 0.51, upper(itemLabel(reg, shown.item)));
      name.panelClass = "panel-label station-product";
      const auto = shown.auto;
      const rate = auto && (auto.batches > 1 || reg.stationGrid[kind]) ? `Up to ${auto.batches * auto.makes} / ${cycleWords(auto.seconds)}` :
        clockWords(auto?.seconds ?? def.craft!.seconds) + " / unit";
      text(recipeX + 12 * u, ry + 86 * u, recipeW * 0.48, rate, true);
      f.picture(
        WORK + 16,
        recipeX + recipeW * 0.57,
        ry + 6 * u,
        Math.min(105 * u, recipeW * 0.38),
        105 * u,
        S_LABEL,
        "ui:inspect/" + reg.ids[shown.item],
      );
      ry += 125 * u;
      const needX = recipeX + recipeW * 0.56,
        haveX = recipeX + recipeW * 0.78;
      text(recipeX + 4 * u, ry, recipeW * 0.54, auto && reg.stationGrid[kind] ? `To make ${auto.makes}` : "Materials", true);
      text(needX, ry, recipeW * 0.18, "Need", true);
      text(haveX, ry, recipeW * 0.22, "In stock", true);
      ry += 23 * u;
      const costs = shown.auto?.needs ?? reg.recipeOf[shown.item]!;
      for (let k = 0; k + 1 < costs.length; k += 2) {
        const id = costs[k]!,
          needed = units * (q < 0 ? costs[k + 1]! : blueprintCost(costs[k + 1]!, q));
        const available = holds(reg, inv, id);
        f.picture(word++, recipeX + 2 * u, ry, 22 * u, 22 * u, S_LABEL, "ui:inspect/" + reg.ids[id]);
        text(recipeX + 28 * u, ry, recipeW * 0.54 - 28 * u, upper(ingredientLabel(reg, id)));
        text(needX, ry, recipeW * 0.18, String(needed));
        const value = text(haveX, ry, recipeW * 0.22, String(available));
        if (available < needed) value.panelClass = "station-short panel-label";
        ry += 26 * u;
        const hint = available + (session.inventory ? holds(reg, session.inventory, id) : 0) < needed && resourceHint(reg.ids[id]!);
        if (hint) {
          const lines: string[] = [];
          wrapText(hint, recipeW - 4 * u, S_LABEL, lines);
          for (const line of lines) {
            text(recipeX + 4 * u, ry, recipeW - 4 * u, line, true);
            ry += 22 * u;
          }
        }
      }
      this.offer = shown === row ? supplyOffer(session, reg, row, count) : null;
      if (this.offer) {
        const offer = this.offer;
        panelButton(f, MATERIALS, recipeX, ry, recipeW, 44 * u, "Supply " + offer.count + " " + itemLabel(reg, offer.item), !this.pending);
        ry += 49 * u;
      }
    } else {
      text(
        recipeX,
        ry,
        recipeW,
        /(?:cooking_pot|industrial_cooker)/.test(reg.ids[base]!) ? "Place ingredients in storage to cook." : "No recipes at this station.",
        true,
      );
      ry += 32 * u;
    }
    cy = Math.max(ry, listBottom) + 14 * u;
    heading(left, cy, inner, "Work queue · " + station.jobs.length + " / 8");
    cy += 26 * u;
    if (!station.jobs.length && !station.lanes.length) {
      text(left, cy, inner, "Queue empty", true);
      cy += 25 * u;
    }
    for (const job of station.jobs) {
      const when =
        job.doneAt > 0
          ? clockWords((job.doneAt - tick) / TICK_RATE)
          : job.rest
            ? "Needs fuel · " + clockWords(job.rest / TICK_RATE)
            : "Waiting";
      text(left, cy, inner * 0.67, upper(itemLabel(reg, job.item)) + " ×" + job.left);
      text(left + inner * 0.68, cy, inner * 0.31, when, true);
      cy += 25 * u;
    }
    for (const lane of station.lanes) {
      const reason = rows.find((r) => r.item === lane.item)?.why;
      const status = lane.doneAt ? clockWords((lane.doneAt - tick) / TICK_RATE) : !lit ? "Waiting for fire" : reason || "Waiting for room";
      text(left, cy, inner * 0.55, upper(itemLabel(reg, lane.item)));
      text(left + inner * 0.55, cy, inner * 0.45, upper(status), true);
      cy += 25 * u;
    }
    cy += 9 * u;
    heading(left, cy, inner, "Output");
    cy += 27 * u;
    let any = false;
    for (let i = 0; i < inv.cap; i++) {
      const item = inv.item[i]!;
      if (!item || !stationMakes(reg, kind, item) || inv.flags[i]! & FLAG_BLUEPRINT) continue;
      any = true;
      f.picture(word++, left, cy + 5 * u, 34 * u, 34 * u, S_LABEL, "ui:inspect/" + reg.ids[item]);
      text(left + 42 * u, cy + 11 * u, inner - 130 * u, upper(itemLabel(reg, item)) + " ×" + inv.count[i]);
      panelButton(f, OUTPUT + i, right - 70 * u, cy, 70 * u, 44 * u, "Take", own.free() >= 0);
      cy += 48 * u;
    }
    if (!any) {
      text(left, cy, inner, "Nothing ready to collect", true);
      cy += 25 * u;
    }
    const bottom = cy + 16 * u;
    body.h = bottom - body.y;
    const id =
      reg.ids[base] === "core:smithy"
        ? "smithy"
        : /(?:cooking_pot|industrial_cooker)/.test(reg.ids[base]!)
          ? "cooking-pot"
          : powered
            ? "powered-station"
            : "processing";
    finishPanel(f, id, source, start, bottom, touch);
    f.panelPage!.visit = box;
  }

  /** `hear` hears the box's contents shown as a tab, and a job asked for. */
  click(key: number, session: ClientSession, reg: Registry, taking: TakeAll, rows: () => StationRow[], hear?: (cue: string) => void): boolean {
    const box = session.open,
      station = session.station;
    if (!box || !station || box !== this.box) return false;
    if (key === WORK_STORE) {
      if (!this.storage) hear?.("tab");
      this.storage = true;
      return true;
    }
    if (this.storage) return false;
    if (key === ALL_RECIPES) {
      this.expanded = !this.expanded;
      return true;
    }
    if (key === WORK_COUNT) {
      this.size = (this.size + 1) % sizes.length;
      return true;
    }
    if (key >= PATTERN && key < OUTPUT && (key - PATTERN) % 3 === 0) {
      const choice = this.patterns[(key - PATTERN) / 3];
      if (choice) {
        this.choice = choice;
        this.feedback = "";
      }
      return true;
    }
    if (key >= OUTPUT && key < OUTPUT + box.inventory.cap) {
      taking.one(session, key - OUTPUT);
      return true;
    }
    if (key === LIGHT) {
      if (!reg.stationGrid[station.kind] && reg.lights[station.kind] && (reg.burning[station.kind] || this.fuelled(session, reg))) lightStation(session, station.ref);
      return true;
    }
    if (key === MATERIALS) {
      if (this.offer && !this.pending) this.pending = sendSupply(session, this.offer);
      return true;
    }
    if (key !== WORK_CRAFT) return false;
    const row = rows().find((r) => r.slot === this.choice?.slot && r.item === this.choice.item);
    if (!row || row.fired || row.why || this.pending) return true;
    const n = sizes[this.size] || row.can;
    if (n < 1 || n > row.can || n > MAX_MAKE) return true;
    this.pending = craftRow(session, row, n, hear);
    return true;
  }
}
