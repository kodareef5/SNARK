// Every button sends a command, and every number shown is the server's. The whole card scrolls above the belt; on Engrams
// and Hand crafting only the grid under the head scrolls (tile-grid.ts).

import type { Registry } from "../../../shared/content/registry.ts";
import { BOX_SELF, CMD_MOVE, CMD_SPEND, MOVE_AUTO, RESULT_OK } from "../../../shared/net/protocol.ts";
import { ARMOR_SLOTS } from "../../../shared/sim/items.ts";
import { craftCounts } from "../craft-counts.ts";
import { levelFraction, levelTable, xpText } from "../hud/level.ts";
import type { ClientSession } from "../session.ts";
import { SHIFT_TABS, TAB_ENGRAMS, TAB_MAKE, TAB_STATS, characterDock } from "./bag-dock.ts";
import { itemLabel } from "./item-words.ts";
import { K_BAR, fitText, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { CHARACTER_PARTS } from "./character-parts.ts";
import { RAIL_BAND } from "./rail-band.ts";
import { PART_KEYS, PartKeys, partOf, type Screen, type ScreenCtx, type ScreenPart } from "./screen.ts";
import { S_LABEL, S_OXYGEN, S_TITLE } from "./style.ts";
import { SHEET_CHAR, SHEET_SPAN, SpendCounter, plusOf, sheetBody, slotOf, survivorSheet } from "./stat-sheet.ts";
import { TileGrid, engramTiles, recipeTiles, type HeadKeys } from "./tile-grid.ts";

export const KEY_CHAR_PANEL = 1100;
export const KEY_CHAR_TITLE = 1101;
export const KEY_CHAR_POINTS = 1102;
export const KEY_CHAR_JOBS = 1103;
/** The Stats tab, shown beside the tabs of parts where there are any: the tab rail has the screen's own (screen-rail.ts). */
export const KEY_CHAR_TAB = 1104;
/** The bar under the title: how far the level is toward the next. Past the stats' keys. */
export const KEY_CHAR_XP = 1140;
/** The Engrams and Hand crafting tabs' search, then the chosen tile's details (tile-grid.ts HeadKeys.show). */
export const KEY_CHAR_SEARCH = KEY_CHAR_XP + 5,
  KEY_CHAR_SHOW = KEY_CHAR_XP + 6;
/** Keys for each content index there can be. The lists stand clear of every other key. */
const LIST_KEYS = 2 * 65536;
/** Per engram, in engramOrder: its tile, picture, name and corner, four keys. */
export const KEY_CHAR_ENGRAM = 200000;
/** Per item that can be made, in content order: its tile, picture, name and corner. */
export const KEY_CHAR_RECIPE = KEY_CHAR_ENGRAM + LIST_KEYS;
/** A level's heading among the engrams: this plus the level. */
export const KEY_CHAR_LEVEL = KEY_CHAR_RECIPE + LIST_KEYS;
/** The keys its parts are given: PART_KEYS for each, from here (screen.ts PartKeys). */
export const KEY_CHAR_PARTS = 900000;
const MAX_PARTS = 64;
export { TAB_STATS, TAB_ENGRAMS, TAB_MAKE } from "./bag-dock.ts";
/** The screen's own three tabs, which the parts' come after. */
const TABS = 3;
const TITLES = ["Survivor stats", "Engrams", "Hand crafting"];
const ROUTES = ["stats", "engrams", "hand-crafting"];

export { engramOrder } from "./tile-grid.ts";
/** The head's keys on the Engrams and Hand crafting tabs. */
const HEAD: HeadKeys = {
  field: KEY_CHAR_PANEL, title: KEY_CHAR_XP + 1, level: KEY_CHAR_TITLE, bar: KEY_CHAR_XP, points: KEY_CHAR_POINTS,
  body: KEY_CHAR_XP + 2, empty: KEY_CHAR_XP + 3, search: KEY_CHAR_SEARCH, show: KEY_CHAR_SHOW, group: KEY_CHAR_LEVEL,
};

export class CharacterScreen implements Screen {
  readonly name = "character";
  readonly layer = "modal";
  readonly group = "bag";
  readonly hotkey = "KeyP";
  readonly shiftKeys = SHIFT_TABS;
  readonly dock = characterDock;
  readonly bands = [{ from: KEY_CHAR_PANEL, count: KEY_CHAR_XP + 40 - KEY_CHAR_PANEL }, { from: KEY_CHAR_ENGRAM, count: 3 * LIST_KEYS }, { from: KEY_CHAR_PARTS, count: MAX_PARTS * PART_KEYS }, { from: SHEET_CHAR, count: SHEET_SPAN }];
  /** The Engrams tab's grid and the Hand crafting tab's, each with its own search and choice. */
  readonly engrams = new TileGrid(KEY_CHAR_ENGRAM, false);
  readonly recipes = new TileGrid(KEY_CHAR_RECIPE, true);
  /** Its tabs after its own, from other files (character-parts.ts). */
  readonly parts: ScreenPart[] = [...CHARACTER_PARTS];
  private readonly partKeys = new PartKeys();
  open = false;
  tab = TAB_STATS;
  private readonly spend = new SpendCounter();

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
    this.engrams.searching = this.recipes.searching = false;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    if (c.session && c.registry) this.draw(f, c.session, c.registry, c);
  }

  pointer(kind: number, key: number, x: number, y: number, button: number, c: ScreenCtx): boolean {
    const part = partOf(key, KEY_CHAR_PARTS, this.parts.length);
    if (part && part.local < 0) {
      if (kind === 0 && this.tab !== TABS + part.index) c.hear("tab");
      if (kind === 0) this.selectTab(TABS + part.index);
      return true;
    }
    if (part) return this.shown(part.index)?.pointer?.(kind, part.local, x, y, button, c) ?? true;
    const grid = this.grid();
    // The mouse over a tile shows its details; over anything else, the chosen tile's.
    if (grid && kind === 2) grid.hovered = grid.whatOf(key);
    if (grid && kind === 0 && button === 0) {
      grid.searching = key === KEY_CHAR_SEARCH;
      if (grid.searching) {
        c.focusTo(key);
        return true;
      }
    }
    return kind === 0 && button === 0 && c.session !== null && c.registry !== null && this.click(key, c.session, c.registry, c.hear);
  }

  /** The grid can ask for a craft before the build strip loads. */
  result(seq: number, code: number, c: ScreenCtx): void {
    if (!seq || !this.recipes.asked) return;
    if (c.registry && c.session) craftCounts(c.registry).result(seq, code, c.session.progress);
    if (seq === this.recipes.asked && code !== RESULT_OK) c.hear("error");
  }

  keyboard(): boolean {
    return this.open && !!this.grid()?.searching;
  }

  typing(): boolean {
    return this.keyboard();
  }

  /**
   * On Engrams and Hand crafting: the arrows move the choice, and up from the top row reaches the search. Enter learns
   * or makes one of the chosen tile; E does so for the tile under the mouse or the focused one, and A makes all it can.
   */
  key(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    const grid = this.grid(), session = c.session, reg = c.registry;
    if (!this.open || !grid || !session || !reg) return false;
    if (grid.searching) {
      if (code !== "Escape" && code !== "Enter" && code !== "NumpadEnter" && code !== "ArrowDown") return false;
      if (down) {
        grid.searching = false;
        const key = grid.step(0, 0);
        if (key >= 0 && code !== "Escape") c.focusTo(key);
      }
      return true;
    }
    const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[code];
    if (by) {
      if (!down) return true;
      const was = grid.chosen, key = grid.step(by[0], by[1]);
      if (by[1] < 0 && grid.chosen === was) {
        grid.searching = true;
        c.focusTo(KEY_CHAR_SEARCH);
      } else if (key >= 0) c.focusTo(key);
      return true;
    }
    const enter = code === "Enter" || code === "NumpadEnter";
    if (!enter && code !== "KeyE" && !(code === "KeyA" && grid.recipes)) return false;
    // E and A need a tile under the mouse or the focus on one; else they are the body's, to walk with the screen open.
    const what = enter ? grid.chosen : grid.hovered >= 0 ? grid.hovered : grid.whatOf(c.focus) >= 0 ? grid.chosen : -1;
    if (what < 0) return false;
    if (down && !repeat) grid.act(session, reg, what, code === "KeyA" ? 0 : 1, c.hear);
    return true;
  }

  text(key: number, value: string, c: ScreenCtx): boolean {
    const grid = this.grid();
    if (grid && key === KEY_CHAR_SEARCH) {
      grid.filter = value;
      return true;
    }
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
  }

  /** `c` is wanted only for a tab of a part. */
  draw(f: UiFrame, session: ClientSession, reg: Registry, c: ScreenCtx | null = null): void {
    const p = session.progress;
    const tiles = this.grid();
    if (tiles) return this.drawGrid(f, session, reg, tiles, c?.inputDevice === 2);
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
      if (part && c && index < MAX_PARTS) {
        this.partKeys.base = KEY_CHAR_PARTS + index * PART_KEYS;
        part.build(f, { x: x + pad, y, w: inner, h: Math.max(320*u, f.height-y) }, this.partKeys, c);
        for (let i=start; i<f.count; i++) y=Math.max(y,f.nodes[i]!.y+f.nodes[i]!.h);
      }
      body.h = y - body.y + pad;
      finishPanel(f,id,pageTitle,start,body.y+body.h,c?.inputDevice===2);
      return;
    }
    // The survivor's sheet: its figure and worn slots, every stat as the server has it, and a "+" while points wait.
    y = sheetBody(f, survivorSheet(session, reg, SHEET_CHAR, session.name, points, false), SHEET_CHAR, x, y - 10*u, w, u, c?.inputDevice === 2);
    body.h = y - body.y + pad;
    finishPanel(f, id, pageTitle, start, body.y + body.h, c?.inputDevice === 2);
  }

  /** The grid of the tab shown, on Engrams or Hand crafting; else null. */
  private grid(): TileGrid | null {
    return this.tab === TAB_ENGRAMS ? this.engrams : this.tab === TAB_MAKE ? this.recipes : null;
  }

  /** Engrams or Hand crafting: tiles under a head that keeps the points or the queue in view. */
  private drawGrid(f: UiFrame, session: ClientSession, reg: Registry, grid: TileGrid, touch: boolean): void {
    const p = session.progress, job = p.jobs[0];
    const engrams = grid === this.engrams;
    const making = job ? `Making ${itemLabel(reg, job.item)} · ${p.jobs.reduce((n, j) => n + j.left, 0)} to go` : "Nothing being made";
    const points = engrams ? `${p.engramPoints} engram point${p.engramPoints === 1 ? "" : "s"}` : making;
    grid.draw(f, session, reg, engrams ? engramTiles(reg, p) : recipeTiles(reg, session), TITLES[this.tab]!, ROUTES[this.tab]!, points, HEAD, touch);
  }

  /** Returns true if the key was one of this screen's buttons. */
  click(key: number, session: ClientSession, reg: Registry, hear?: (cue: string) => void): boolean {
    if (key === KEY_CHAR_TAB) {
      if (this.tab !== TAB_STATS) hear?.("tab");
      this.selectTab(TAB_STATS);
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
    const grid = this.grid();
    if (grid && (key === KEY_CHAR_SHOW + 3 || key === KEY_CHAR_SHOW + 4)) {
      grid.act(session, reg, grid.chosen, key === KEY_CHAR_SHOW + 4 ? 0 : 1, hear);
      return true;
    }
    if (grid?.press(session, reg, key, hear)) return true;
    return false;
  }
}
