// Every button sends a command, and every number shown is the server's. The whole card scrolls above the belt.

import type { EngramDef, ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { BOX_SELF, CMD_CRAFT, CMD_LEARN, CMD_MOVE, CMD_SPEND, MOVE_AUTO } from "../../../shared/net/protocol.ts";
import { ARMOR_SLOTS } from "../../../shared/sim/items.ts";
import { levelFraction, levelTable, xpText } from "../hud/level.ts";
import type { ClientSession } from "../session.ts";
import { SHIFT_TABS, TAB_ENGRAMS, TAB_STATS, characterDock } from "./bag-dock.ts";
import { itemLabel } from "./item-words.ts";
import { K_BAR, K_PANEL, fitText, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { CHARACTER_PARTS } from "./character-parts.ts";
import { RAIL_BAND } from "./rail-band.ts";
import { PART_KEYS, PartKeys, partOf, type Screen, type ScreenCtx, type ScreenPart } from "./screen.ts";
import { S_LABEL, S_OXYGEN, S_PANEL, S_TITLE } from "./style.ts";
import { SHEET_CHAR, SHEET_SPAN, SpendCounter, plusOf, sheetBody, slotOf, survivorSheet } from "./stat-sheet.ts";

export const KEY_CHAR_PANEL = 1100;
export const KEY_CHAR_TITLE = 1101;
export const KEY_CHAR_POINTS = 1102;
export const KEY_CHAR_JOBS = 1103;
/** The Stats tab, shown beside the tabs of parts where there are any: the tab rail has the screen's own (screen-rail.ts). */
export const KEY_CHAR_TAB = 1104;
/** Previous page, next page, and "page 2 of 5". */
export const KEY_CHAR_PAGE = 1107;
/** The backs of the Engrams and Make tabs' rows are from 11000000 + KEY_CHAR_STAT. The Stats tab is the survivor's sheet (stat-sheet.ts). */
export const KEY_CHAR_STAT = 1110;
/** The bar under the title: how far the level is toward the next. Past the stats' keys. */
export const KEY_CHAR_XP = 1140;
/** Keys for a line and a button for each content index there can be. The two lists stand clear of every other key. */
const LIST_KEYS = 2 * 65536;
/** Per engram, in engramOrder: its line, then its button. */
export const KEY_CHAR_ENGRAM = 200000;
/** Per item that can be made, in content order: its line, then its button. */
export const KEY_CHAR_RECIPE = KEY_CHAR_ENGRAM + LIST_KEYS;
/** Per item that can be made, in content order: its picture. Past both lists, and as clear of every other key. */
export const KEY_CHAR_RECIPE_PICTURE = KEY_CHAR_RECIPE + LIST_KEYS;
/** Per engram, in engramOrder: its picture, its item's where it has none of its own. Past the pictures of the recipes. */
export const KEY_CHAR_ENGRAM_PICTURE = KEY_CHAR_RECIPE_PICTURE + LIST_KEYS;
/** The keys its parts are given: PART_KEYS for each, from here (screen.ts PartKeys). */
export const KEY_CHAR_PARTS = 900000;
const MAX_PARTS = 64;
export { TAB_STATS, TAB_ENGRAMS, TAB_MAKE } from "./bag-dock.ts";
/** The screen's own three tabs, which the parts' come after. */
const TABS = 3;
const TITLES = ["Survivor stats", "Engrams", "Hand crafting"];
const ROUTES = ["stats", "engrams", "hand-crafting"];

/** Content indices, in content order. */
function ofType(reg: Registry, type: string): number[] {
  const out: number[] = [];
  reg.defs.forEach((d, k) => d?.type === type && out.push(k));
  return out;
}

/** The items that can be made in the hands, in content order. What is made at a station is listed beside it (station.ts). */
function craftable(reg: Registry): number[] {
  const out: number[] = [];
  reg.defs.forEach((d, k) => d?.type === "item" && d.craft && reg.craftAt[k] === 0 && out.push(k));
  return out;
}

/** Lowest level first, ties in content order. A hidden engram is listed only when `known` has it. */
export function engramOrder(reg: Registry, known: readonly number[] = []): number[] {
  return ofType(reg, "engram")
    .filter((e) => (reg.defs[e] as EngramDef).hidden !== true || known.includes(e))
    .sort((a, b) => (reg.defs[a] as EngramDef).level - (reg.defs[b] as EngramDef).level || a - b);
}

export class CharacterScreen implements Screen {
  readonly name = "character";
  readonly layer = "modal";
  readonly group = "bag";
  readonly hotkey = "KeyP";
  readonly shiftKeys = SHIFT_TABS;
  readonly dock = characterDock;
  readonly bands = [{ from: KEY_CHAR_PANEL, count: KEY_CHAR_XP + 4 - KEY_CHAR_PANEL }, { from: KEY_CHAR_ENGRAM, count: 4 * LIST_KEYS }, { from: KEY_CHAR_PARTS, count: MAX_PARTS * PART_KEYS }, { from: 11000000+KEY_CHAR_STAT, count: KEY_CHAR_RECIPE+LIST_KEYS-KEY_CHAR_STAT }, { from: SHEET_CHAR, count: SHEET_SPAN }];
  /** Its tabs after its own, from other files (character-parts.ts). */
  readonly parts: ScreenPart[] = [...CHARACTER_PARTS];
  private readonly partKeys = new PartKeys();
  open = false;
  tab = TAB_STATS;
  page = 0;
  /** As of the last build. */
  pages = 1;
  private readonly spend = new SpendCounter();

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    if (c.session && c.registry) this.draw(f, c.session, c.registry, c);
  }

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    const part = partOf(key, KEY_CHAR_PARTS, this.parts.length);
    if (part && part.local < 0) {
      if (kind === 0) this.selectTab(TABS + part.index);
      return true;
    }
    if (part) return this.shown(part.index)?.pointer?.(kind, part.local, x, y, button, c) ?? true;
    return kind === 0 && c.session !== null && c.registry !== null && this.click(key, c.session, c.registry);
  }

  text(key: number, value: string, c: ScreenCtx): boolean {
    const part = partOf(key, KEY_CHAR_PARTS, this.parts.length);
    return part !== null && part.local >= 0 && (this.shown(part.index)?.text?.(part.local, value, c) ?? true);
  }

  value(key: number, value: number, c: ScreenCtx): boolean {
    const part = partOf(key, KEY_CHAR_PARTS, this.parts.length);
    return part !== null && part.local >= 0 && (this.shown(part.index)?.value?.(part.local, value, c) ?? false);
  }

  /** Part `index`, if its tab is the one shown: a key of a part whose tab has been left, before the frame is drawn again, reaches nothing. */
  private shown(index: number): ScreenPart | null {
    return this.tab === TABS + index ? this.parts[index] ?? null : null;
  }

  selectTab(tab: number): void {
    this.tab = tab;
    this.page = 0;
  }

  /** `c` is wanted only for a tab of a part. */
  draw(f: UiFrame, session: ClientSession, reg: Registry, c: ScreenCtx | null = null): void {
    const p = session.progress;
    const start = f.count;
    const {x, y: top, w, u} = panelBox(f, 570, false, RAIL_BAND + (f.height * f.unit < 560 ? 6 : 12));
    const pad = 18 * u, inner = w - 2 * pad;
    // Tabs other files add stand in a row of their own under Stats, beside a tab back to it.
    const parts = this.tab === TAB_STATS || this.tab >= TABS ? Math.min(this.parts.length, MAX_PARTS) : 0;
    const header = (parts ? 154 : 92) * u;
    const pageTitle = TITLES[this.tab] ?? this.parts[this.tab - TABS]?.label ?? "Survivor";
    const id = ROUTES[this.tab] ?? "character-" + this.tab;
    panelField(f, KEY_CHAR_PANEL, x, top, w, header, true);
    panelWords(f, KEY_CHAR_XP + 1, x + pad, top + 10*u, inner, pageTitle, "title");
    const table = levelTable(reg), next = table?.[p.level];
    const title = next === undefined ? `Level ${p.level} · ${xpText(p.xp)} xp` : `Level ${p.level} · ${xpText(p.xp)} / ${xpText(Math.ceil(next))} xp`;
    panelWords(f, KEY_CHAR_TITLE, x + pad, top + 50*u, inner, fitText(title, inner, S_TITLE));
    f.add(KEY_CHAR_XP, K_BAR, x + pad, top + 75*u, inner, 3*u, S_OXYGEN).value = levelFraction(table, p.level, p.xp);
    const tw = (inner - parts * 4*u) / (parts + 1);
    for (let i = 0; parts && i <= parts; i++) {
      panelButton(f, i ? KEY_CHAR_PARTS+(i-1)*PART_KEYS : KEY_CHAR_TAB, x + pad + i*(tw+4*u), top + 92*u, tw, 44*u,
        i ? this.parts[i-1]!.label : "Stats", true, this.tab === (i ? TABS+i-1 : TAB_STATS));
    }
    const body = panelField(f, KEY_CHAR_XP+2, x, top + header, w, 1);
    let y = top + header + 12*u;
    const points = this.spend.left(p);
    panelWords(f, KEY_CHAR_POINTS, x + pad, y, inner, `${points} stat points  ${p.engramPoints} engram points`);
    const job = p.jobs[0];
    const making = job ? `making ${itemLabel(reg, job.item)} (${p.jobs.reduce((n, j) => n + j.left, 0)} to go)` : "nothing being made";
    panelWords(f, KEY_CHAR_JOBS, x + pad, y + 25*u, inner, fitText(making, inner, S_LABEL), "muted");
    y += 57*u;
    if (this.tab >= TABS) {
      const index = this.tab - TABS, part = this.parts[index];
      this.pages = 1;
      if (part && c && index < MAX_PARTS) {
        this.partKeys.base = KEY_CHAR_PARTS + index * PART_KEYS;
        part.build(f, { x: x + pad, y, w: inner, h: Math.max(320*u, f.height-y) }, this.partKeys, c);
        for (let i=start; i<f.count; i++) y=Math.max(y,f.nodes[i]!.y+f.nodes[i]!.h);
      }
      body.h = y - body.y + pad;
      finishPanel(f,id,pageTitle,start,body.y+body.h,c?.inputDevice===2);
      return;
    }
    // `button` is "" for a row without one. A row of the Engrams and Make tabs has the picture of what it makes at its left,
    // where there is one.
    if (this.tab === TAB_STATS) {
      // The survivor's sheet: its figure and worn slots, every stat as the server has it, and a "+" while points wait.
      y = sheetBody(f, survivorSheet(session, reg, SHEET_CHAR, session.name, points, false), SHEET_CHAR, x, y - 10*u, w, u, c?.inputDevice === 2);
      body.h = y - body.y + pad;
      this.pages = 1;
      this.page = 0;
      finishPanel(f, id, pageTitle, start, body.y + body.h, c?.inputDevice === 2);
      return;
    }
    const rows: { key: number; text: string; button: string; picture?: { key: number; owner: string } }[] = [];
    if (this.tab === TAB_ENGRAMS) {
      engramOrder(reg, p.engrams).forEach((e, n) => {
        const def = reg.defs[e] as EngramDef;
        const known = p.engrams.includes(e);
        const can = !known && p.level >= def.level && p.engramPoints >= def.cost;
        rows.push({ key: KEY_CHAR_ENGRAM + n * 2, text: known ? `${def.label}: known` : `${def.label}: level ${def.level}, ${def.cost} points`, button: can ? "learn" : "", picture: { key: KEY_CHAR_ENGRAM_PICTURE + n, owner: def.id } });
      });
    } else {
      const known = new Set(p.engrams.map((e) => (reg.defs[e] as EngramDef).item));
      craftable(reg).forEach((k, n) => {
        const def = reg.defs[k] as ItemDef;
        if (!known.has(def.id)) return;
        const needs = def.craft!.needs.map((need) => `${need.count} ${itemLabel(reg, reg.index.get(need.item)!)}`).join(", ");
        rows.push({ key: KEY_CHAR_RECIPE + n * 2, text: `${def.label ?? itemLabel(reg, k)}: ${needs}`, button: "make", picture: { key: KEY_CHAR_RECIPE_PICTURE + n, owner: def.id } });
      });
    }
    this.pages = 1;
    this.page = 0;
    const pitch = 54*u, pictureSize = 40*u, buttonWidth = 64*u;
    for (const row of rows) {
      const indent = row.picture && f.icons ? 50*u : 0;
      const buttonSpace = row.button ? buttonWidth + 8*u : 0;
      const width = inner - indent - buttonSpace - 14*u;
      const back = f.add(11000000 + row.key, K_PANEL, x + pad, y, inner, pitch-3*u, S_PANEL);
      back.panelClass = "panel-slot";
      if (row.picture) f.picture(row.picture.key, x + pad + 5*u, y + 5*u, pictureSize, pictureSize, S_LABEL, row.picture.owner);
      const line = panelWords(f, row.key, x + pad + indent + 7*u, y + 14*u, width, row.text);
      line.label = row.text;
      line.panelClass += " panel-ellipsis";
      if (row.button) panelButton(f, row.key+1, x+w-pad-buttonWidth-3*u, y+3*u, buttonWidth, 44*u, row.button);
      y += pitch;
    }
    if (!rows.length) {
      panelWords(f, KEY_CHAR_XP+3, x+pad, y, inner, this.tab === 2 ? "Learn a hand-crafting engram to see its recipe." : "No entries available.", "muted");
      y += 40*u;
    }
    body.h = y - body.y + pad;
    finishPanel(f, id, pageTitle, start, body.y+body.h, c?.inputDevice===2);
  }

  /** Returns true if the key was one of this screen's buttons. */
  click(key: number, session: ClientSession, reg: Registry): boolean {
    if (key === KEY_CHAR_TAB) {
      this.selectTab(TAB_STATS);
      return true;
    }
    if (key === KEY_CHAR_PAGE || key === KEY_CHAR_PAGE + 1) {
      this.page = Math.max(0, Math.min(this.pages - 1, this.page + (key === KEY_CHAR_PAGE ? -1 : 1)));
      return true;
    }
    const stat = plusOf(SHEET_CHAR, key);
    if (stat >= 0) {
      session.command(CMD_SPEND, (w) => w.u8(stat));
      // The last point spent shows what the next ones are for.
      if (this.spend.ask(session.progress)) this.selectTab(TAB_ENGRAMS);
      return true;
    }
    const slot = slotOf(SHEET_CHAR, key), own = session.inventory;
    if (slot >= 0 && own && own.armor >= 0) {
      const at = slot < ARMOR_SLOTS ? own.armor + slot : own.wardrobe + slot - ARMOR_SLOTS, item = own.item[at]!;
      if (item) session.command(CMD_MOVE, (w) => (w.bits(BOX_SELF, 1), w.varint(at), w.bits(BOX_SELF, 1), w.varint(MOVE_AUTO), w.u16(0), w.u16(item)));
      return true;
    }
    if (key >= KEY_CHAR_ENGRAM && key < KEY_CHAR_RECIPE && (key - KEY_CHAR_ENGRAM) % 2 === 1) {
      const e = engramOrder(reg, session.progress.engrams)[(key - KEY_CHAR_ENGRAM - 1) / 2];
      if (e === undefined) return false;
      session.command(CMD_LEARN, (w) => w.u16(e));
      return true;
    }
    if (key >= KEY_CHAR_RECIPE && key < KEY_CHAR_RECIPE + LIST_KEYS && (key - KEY_CHAR_RECIPE) % 2 === 1) {
      const r = craftable(reg)[(key - KEY_CHAR_RECIPE - 1) / 2];
      if (r === undefined) return false;
      session.command(CMD_CRAFT, (w) => (w.u16(r), w.u8(1)));
      return true;
    }
    return false;
  }
}
