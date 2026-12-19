// The stat sheets: the survivor's, on P and beside the bag on I, and a tame's, at the head of its column. One drawer for
// both, built from the glass panel parts. Every number on them is the server's.

import type { SpeciesDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { STAT_NAMES } from "../../../shared/sim/genome.ts";
import { STAMINA_UNITS } from "../../../shared/sim/character.ts";
import { ARMOR_SLOTS, QUALITY_MUL, QUALITY_NAMES, WARDROBE_NAMES, WARDROBE_SLOTS, type Inventory } from "../../../shared/sim/items.ts";
import { V_FOOD, V_HEALTH, V_OXYGEN, V_TORPOR, V_WATER } from "../../../shared/sim/vitals.ts";
import { careText } from "../hud.ts";
import { levelTable, xpText } from "../hud/level.ts";
import type { ClientSession, Subject } from "../session.ts";
import { FIGURE_DIAL, FIGURE_KEY, figureBox } from "./figure-box.ts";
import { itemLabel, waitWords } from "./item-words.ts";
import { K_BAR, K_BUTTON, K_INPUT, K_PANEL, fitText, textWidth, type UiFrame } from "./nodes.ts";
import { panelButton, panelField, panelWords } from "./panel-layout.ts";
import { panelClearance } from "./panel-page.ts";
import { S_HUD_HIT, S_INPUT, S_LABEL, S_MENU_HEADING, S_MENU_NOTE, S_OXYGEN } from "./style.ts";

/** The inventory's sheet keys, and the character screen's: SHEET_SPAN from each. */
export const SHEET_BAG = 15000000;
export const SHEET_CHAR = 15100000;
export const SHEET_SPAN = 4000;
/** From a sheet's base: the title, which a press renames a tame by, and the field the new name is typed in, then Save. */
export const SHEET_NAME = 1, SHEET_NAME_INPUT = 2, SHEET_NAME_SAVE = 3;
/** From a sheet's base, plus a stat's index in STAT_NAMES: its "+". */
export const SHEET_PLUS = 100;
/** From a sheet's base, plus a slot's place around the survivor's figure: armour, then clothes. */
export const SHEET_SLOT = 200;
/** From a sheet's base: a slot's picture and words, a stat's row, a fact's line, the head's parts. */
const SLOT_PARTS = 300, ROW = 400, FACT = 600, HEAD = 10, ARMOR = 40;

const ARMOR_WORDS = ["Head", "Torso", "Hands", "Legs", "Feet"];
const STAGE_WORDS = ["Baby", "Juvenile", "Adolescent", "Adult"];
/** Stats in ARK's order. Fortitude and temperature are not shown. */
const SURVIVOR_ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 10, 8];
const TAME_ORDER = [0, 1, 2, 3, 5, 6, 7, 8];
const TORPIDITY = 8;
/** The glass icon a stat's row shows, where there is one. */
const STAT_ICONS: Readonly<Record<number, string>> = { 0: "health", 1: "stamina", 2: "oxygen", 3: "food", 4: "water", 5: "weight", 8: "torpor" };

export interface SheetStat {
  stat: number;
  now: number;
  /** -1 for a stat shown as a percent of its base. */
  max: number;
  /** Its points: wild, mutated and tamed for a tame, those spent for the survivor. */
  split: string;
  plus: boolean;
  /** What a point adds, for the "+"'s hover: "+10%", or "". */
  gain: string;
}

export interface SheetSlot {
  /** The node's key; a press on it is the caller's. */
  key: number;
  /** What is in it, as a picture's name, or "" when it is empty. */
  picture: string;
  label: string;
  /** What is in it: its quality, which tints the tile, and its armour, written small in a corner ("" for none). */
  quality?: number;
  note?: string;
}

export interface Sheet {
  eyebrow: string;
  name: string;
  /** Sex and stage, or "". */
  tags: string;
  level: number;
  /** Experience now, the threshold of this level and of the next; `to` is -1 with no level ahead, -2 for no bar. */
  xp: number;
  from: number;
  to: number;
  points: number;
  /** What a point is called on this sheet: "point" or "level". */
  pointWord: string;
  /** The picture the figure's place shows until it draws the body, and the words where that picture is missing. */
  figure: string;
  figureWords: string;
  slots: SheetSlot[];
  /** How many of `slots` stand left of the figure; the rest stand right, and `under` of them in a row below it. */
  left: number;
  under: number;
  /** The line under the figure and its slots: the survivor's armour, or a tame's saddle. */
  armor?: [string, string];
  stats: SheetStat[];
  /** Label and value lines under the stats. */
  facts: [string, string][];
  /** A row of buttons under the facts: the caller's key, its words, and whether it is lit. */
  actions: { key: number; text: string; lit?: boolean; wide?: boolean }[];
  rename: boolean;
}

const TENTHS = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const WHOLE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** One decimal under ten thousand, none above, as ARK's sheet reads. A number not sent shows as 0. */
function one(n: number): string {
  const v = Number.isFinite(n) ? n : 0;
  return (v < 1e4 ? TENTHS : WHOLE).format(v);
}
const title = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const percent = (n: number): string => Math.round(n * 100) + "%";

/** The armour a piece or a saddle of `quality` gives, as the server counts it (server/combat.ts), or 0. */
export function pieceArmor(reg: Registry, item: number, quality: number): number {
  return (reg.armor[item]! || reg.saddleArmor[item]!) * (QUALITY_MUL[quality] ?? 1);
}

/** An armour number as the sheet and the item card write it: "62.5". */
export const armorText = (n: number): string => one(n);

/** The class a tile of `quality` takes, which tints it with ARK's colour for that tier. */
export const qualityClass = (quality: number): string => (quality > 0 ? ` quality-${quality}` : "");

/** A quality's name with a capital: "Mastercraft". */
export const qualityWord = (quality: number): string => title(QUALITY_NAMES[quality] ?? QUALITY_NAMES[0]!);

/** The survivor's armour: every worn piece not worn out, scaled by its quality. */
export function wornArmor(reg: Registry, inv: Inventory): number {
  let sum = 0;
  for (let k = 0; inv.armor >= 0 && k < ARMOR_SLOTS; k++) if (inv.item[inv.armor + k] && inv.dur[inv.armor + k]! > 0) sum += pieceArmor(reg, inv.item[inv.armor + k]!, inv.quality[inv.armor + k]!);
  return sum;
}

/** A stat's words, as its row shows them: "Health", "Melee". */
export function statWord(stat: number): string {
  return stat === 7 ? "Speed" : stat === TORPIDITY ? "Torpidity" : title(STAT_NAMES[stat]!);
}

/** The words of a stat's value: "1,240.5 / 1,240.5", or "112.5%". */
export function statText(s: SheetStat): string {
  return s.max < 0 ? one(s.now * 100) + "%" : `${one(s.now)} / ${one(s.max)}`;
}

/** The share a point adds to `stat` of `kind`, or 0 if a point does not raise it: the server's rule (server/progression.ts spend). */
function pointShare(reg: Registry, kind: number, stat: number): number {
  const curve = (reg.defs[kind] as SpeciesDef | null)?.stats?.[STAT_NAMES[stat]!];
  return curve && curve[2] > 0 ? curve[2] : 0;
}

/** The tames' experience table, or the survivors' where content has none of its own. */
function tameTable(reg: Registry): readonly number[] | null {
  for (const d of reg.defs) if (d?.type === "levels") return d.tame?.xp ?? d.xp;
  return null;
}

/**
 * Points asked for and not yet answered, so a quick hand on "+" spends none the server has not got. The count clears
 * when the server next says how many are left (progress.version).
 */
export class SpendCounter {
  private asked = 0;
  private version = -1;

  left(p: { statPoints: number; version?: number }): number {
    if ((p.version ?? 0) !== this.version) [this.asked, this.version] = [0, p.version ?? 0];
    return Math.max(0, p.statPoints - this.asked);
  }

  /** One more point asked for; true if it was the last. */
  ask(p: { statPoints: number; version?: number }): boolean {
    const left = this.left(p);
    if (left > 0) this.asked++;
    return left === 1;
  }
}

/** The survivor's sheet. `points` is what is left to spend; `facts` false leaves out the lines the character screen has. */
export function survivorSheet(s: ClientSession, reg: Registry, base: number, name: string, points: number, facts = true): Sheet {
  const p = s.progress, table = levelTable(reg), v = s.vitals, tick = s.serverTick;
  const own = s.inventory;
  const vital = (i: number): [number, number] => (s.hasVitals ? [v.at(i, tick) / 1e6, v.max[i]! / 1e6] : [0, 0]);
  const load = s.carryWeight ?? [0, 0];
  // Riding, the predicted body and its stamina are the mount's.
  const stamina: [number, number] = s.driving >= 0 || !s.own ? [0, 0] : [s.own.stamina / STAMINA_UNITS, s.own.staminaMax];
  const values: Record<number, [number, number]> = {
    0: vital(V_HEALTH), 1: stamina, 2: vital(V_OXYGEN), 3: vital(V_FOOD), 4: vital(V_WATER), 5: load,
    6: [p.melee, -1], 7: [p.speed, -1], 10: [p.crafting, -1], 8: vital(V_TORPOR),
  };
  const stats = SURVIVOR_ORDER.map((stat): SheetStat => {
    const share = pointShare(reg, s.ownKind, stat);
    return {
      stat, now: values[stat]![0], max: values[stat]![1], split: share ? `${p.spent?.[stat] ?? 0} spent` : "",
      plus: share > 0 && points > 0, gain: share ? `+${Math.round(share * 1000) / 10}%` : "",
    };
  });
  const slots = own && own.armor >= 0 ? wornSlots(reg, own, base) : [];
  const job = p.jobs[0];
  return {
    eyebrow: "Survivor", name: name || "Survivor", tags: "", level: p.level, xp: p.xp, from: table?.[p.level - 1] ?? 0, to: table?.[p.level] ?? -1,
    points, pointWord: "point", figure: "ui:glass-survivor", figureWords: "Survivor", slots, left: slots.length ? 3 : 0, under: slots.length ? WARDROBE_SLOTS : 0, stats,
    armor: own && own.armor >= 0 ? ["Armour", armorText(wornArmor(reg, own))] : undefined,
    facts: facts ? [["Engram points", String(p.engramPoints)], ["Crafting", job ? `${itemLabel(reg, job.item)}, ${p.jobs.reduce((n, j) => n + j.left, 0)} to go` : "nothing"]] : [],
    actions: [], rename: false,
  };
}

/** The survivor's slots around the figure: the armour, then the clothes, each with its quality and its armour. */
function wornSlots(reg: Registry, own: Inventory, base: number): SheetSlot[] {
  const slot = (at: number, k: number, label: string): SheetSlot => {
    const item = own.item[at]!, armor = item ? pieceArmor(reg, item, own.quality[at]!) : 0;
    return { key: base + SHEET_SLOT + k, picture: item ? "ui:inspect/" + reg.ids[item] : "", label, quality: item ? own.quality[at]! : 0, note: armor > 0 ? armorText(armor) : "" };
  };
  const out: SheetSlot[] = [];
  for (let k = 0; k < ARMOR_SLOTS; k++) out.push(slot(own.armor + k, k, ARMOR_WORDS[k]!));
  for (let k = 0; k < WARDROBE_SLOTS; k++) out.push(slot(own.wardrobe + k, ARMOR_SLOTS + k, title(WARDROBE_NAMES[k]!)));
  return out;
}

/** A tame's saddle slot, keyed `key`, and its line: the saddle's quality and armour. */
function saddleSlot(subject: Subject, reg: Registry, key: number): { slot: SheetSlot; line: [string, string] } {
  const item = subject.saddle ?? 0, quality = subject.saddleQuality ?? 0, armor = item ? pieceArmor(reg, item, quality) : 0;
  const picture = item ? "ui:inspect/" + reg.ids[item] : subject.saddled ? "ui:glass-kit" : "";
  const words = item ? `${qualityWord(quality)} · ${armorText(armor)} armour` : subject.saddled ? "Worn" : "None";
  // Its armour is in the line, not on the slot, where the small slot would hide the saddle's picture.
  return { slot: { key, picture, label: "Saddle", quality: item ? quality : 0 }, line: ["Saddle", words] };
}

/**
 * A tame's sheet, or one being tamed. `kind` is its species, `name` what it is called; `saddleKey` the key its saddle's
 * slot takes. Without the newer numbers (an older subject) its rows show 0.
 */
export function tameSheet(subject: Subject, reg: Registry, kind: number, name: string, saddleKey: number, tick: number): Sheet {
  const species = itemLabel(reg, kind);
  const grown = subject.stage >= 3;
  const tags = subject.breeds ? (subject.female ? "Female" : "Male") : "";
  const values: Record<number, [number, number]> = {
    0: [subject.healthNow, subject.healthMax], 1: [subject.staminaNow, subject.staminaMax], 2: [subject.oxygenNow, subject.oxygenMax],
    3: [subject.foodNow, subject.foodMax], 5: [subject.load, subject.capacity], 6: [subject.melee, -1], 7: [subject.speed, -1],
    8: [subject.torporNow, subject.torporMax],
  };
  const mine = subject.owned && !subject.taming;
  const def = reg.defs[kind] as SpeciesDef | null;
  const stats: SheetStat[] = [];
  for (const stat of TAME_ORDER) {
    if (stat !== TORPIDITY && def?.stats && !def.stats[STAT_NAMES[stat]!]) continue;
    const [now, max] = values[stat]!;
    const split = stat === TORPIDITY ? "" : `${subject.wild?.[stat] ?? 0} + ${subject.mutated?.[stat] ?? 0}m + ${subject.tamed?.[stat] ?? 0}`;
    const plus = stat !== TORPIDITY && mine && subject.points > 0 && (subject.tamed?.[stat] ?? 0) < 255 && pointShare(reg, kind, stat) > 0;
    stats.push({ stat, now: now ?? 0, max: max ?? (stat === 6 || stat === 7 ? -1 : 0), split, plus, gain: "" });
  }
  const table = tameTable(reg), xp = subject.xp ?? 0;
  let from = 0;
  for (const t of table ?? []) if (t <= xp) from = t;
  const to = (subject.nextXp ?? 0) > from ? subject.nextXp : -1;
  const facts: [string, string][] = [];
  if (subject.taming) facts.push(["Taming", percent(subject.progress)], ["Effectiveness", percent(subject.te)]);
  else {
    if (!grown) facts.push(["Maturity", `${STAGE_WORDS[subject.stage] ?? ""} · ${percent(subject.maturity)}`]);
    if (subject.mating) facts.push(["Mating", subject.wait ? "Ready in " + waitWords(subject.wait) : percent(subject.mate)]);
    const on = subject.imprinter ? ` on ${subject.imprinter}` : "";
    facts.push(["Taming effectiveness", percent(subject.te)], ["Imprint", percent(subject.imprint ?? 0) + on]);
    const care = !grown && subject.want ? careText(reg, subject, tick) : "";
    if (care) facts.push(["Care", care]);
    facts.push(["Mutations", `${subject.mutMat ?? 0} mother's side · ${subject.mutPat ?? 0} father's side`]);
    if (subject.mother || subject.father) facts.push(["Parents", `${subject.mother || "unknown"} and ${subject.father || "unknown"}`]);
  }
  // Only a species some saddle fits has the slot.
  const saddle = mine && reg.saddleFits.indexOf(reg.family[kind]!) > 0 ? saddleSlot(subject, reg, saddleKey) : null;
  return {
    eyebrow: subject.taming ? "Taming" : mine ? "Creature" : "Creature, not yours", name: name || title(species), tags,
    level: subject.level, xp, from, to: mine ? to : -2, points: mine ? subject.points : 0, pointWord: "level",
    figure: "ui:inspect/" + reg.ids[kind], figureWords: title(species), slots: saddle ? [saddle.slot] : [],
    left: saddle ? 1 : 0, under: 0, stats, facts, actions: [], rename: mine, armor: saddle?.line,
  };
}

/**
 * The sheet's head: a glass header from `y`, `w` wide. A tame's name is a button that renames it; while `typed` is not
 * null a field stands in its place. Returns its bottom.
 */
export function sheetHead(f: UiFrame, sheet: Sheet, base: number, x: number, y: number, w: number, u: number, typed: string | null): number {
  const pad = 16 * u, left = x + pad, inner = w - 2 * pad, right = left + inner, h = (sheet.to === -2 && !sheet.points ? 76 : 100) * u;
  panelField(f, base + HEAD, x, y, w, h, true);
  const tagW = sheet.tags ? Math.min(inner * .4, textWidth(sheet.tags, S_MENU_NOTE) + 4) : 0;
  const eyeW = inner - tagW - 8 * u;
  panelWords(f, base + HEAD + 1, left, y + 5 * u, eyeW, fitText(sheet.eyebrow, eyeW, S_MENU_NOTE), "muted").panelClass += " wreck-eyebrow";
  if (sheet.tags) panelWords(f, base + HEAD + 2, right - tagW, y + 5 * u, tagW, fitText(sheet.tags, tagW, S_MENU_NOTE), "muted");
  const level = `Level ${sheet.level}`, lw = textWidth(level, S_LABEL) + 6;
  panelWords(f, base + HEAD + 3, right - lw, y + 36 * u, lw, level);
  const nameW = inner - lw - 8 * u;
  if (typed !== null) {
    const save = 72 * u;
    const field = f.add(base + SHEET_NAME_INPUT, K_INPUT, left, y + 28 * u, nameW - save - 5 * u, 40 * u, S_INPUT);
    field.panelClass = "panel-search";
    field.label = "New name";
    field.text = typed;
    field.interactive = true;
    panelButton(f, base + SHEET_NAME_SAVE, left + nameW - save, y + 28 * u, save, 40 * u, "Save");
  } else {
    const name = fitText(sheet.name, nameW, S_MENU_HEADING);
    panelWords(f, base + HEAD + 4, left, y + 28 * u, nameW, name, "title");
    if (sheet.rename) {
      const hit = f.add(base + SHEET_NAME, K_BUTTON, left, y + 28 * u, Math.min(nameW, textWidth(name, S_MENU_HEADING) + 12 * u), 36 * u, S_HUD_HIT);
      hit.label = "Rename " + sheet.name;
      hit.interactive = true;
    }
  }
  if (h < 100 * u) return y + h;
  const words = sheet.points > 0 ? `${sheet.points} ${sheet.pointWord}${sheet.points === 1 ? "" : "s"} to spend` : "";
  const pw = words ? Math.min(inner * .45, textWidth(words, S_LABEL) + 6) : 0;
  if (words) panelWords(f, base + HEAD + 7, right - pw, y + 70 * u, pw, fitText(words, pw, S_LABEL)).panelClass += " panel-warn";
  if (sheet.to !== -2) {
    const barW = Math.min(inner * .4, 200 * u), room = inner - barW - 8 * u - (pw ? pw + 8 * u : 0);
    const xp = sheet.to > sheet.from ? `${xpText(sheet.xp)} / ${xpText(sheet.to)} xp` : `${xpText(sheet.xp)} xp`;
    f.add(base + HEAD + 5, K_BAR, left, y + 81 * u, barW, 4 * u, S_OXYGEN).value = sheet.to > sheet.from ? Math.max(0, Math.min(1, (sheet.xp - sheet.from) / (sheet.to - sheet.from))) : 1;
    if (room > 30 * u) panelWords(f, base + HEAD + 6, left + barW + 8 * u, y + 72 * u, room, fitText(xp, room, S_MENU_NOTE), "muted");
  }
  return y + h;
}

/**
 * The figure's rect at x, y, `w` wide and at least `beside` slot rows tall, and never under six: the live figure
 * (figure-box.ts), the survivor's or a tame's, which shows its picture, or else its words, until the figure comes. A
 * tame's sheet is told by its species' inspect picture. Returns its height.
 */
function figureRect(f: UiFrame, sheet: Sheet, base: number, x: number, y: number, w: number, beside: number, cell: number, gap: number, u: number, touch: boolean): number {
  const rows = Math.max(6, beside), h = rows * cell + (rows - 1) * gap;
  const fig = f.add(base + HEAD + 8, K_PANEL, x, y, w, h, S_LABEL);
  fig.panelClass = "panel-slot";
  const size = Math.min(h - 12 * u, w - 12 * u);
  const stand = (): void => {
    if (f.picture(base + HEAD + 9, x + (w - size) / 2, y + (h - size) / 2, size, size, S_LABEL, sheet.figure)) return;
    const text = fitText(sheet.figureWords, w - 16 * u, S_LABEL), ww = textWidth(text, S_LABEL) + 4;
    panelWords(f, base + HEAD + 10, x + (w - ww) / 2, y + h / 2 - 11 * u, ww, text, "muted");
  };
  figureBox(f, base + FIGURE_KEY, base + FIGURE_DIAL, x, y, w, h, sheet.figure.startsWith("ui:inspect/"), sheet.figure + sheet.name, touch, stand);
  return h;
}

/**
 * The sheet's body from `y`, inside a panel the caller draws: the figure and its slots, the stats with their "+", the
 * facts and the row of actions. Returns its bottom.
 */
export function sheetBody(f: UiFrame, sheet: Sheet, base: number, x: number, y: number, w: number, u: number, touch: boolean): number {
  const pad = 16 * u, gap = 5 * u, left = x + pad, inner = w - 2 * pad, right = left + inner;
  let cy = y + 10 * u;
  const figure = (cy: number): number => {
    // The figure, with its slots in a column either side and a row below.
    const beside = sheet.slots.length - sheet.under, rightCount = beside - sheet.left, most = Math.max(sheet.left, rightCount);
    const cell = Math.min((touch ? 60 : 56) * u, (inner - 4 * gap) / 6);
    const figX = left + (sheet.left ? cell + gap : 0), figW = inner - (sheet.left ? cell + gap : 0) - (rightCount ? cell + gap : 0);
    const figH = figureRect(f, sheet, base, figX, cy, figW, most, cell, gap, u, touch);
    // The side columns spread down the figure's height: the left from its top, the right to its foot, so feet meet feet.
    const step = most > 1 ? (figH - cell) / (most - 1) : 0;
    sheet.slots.forEach((slot, i) => {
      const under = i >= beside, k = under ? i - beside : i < sheet.left ? i : i - sheet.left;
      const sx = under ? left + k * (cell + gap) : i < sheet.left ? left : right - cell;
      const sy = under ? cy + figH + gap : i < sheet.left ? cy + k * step : cy + figH - cell - (rightCount - 1 - k) * step;
      const filled = slot.picture !== "";
      const b = panelButton(f, slot.key, sx, sy, cell, cell, "", filled);
      b.panelClass = "panel-slot" + qualityClass(slot.quality ?? 0);
      b.label = `${slot.label}: ${filled ? "take off" : "empty"}`;
      b.alpha = filled ? 1 : .6;
      if (!filled || !f.picture(base + SLOT_PARTS + i * 2, sx + 4 * u, sy + 4 * u, cell - 8 * u, cell - 8 * u, S_LABEL, slot.picture)) {
        const words = fitText(slot.label, cell - 6 * u, S_MENU_NOTE);
        panelWords(f, base + SLOT_PARTS + i * 2 + 1, sx + 3 * u, sy + (cell - 22 * u) / 2, cell - 6 * u, words, "muted");
      }
      if (slot.note) slotNote(f, base + SLOT_PARTS + 50 + i, sx, sy, cell, u, slot.note);
    });
    return cy + figH + (sheet.under ? gap + cell : 0) + 8 * u;
  };
  const statRows = (cy: number): number => {
    // A row a stat: its icon and name, its value, its points, and a "+" while points wait. Where the points do not fit
    // beside the value they take a second line.
    const plusW = 40 * u, icon = 18 * u, nameX = left + 8 * u + icon + 6 * u;
    const nameW = Math.max(...sheet.stats.map((s) => textWidth(statWord(s.stat), S_LABEL))) + 8;
    const valueX = nameX + nameW, room = right - plusW - 6 * u - valueX;
    const values = sheet.stats.map(statText);
    let valueW = 0;
    for (const value of values) valueW = Math.max(valueW, textWidth(value, S_LABEL) + 6);
    const splitW = Math.max(0, ...sheet.stats.map((s) => (s.split ? textWidth(s.split, S_MENU_NOTE) + 4 : 0)));
    const twoLines = splitW > 0 && valueW + 6 * u + splitW > room;
    const rh = (touch || twoLines ? 44 : 30) * u;
    for (let i = 0; i < sheet.stats.length; i++) {
      const s = sheet.stats[i]!, key = base + ROW + s.stat * 5;
      const back = f.add(key, K_PANEL, left, cy, inner, rh - 3 * u, S_LABEL);
      back.panelClass = "panel-slot";
      const ty = twoLines ? cy + 2 * u : cy + (rh - 3 * u - 22 * u) / 2;
      if (STAT_ICONS[s.stat]) f.picture(key + 4, left + 8 * u, ty + 2 * u, icon, icon, S_LABEL, "ui:glass-" + STAT_ICONS[s.stat]);
      panelWords(f, key + 1, nameX, ty, Math.min(nameW, right - nameX), fitText(statWord(s.stat), right - nameX, S_LABEL), "muted");
      const value = fitText(values[i]!, room, S_LABEL);
      panelWords(f, key + 2, valueX, ty, Math.min(room, textWidth(value, S_LABEL) + 6), value);
      if (s.split) {
        const width = twoLines ? right - plusW - 6 * u - nameX : room - valueW - 6 * u;
        const text = fitText(s.split, width, S_MENU_NOTE), sw = textWidth(text, S_MENU_NOTE) + 4;
        const words = panelWords(f, key + 3, twoLines ? nameX : right - plusW - 6 * u - sw, twoLines ? cy + 20 * u : ty, sw, text, "muted");
        words.label = `${statWord(s.stat)} points: ${s.split}`;
      }
      if (s.plus) {
        const plus = panelButton(f, base + SHEET_PLUS + s.stat, right - plusW, cy + 2 * u, plusW, rh - 7 * u, "+");
        plus.panelClass += " panel-advance";
        plus.label = `A ${sheet.pointWord} into ${statWord(s.stat).toLowerCase()}${s.gain ? `: ${s.gain}` : ""}`;
      }
      cy += rh;
    }
    return cy;
  };
  const gear = (cy: number): number => armorLine(f, sheet, base, left, inner, figure(cy), u);
  // In a short window, a phone on its side, the stats come before the figure, so a point is spent without scrolling.
  cy = f.height / u < 520 ? gear(statRows(cy) + 8 * u) : statRows(gear(cy));
  // Facts, a line each: the label muted, the value after it.
  if (sheet.facts.length) cy += 6 * u;
  const labelW = Math.min(inner * .45, Math.max(0, ...sheet.facts.map(([label]) => textWidth(label, S_MENU_NOTE))) + 12);
  sheet.facts.forEach(([label, value], i) => {
    panelWords(f, base + FACT + i * 2, left, cy, labelW, fitText(label, labelW, S_MENU_NOTE), "muted");
    panelWords(f, base + FACT + i * 2 + 1, left + labelW, cy, inner - labelW, fitText(value, inner - labelW, S_LABEL));
    cy += 24 * u;
  });
  // The actions, four to a row in a wide column, three in a middling one and two in a narrow one.
  if (sheet.actions.length) {
    cy += 6 * u;
    const across = Math.min(sheet.actions.length, inner < 360 * u ? 2 : inner < 540 * u ? 3 : 4), bw = (inner - gap * (across - 1)) / across;
    let col = 0;
    for (const a of sheet.actions) {
      if (col === across || (col && a.wide)) {
        col = 0;
        cy += 44 * u + gap;
      }
      const bx = left + col * (bw + gap), width = a.wide ? inner : bw;
      panelButton(f, a.key, bx, cy, width, 44 * u, fitText(a.text, width - 8 * u, S_HUD_HIT), true, !!a.lit).label = a.text;
      col += a.wide ? across : 1;
    }
    cy += 44 * u + gap;
  }
  return cy;
}

/** A worn piece's armour, small along its slot's bottom, from the left so wide text is not cut at the right edge. */
function slotNote(f: UiFrame, key: number, x: number, y: number, cell: number, u: number, note: string): void {
  panelWords(f, key, x + 3 * u, y + cell - 21 * u, cell - 6 * u, note, "muted").label = `${note} armour`;
}

/** The line under the figure: the survivor's armour or a tame's saddle, the label muted. Returns its bottom. */
function armorLine(f: UiFrame, sheet: Sheet, base: number, left: number, inner: number, y: number, u: number): number {
  if (!sheet.armor) return y;
  // The value lines up with the facts' values; with no facts, a floor keeps it clear of the label where text runs wide.
  const [label, value] = sheet.armor, words = [label, ...sheet.facts.map(([l]) => l)];
  const lw = Math.max(Math.min(inner * .45, Math.max(...words.map((w) => textWidth(w, S_MENU_NOTE))) + 12), sheet.facts.length ? 0 : Math.min(inner * .3, 110 * u));
  panelWords(f, base + ARMOR, left, y, lw, label, "muted");
  panelWords(f, base + ARMOR + 1, left + lw, y, inner - lw, fitText(value, inner - lw, S_LABEL));
  return y + 26 * u;
}

/** A whole sheet as its own glass panel: head and body. Returns its bottom. */
export function sheetPanel(f: UiFrame, sheet: Sheet, base: number, x: number, y: number, w: number, u: number, touch: boolean, typed: string | null): number {
  const top = sheetHead(f, sheet, base, x, y, w, u, typed);
  const body = panelField(f, base + HEAD + 20, x, top, w, 1);
  const bottom = sheetBody(f, sheet, base, x, top, w, u, touch) + 8 * u;
  body.h = bottom - top;
  return bottom;
}

/** A whole sheet as a column of its own that scrolls apart from the bag's: the side page, or the middle of three. */
export function sheetPage(f: UiFrame, which: "sidePage" | "midPage", id: string, sheet: Sheet, base: number, x: number, y: number, w: number, u: number, touch: boolean, typed: string | null): void {
  const start = f.count;
  const bottom = sheetPanel(f, sheet, base, x, y, w, u, touch, typed) + 14 * u;
  f[which] = { id, label: sheet.name, start, end: f.count, bottom, clearance: panelClearance(f, touch), nonmodal: true };
}

/** The stat a key is the "+" of on the sheet from `base`, or -1. */
export function plusOf(base: number, key: number): number {
  const stat = key - base - SHEET_PLUS;
  return stat >= 0 && stat < STAT_NAMES.length ? stat : -1;
}

/** The slot around the survivor's figure a key is, from `base`: 0 to 4 armour, 5 to 9 clothes; or -1. */
export function slotOf(base: number, key: number): number {
  const k = key - base - SHEET_SLOT;
  return k >= 0 && k < ARMOR_SLOTS + WARDROBE_SLOTS ? k : -1;
}
