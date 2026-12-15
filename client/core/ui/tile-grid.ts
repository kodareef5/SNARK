// The Engrams and Hand crafting tabs as ARK has them: a grid of tiles, engrams grouped by level, under a head that stays
// in view with the points or the queue, a search, and the chosen tile's details. A tile is learned or can be made,
// can be learned now, or is locked or short; a double-click, E or Enter learns or makes one, and A makes all it can.
// Arrows move the choice. The grid is the panel page, which leaves the head's band uncovered (PanelPage.head); the head
// is the frame's middle page, so it does not scroll.

import { resourceHint } from "../../../shared/resource-hints.ts";
import type { EngramDef, ItemDef } from "../../../shared/content/defs.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { CMD_CRAFT, CMD_LEARN } from "../../../shared/net/protocol.ts";
import { MAKE_LEVEL, MAKE_MOST, craftCounts, type CraftCounts } from "../craft-counts.ts";
import { levelFraction, levelTable, xpText } from "../hud/level.ts";
import type { ClientSession } from "../session.ts";
import { ingredientLabel, itemLabel } from "./item-words.ts";
import { K_BAR, K_INPUT, fitText, type UiFrame } from "./nodes.ts";
import { finishPanel, panelBox, panelButton, panelField, panelWords } from "./panel-layout.ts";
import { RAIL_BAND } from "./rail-band.ts";
import { clockWords } from "./station.ts";
import { S_INPUT, S_LABEL, S_OXYGEN, S_TITLE } from "./style.ts";

/** A tile's state: learned or can be made now; can be learned now; locked, or short of what it takes. */
export const TILE_DONE = 0,
  TILE_OPEN = 1,
  TILE_SHUT = 2;

export interface Tile {
  /** Its place in its list (engramOrder or craftable), which its keys go by. */
  n: number;
  /** The engram, or the item a recipe makes. */
  what: number;
  item: number;
  name: string;
  /** The level it is grouped under; 0 for none. */
  group: number;
  /** The corner's words: the cost, the level it needs, or how many can be made. */
  badge: string;
  state: number;
  /** One line on why it is as it is. */
  status: string;
  /** The tile's words for a tooltip or a reader: its name and status, and a recipe's inputs. */
  label: string;
  /** Its picture's owner. */
  picture: string;
}

/** The head's keys, from the character screen's own (character.ts): the search, then the chosen tile's details. */
export interface HeadKeys {
  field: number;
  title: number;
  level: number;
  bar: number;
  points: number;
  body: number;
  empty: number;
  search: number;
  /** Its picture, name, status, two buttons, then three keys an input of a recipe. */
  show: number;
  /** A level's heading is this plus the level. */
  group: number;
}

/** Content indices, in content order. */
function ofType(reg: Registry, type: string): number[] {
  const out: number[] = [];
  reg.defs.forEach((d, k) => d?.type === type && out.push(k));
  return out;
}

/** The items that can be made in the hands, in content order. What is made at a station is listed beside it (station.ts). */
export function craftable(reg: Registry): number[] {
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

type Progress = ClientSession["progress"];

const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Where an item is made, in words. */
function madeAt(reg: Registry, item: number): string {
  const at = reg.craftAt[item] ?? 0;
  return at ? "made at the " + itemLabel(reg, at).replaceAll("_", " ") : "made in the hands";
}

/** Every engram offered, as tiles. */
function engramTiles(reg: Registry, p: Progress): Tile[] {
  return engramOrder(reg, p.engrams).map((e, n) => {
    const def = reg.defs[e] as EngramDef,
      item = reg.index.get(def.item) ?? 0;
    const known = p.engrams.includes(e),
      low = p.level < def.level,
      short = p.engramPoints < def.cost;
    const status = known
      ? "Learned · " + madeAt(reg, item)
      : low
        ? `Needs level ${def.level} · ${def.cost} points`
        : short
          ? `Needs ${def.cost} points · ${p.engramPoints} left`
          : `${def.cost} points · ${madeAt(reg, item)}`;
    const state = known ? TILE_DONE : low || short ? TILE_SHUT : TILE_OPEN;
    return { n, what: e, item, name: def.label, group: def.level, badge: known ? "" : low ? "Lv " + def.level : def.cost + " pt", state, status, label: upper(def.label) + ": " + status, picture: def.id };
  });
}

/** The hand recipes a learned engram teaches, as tiles: dark where the bag is short. */
function recipeTiles(counts: CraftCounts): Tile[] {
  const reg = counts.reg;
  const out: Tile[] = [];
  craftable(reg).forEach((k, n) => {
    if (!counts.knows(k)) return;
    const def = reg.defs[k] as ItemDef;
    const can = counts.canMake(k),
      making = counts.making(k);
    const missing = !can && def.craft!.needs.find(n => counts.available(reg.index.get(n.item)!) < n.count && resourceHint(n.item));
    const why = counts.why(k) === MAKE_LEVEL ? `Needs level ${def.craft!.level}` : can ? `${can} can be made`
      : missing ? `${itemLabel(reg, reg.index.get(missing.item)!)} · ${resourceHint(missing.item)}` : "Short of materials";
    const status = `${clockWords(def.craft!.seconds)} a unit · ${why}` + (making ? ` · ${making} queued` : "");
    const name = def.label ?? itemLabel(reg, k),
      needs = def.craft!.needs.map((need) => `${need.count} ${ingredientLabel(reg, reg.index.get(need.item)!)}`).join(", ");
    out.push({ n, what: k, item: k, name, group: 0, badge: can ? "×" + can : "", state: can ? TILE_DONE : TILE_SHUT, status, label: `${upper(name)}: ${needs} · ${status}`, picture: def.id });
  });
  return out;
}

export class TileGrid {
  /** What the search field holds, and whether it has the keyboard. */
  filter = "";
  searching = false;
  /** The chosen tile's engram or item, and the one under the mouse, or -1. */
  chosen = -1;
  hovered = -1;
  clock: () => number = Date.now;
  private lastPress = { what: -1, t: 0 };
  /** The tiles of the last build in order, where they stood, and their keys. */
  private shown: { what: number; key: number; x: number; y: number }[] = [];
  /** The first tile's key; a tile has four. */
  readonly base: number;
  /** True for the Hand crafting grid. */
  readonly recipes: boolean;
  constructor(base: number, recipes: boolean) {
    this.base = base;
    this.recipes = recipes;
  }

  private cache: { reg: Registry; progress: Progress; stamp: number; tiles: Tile[] } | null = null;

  /** Recipes also change when the bag changes or a craft is sent or answered. */
  private tiles(reg: Registry, session: ClientSession): readonly Tile[] {
    const progress = session.progress;
    const counts = this.recipes ? craftCounts(reg) : null;
    counts?.update(session.inventory, progress);
    const stamp = counts?.stamp ?? progress.version;
    const old = this.cache;
    if (old && old.reg === reg && old.progress === progress && old.stamp === stamp) return old.tiles;
    const tiles = counts ? recipeTiles(counts) : engramTiles(reg, progress);
    this.cache = { reg, progress, stamp, tiles };
    return tiles;
  }

  /** The tiles the search finds: in its name or what it makes. */
  found(reg: Registry, tiles: readonly Tile[]): readonly Tile[] {
    const term = this.filter.toLowerCase().trim();
    return term ? tiles.filter((t) => t.name.toLowerCase().includes(term) || itemLabel(reg, t.item).toLowerCase().includes(term)) : tiles;
  }

  /** The tile `key` is the button of, among the last build's, or -1. */
  whatOf(key: number): number {
    for (const s of this.shown) if (s.key === key) return s.what;
    return -1;
  }

  /**
   * Learns the engram or makes `n` of the item (0 for as many as can be made). Returns whether a command went. `hear`
   * hears a craft asked for, or one that cannot be made or learned.
   */
  act(session: ClientSession, reg: Registry, what: number, n = 1, hear?: (cue: string) => void): boolean {
    if (what < 0) return false;
    if (!this.recipes) {
      const def = reg.defs[what] as EngramDef | null,
        p = session.progress;
      if (def?.type !== "engram" || p.engrams.includes(what) || p.level < def.level || p.engramPoints < def.cost) {
        hear?.("error");
        return false;
      }
      return session.command(CMD_LEARN, (w) => w.u16(what)) !== 0;
    }
    const counts = craftCounts(reg);
    counts.update(session.inventory, session.progress);
    const units = Math.min(n || counts.canMake(what), MAKE_MOST);
    if (units < 1 || counts.canMake(what) < units) {
      hear?.("error");
      return false;
    }
    this.asked = session.command(CMD_CRAFT, (w) => (w.u16(what), w.u8(units)));
    counts.ask(this.asked, what, units);
    hear?.("craft/queue");
    return true;
  }

  /** The last craft this grid asked for, whose refusal is heard (CharacterScreen.result). */
  asked = 0;

  /** A press of a tile: it is chosen, and a second press soon after learns or makes one. */
  press(session: ClientSession, reg: Registry, key: number, hear?: (cue: string) => void): boolean {
    const what = this.whatOf(key);
    if (what < 0) return false;
    const now = this.clock(),
      twice = this.lastPress.what === what && now >= this.lastPress.t && now - this.lastPress.t < 350;
    this.lastPress = { what: twice ? -1 : what, t: now };
    this.chosen = what;
    this.searching = false;
    if (twice) this.act(session, reg, what, 1, hear);
    return true;
  }

  /** The arrows: the next tile along, or the nearest in the row above or below. Returns the key to focus, or -1. */
  step(dx: number, dy: number): number {
    const all = this.shown;
    if (!all.length) return -1;
    const at = all.findIndex((s) => s.what === this.chosen);
    let next = at < 0 ? 0 : at;
    if (at >= 0 && dx) next = Math.max(0, Math.min(all.length - 1, at + dx));
    else if (at >= 0 && dy) {
      const here = all[at]!;
      let best = -1,
        bestRow = Infinity,
        bestX = Infinity;
      all.forEach((s, i) => {
        const row = (s.y - here.y) * dy;
        if (row <= 0.5) return;
        const dxAbs = Math.abs(s.x - here.x);
        if (row < bestRow - 0.5 || (Math.abs(row - bestRow) <= 0.5 && dxAbs < bestX)) [best, bestRow, bestX] = [i, row, dxAbs];
      });
      if (best >= 0) next = best;
    }
    this.chosen = all[next]!.what;
    return all[next]!.key;
  }

  /**
   * The head and the grid. `title` names the tab, `points` the line beside the search; `keys` are the head's. With
   * `touch` the words name taps. Returns the grid page's id.
   */
  draw(f: UiFrame, session: ClientSession, reg: Registry, title: string, id: string, points: string, keys: HeadKeys, touch: boolean): void {
    const p = session.progress;
    const short = f.height * f.unit < 560;
    const { x, y: top, w, u } = panelBox(f, 570, false, RAIL_BAND + (short ? 6 : 12));
    const pad = 18 * u,
      gap = 5 * u,
      inner = w - 2 * pad,
      left = x + pad;
    const tiles = this.tiles(reg, session);
    const list = this.found(reg, tiles);
    // The choice stays among what the search finds: the first that can be learned or made, else the first.
    const pool = list.length ? list : tiles;
    if (!pool.some((t) => t.what === this.chosen)) this.chosen = (pool.find((t) => t.state === (this.recipes ? TILE_DONE : TILE_OPEN)) ?? pool[0])?.what ?? -1;
    const shown = tiles.find((t) => t.what === this.hovered) ?? tiles.find((t) => t.what === this.chosen) ?? null;
    // The head's height: its title and level, the points and the search, then the details, which a recipe's inputs lengthen.
    const wide = inner >= 460 * u,
      textW = wide ? inner - 134 * u : inner,
      inCols = textW >= 280 * u ? 2 : 1;
    const most = this.recipes ? tiles.reduce((m, t) => Math.max(m, (reg.recipeOf[t.item]?.length ?? 0) / 2), 0) : 0;
    const titleH = short ? 44 * u : 90 * u,
      rowY = top + titleH,
      showY = rowY + 54 * u;
    const showH = this.recipes ? Math.max(52 * u, 48 * u + Math.ceil(most / inCols) * 24 * u, wide ? 93 * u : 0) + (wide ? 0 : 49 * u) : (wide ? 52 : 101) * u;
    const headBottom = showY + showH + 12 * u;

    // The grid, first among the nodes so the head stands over it.
    const start = f.count;
    const body = panelField(f, keys.body, x, headBottom, w, 1);
    let cy = headBottom + 12 * u;
    const cols = Math.max(3, Math.floor((inner + gap) / (84 * u + gap))),
      tileW = (inner - (cols - 1) * gap) / cols,
      tileH = 96 * u;
    this.shown = [];
    let group = -1,
      col = 0;
    for (const t of list) {
      if (t.group !== group || (col === 0 && group === -1)) {
        if (col) cy += tileH + gap;
        col = 0;
        group = t.group;
        if (group > 0) {
          panelWords(f, keys.group + group, left, cy + 4 * u, inner, (p.level < group ? "Level " + group + " · locked" : "Level " + group), "muted");
          cy += 30 * u;
        }
      }
      const tx = left + col * (tileW + gap),
        key = this.base + t.n * 4;
      const lit = t.what === this.chosen;
      const b = panelButton(f, key, tx, cy, tileW, tileH, "", true, lit);
      b.panelClass = "panel-slot" + (lit ? " panel-selected" : "") + (t.state === TILE_DONE && !this.recipes ? " quality-1" : "");
      b.label = t.label;
      // A locked or short tile is dark, its picture and words with it: each is a node of its own.
      const dim = t.state === TILE_SHUT ? 0.45 : 1;
      b.alpha = dim;
      const size = Math.min(tileW - 20 * u, 54 * u);
      const art = f.picture(key + 1, tx + (tileW - size) / 2, cy + 12 * u, size, size, S_LABEL, t.picture);
      if (art) art.alpha = dim;
      panelWords(f, key + 2, tx + 5 * u, cy + tileH - 26 * u, tileW - 10 * u, fitText(upper(t.name), tileW - 10 * u, S_LABEL)).alpha = dim;
      if (t.badge) panelWords(f, key + 3, tx + 5 * u, cy + 2 * u, tileW - 10 * u, t.badge, "muted").alpha = dim;
      this.shown.push({ what: t.what, key, x: tx, y: cy });
      if (++col === cols) {
        col = 0;
        cy += tileH + gap;
      }
    }
    if (col) cy += tileH + gap;
    if (!list.length) {
      const none = this.filter.trim() ? "Nothing matches the search." : this.recipes ? "Learn a hand-crafting engram to see its recipe." : "No engrams offered.";
      panelWords(f, keys.empty, left, cy, inner, none, "muted");
      cy += 40 * u;
    }
    const bottom = cy + pad;
    body.h = bottom - body.y;
    finishPanel(f, id, title, start, bottom, touch);
    f.panelPage!.head = headBottom;

    // The head, which does not scroll.
    const headStart = f.count;
    panelField(f, keys.field, x, top, w, headBottom - top, true);
    panelWords(f, keys.title, left, top + (short ? 5 : 10) * u, inner, title, "title");
    if (!short) {
      const table = levelTable(reg),
        next = table?.[p.level];
      const level = next === undefined ? `Level ${p.level} · ${xpText(p.xp)} xp` : `Level ${p.level} · ${xpText(p.xp)} / ${xpText(Math.ceil(next))} xp`;
      panelWords(f, keys.level, left, top + 50 * u, inner, fitText(level, inner, S_TITLE));
      f.add(keys.bar, K_BAR, left, top + 75 * u, inner, 3 * u, S_OXYGEN).value = levelFraction(table, p.level, p.xp);
    }
    const pointsW = Math.min(inner * 0.42, 220 * u);
    panelWords(f, keys.points, left, rowY + 11 * u, pointsW, fitText(points, pointsW, S_LABEL));
    const search = f.add(keys.search, K_INPUT, left + pointsW + gap, rowY, inner - pointsW - gap, 44 * u, S_INPUT);
    search.panelClass = "panel-search";
    search.label = this.recipes ? "Find a recipe" : "Find an engram";
    search.text = this.filter;
    search.interactive = true;
    if (shown) this.details(f, session, reg, shown, keys.show, left, showY, inner, u, wide, textW, inCols, touch);
    f.midPage = { id: id + "-head", label: title, start: headStart, end: f.count, bottom: headBottom, clearance: 0, nonmodal: true };
  }

  /** The chosen or hovered tile's picture, name and status, a recipe's inputs as have / need, and its buttons. */
  private details(f: UiFrame, session: ClientSession, reg: Registry, t: Tile, key: number, left: number, y: number, inner: number, u: number, wide: boolean, textW: number, inCols: number, touch: boolean): void {
    const art = 48 * u,
      tx = left + art + 10 * u,
      words = textW - art - 10 * u;
    f.picture(key, left, y + 2 * u, art, art, S_LABEL, t.picture);
    panelWords(f, key + 1, tx, y, words, fitText(upper(t.name), words, S_LABEL));
    panelWords(f, key + 2, tx, y + 24 * u, words, fitText(t.status, words, S_LABEL), "muted");
    const bw = wide ? 124 * u : (inner - 5 * u) / 2,
      bx = wide ? left + inner - bw : left;
    let by = wide ? y : y + 52 * u;
    if (!this.recipes) {
      if (t.state === TILE_DONE) return;
      const learn = panelButton(f, key + 3, bx, by, bw, 44 * u, "Learn", t.state === TILE_OPEN);
      learn.label = touch ? "Learn: or tap the tile twice" : "Learn: or double-click the tile, or press E";
      return;
    }
    // A recipe's inputs: what is carried and not held for the queue, over what one takes.
    const counts = craftCounts(reg);
    const needs = reg.recipeOf[t.item] ?? [];
    const cellW = (textW - (inCols - 1) * 10 * u) / inCols;
    for (let k = 0, i = 0; k + 1 < needs.length; k += 2, i++) {
      const what = needs[k]!,
        need = needs[k + 1]!,
        have = counts.available(what);
      const cx = left + (i % inCols) * (cellW + 10 * u),
        cy = y + 48 * u + Math.floor(i / inCols) * 24 * u,
        nk = key + 5 + i * 3;
      f.picture(nk, cx, cy + 1 * u, 20 * u, 20 * u, S_LABEL, "ui:inspect/" + reg.ids[what]);
      const amount = `${have} / ${need}`,
        aw = (amount.length * 8 + 6) * u;
      panelWords(f, nk + 1, cx + 24 * u, cy, cellW - 24 * u - aw, fitText(upper(itemLabel(reg, what)), cellW - 24 * u - aw, S_LABEL));
      const n = panelWords(f, nk + 2, cx + cellW - aw, cy, aw, amount);
      if (have < need) n.panelClass = "station-short panel-label";
    }
    if (!wide) by = y + 48 * u + Math.ceil(needs.length / 2 / inCols) * 24 * u + 5 * u;
    const can = Math.min(counts.canMake(t.item), MAKE_MOST);
    const one = panelButton(f, key + 3, bx, by, bw, 44 * u, "Craft 1", can > 0);
    one.label = touch ? "Craft one: or tap the tile twice" : "Craft one: or double-click the tile, or press E";
    const all = panelButton(f, key + 4, wide ? bx : bx + bw + 5 * u, wide ? by + 49 * u : by, bw, 44 * u, can > 1 ? "Craft all ×" + can : "Craft all", can > 0);
    all.label = touch ? "Craft as many as the bag allows" : "Craft as many as the bag allows: or press A";
  }
}
