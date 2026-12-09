// The build strip drawn over the hotbar while building: on a rail, the groups' names and the buttons that make the
// chosen piece, and under them the pieces as tiles (build-strip.ts holds what it shows). By touch it is one row over the
// belt that scrolls, with a button for the next group first. Late code: it comes with the editor.

import type { Registry } from "../../../shared/content/registry.ts";
import { ENTRY_DIM, GROUP_NAMES, shortCount, shortMore } from "../build-catalog.ts";
import type { BuildStrip } from "../build-strip.ts";
import { MAKE_STATION } from "../craft-counts.ts";
import { MARGIN, hotbarCell, hotbarLeft, hotbarTop } from "../hud/layout.ts";
import { PAD_RIM } from "../touch.ts";
import { line, tile } from "./dock-visual.ts";
import { itemLabel } from "./item-words.ts";
import { K_BAR, K_BUTTON, K_PANEL, fitText, textWidth, type UiFrame, type UiNode } from "./nodes.ts";
import type { ScreenCtx } from "./screen.ts";
import { shelf } from "./shelf-math.ts";
import { StripBase } from "./strip-base.ts";
import { S_HUD_COUNT, S_HUD_HIT, S_KEY_SMALL, S_LABEL, addStyles } from "./style.ts";

export const KEY_STRIP = 51000;
const KEY_RAIL = KEY_STRIP, KEY_MESSAGE = KEY_STRIP + 1, KEY_BEFORE = KEY_STRIP + 2, KEY_AFTER = KEY_STRIP + 3;
const KEY_DOTS = KEY_STRIP + 4, KEY_RING = KEY_STRIP + 5, KEY_SHELF = KEY_STRIP + 7;
/** By touch, the button for the next group. */
export const KEY_STRIP_GROUP = KEY_STRIP + 6;
/** A group's name, plus the group. */
export const KEY_STRIP_CHIP = KEY_STRIP + 10;
/** The make buttons, plus a MAKE_ below. */
export const KEY_STRIP_MAKE = KEY_STRIP + 20;
/** Each tile, eight keys from here on per slot: its hit box first. */
export const KEY_STRIP_TILE = KEY_STRIP + 100;
export const MAKE_BACK = 0, MAKE_ONE = 1, MAKE_FIVE = 2, MAKE_ALL = 3, MAKE_STOP = 4;
/** Tiles drawn at once at most: their keys go round. */
const SLOTS = 40;
/** On the rail: tiles and their pitch, the names' row, its gap to the tiles. By touch, in CSS px. */
const TILE = 44, PITCH = 48, CHIP = 18, TOUCH_TILE = 46, TOUCH_PITCH = 50, TOUCH_GROUP = 58;

/** Names short enough for a narrow rail and for the touch group button. */
const SHORT_NAMES: readonly string[] = ["Recent", "Found.", "Walls", "Roofs", "Doors", "Stairs", "Craft", "Other"];
const ONE_NAME: readonly string[] = GROUP_NAMES.map((n) => `‹ ${n} ›`);
const TOUCH_NAMES: readonly string[] = SHORT_NAMES.map((n) => `${n} ›`);
const DESK_MAKE: readonly string[] = ["", "G  ×1", "⇧G  ×5", "Hold G  all", "⌫  stop"];
const TOUCH_MAKE: readonly string[] = ["‹ Back", "Make 1", "Make 5", "All", "Stop"];
const MAKE_WORDS: readonly string[] = ["Back to the pieces", "Make 1 (G)", "Make 5 (Shift+G)", "Make all you can (hold G)", "Stop making (Backspace)"];
const NOTHING = "Nothing to build yet. Learn a building engram (P), then gather what it needs.";

/** The tiers' colours, TIER_NAMES' order and none last: the line under a tile, which fills as a unit is made. */
const TIER_INKS = [0xd9c27c, 0xb4804c, 0xaab4bc, 0x82c6ea, 0xb690ff, 0x7f9aa8];
const S_CHIP = addStyles([
  { fill: 0, ink: 0xc8e2ee, font: 11, align: 1, shadow: true, sans: true },
  { fill: 0, ink: 0xe4f4fb, font: 12, align: 1, shadow: true, sans: true },
  { fill: 0, ink: 0x62e6cc, font: 10, align: 2, shadow: true, sans: true },
  { fill: 0, ink: 0xe8f8ff, font: 8, align: 0, shadow: true, sans: true },
  { fill: 0x00000066, ink: 0xffffff, font: 11, align: 0, shadow: false },
  ...TIER_INKS.map((ink) => ({ fill: ((ink << 8) | 0x55) >>> 0, ink, font: 11, align: 0, shadow: false })),
]);
const S_TOUCH = S_CHIP + 1, S_MORE = S_CHIP + 2, S_DOTS = S_CHIP + 3, S_HOLD = S_CHIP + 4, S_TIER = S_CHIP + 5;

const rail = { x: 0, y: 0, w: 0, h: 72 };

/**
 * Where the rail stands by a mouse: over the hotbar, or over the field hubs where they stand above it; right of the chat
 * box and left of the buffs. The same object each time.
 */
export function railBox(f: UiFrame): typeof rail {
  const cell = hotbarCell(f, 10), x0 = hotbarLeft(f, 10), hub = Math.max(24, Math.min(36, Math.floor((x0 - f.left - 16) / 3)));
  rail.y = hotbarTop(f, 10) - (x0 < f.left + 120 ? hub + 10 : 5) - rail.h;
  // The closed chat box's width is chat.ts's, the buffs' column buffs.ts's, the hubs' size field-dock.ts's.
  rail.x = Math.max(x0, f.left + MARGIN * 2 + Math.max(180, Math.min(285, f.width * .22)));
  rail.w = Math.min(x0 + 10 * (cell + 3) - 3, f.width - f.right - 290) - rail.x;
  return rail;
}

/** What the drawing keeps from frame to frame. */
export class StripDrawn {
  /** The first tile on the rail. */
  first = 0;
  /** By touch: the piece and group the shelf last scrolled to, the key a finger went down on, and the make row. */
  scrolledItem = -1;
  scrolledGroup = -1;
  pressed = -1;
  makeRow = false;
  makeFor = 0;
  /** Frames of drawing unseen done, so the page has made the nodes before build mode first wants them. */
  warmed = 0;
  /** The item drawn in each slot, by the slots' keys. */
  readonly slotItem = new Int32Array(SLOTS);
  /** Per item: its name, and its name fitted to a tile. Per entry: the counts' words and the counts they say. */
  private readonly names = new Map<number, string>();
  private readonly shortNames = new Map<number, string>();
  private heldSaid = new Int32Array(0);
  private moreSaid = new Int32Array(0);
  private heldWords: string[] = [];
  private moreWords: string[] = [];
  private readonly dots = new Map<number, string>();
  private nothingW = -1;
  private nothingWords = "";

  name(reg: Registry, item: number): string {
    let s = this.names.get(item);
    if (s === undefined) this.names.set(item, (s = itemLabel(reg, item)));
    return s;
  }

  short(reg: Registry, item: number, w: number): string {
    let s = this.shortNames.get(item);
    if (s === undefined) this.shortNames.set(item, (s = fitText(this.name(reg, item), w, S_KEY_SMALL)));
    return s;
  }

  /** "12", "1.2k": entry `e`'s count carried, made anew only when it moves. */
  held(e: number, n: number, entries: number): string {
    this.size(entries);
    if (this.heldSaid[e] !== n) [this.heldSaid[e], this.heldWords[e]] = [n, shortCount(n)];
    return this.heldWords[e]!;
  }

  more(e: number, n: number, entries: number): string {
    this.size(entries);
    if (this.moreSaid[e] !== n) [this.moreSaid[e], this.moreWords[e]] = [n, shortMore(n)];
    return this.moreWords[e]!;
  }

  /** The message for a rail with no tiles, fitted to `w`. */
  nothing(w: number): string {
    if (this.nothingW !== w) [this.nothingW, this.nothingWords] = [w, fitText(NOTHING, w, S_LABEL)];
    return this.nothingWords;
  }

  /** "●○○": form `at` of `n`. */
  form(at: number, n: number): string {
    const k = n * 64 + at;
    let s = this.dots.get(k);
    if (s === undefined) this.dots.set(k, (s = "○".repeat(at) + "●" + "○".repeat(n - at - 1)));
    return s;
  }

  private size(entries: number): void {
    if (this.heldSaid.length >= entries) return;
    this.heldSaid = new Int32Array(entries).fill(-1);
    this.moreSaid = new Int32Array(entries).fill(-1);
    this.heldWords = new Array<string>(entries).fill("");
    this.moreWords = new Array<string>(entries).fill("");
  }
}

/** Frames the strip is drawn unseen in, a part each, once the editor has come. */
const WARM = 5;

export class StripPanel extends StripBase {
  play(f: UiFrame, c: ScreenCtx): void {
    const b = this.builder, s = c.session, reg = c.registry;
    if (!b || !s || !reg) return;
    const d = (this.drawn ??= new StripDrawn()), touch = c.inputDevice === 2, strip = b.strip;
    // By touch the row's place is the touch layer's, as the stick's and the cluster's are.
    if (touch && !c.touchDock) return;
    const box = touch ? c.touchDock!.stripRow(f, c.settings.padTravel + PAD_RIM) : railBox(f);
    if (!b.active || s.driving >= 0 || !strip.view) {
      d.makeRow = false;
      if (d.warmed < WARM) this.warm(f, d, box, touch, d.warmed++);
      return;
    }
    // Another screen up hides it. By touch the field menu's page dims it, as the belt lifted under a thumb does; by a mouse
    // the page's tray stands where it is.
    let page = false;
    for (let i = 0; i < c.screens.length; i++) {
      const o = c.screens[i]!;
      if (o === this || !o.isOpen()) continue;
      if (!o.keepsField || !touch) return;
      page ||= o.name === "dock";
    }
    const dim = page || (c.hud?.dockBelt?.lift ?? 0) > .05, item = b.choice.item;
    if (d.makeFor !== item) d.makeRow = false;
    const start = f.count;
    if (touch) this.drawTouch(f, d, strip, reg, box, item);
    else this.drawRail(f, d, strip, reg, box, item);
    if (dim) for (let i = start; i < f.count; i++) {
      const n = f.nodes[i]!;
      n.alpha *= .45;
      n.interactive = false;
    }
  }

  pointer(kind: number, key: number, _x: number, _y: number, _button: number, c: ScreenCtx): boolean {
    const d = this.drawn, strip = this.builder?.strip;
    if (!d || !strip || key < KEY_STRIP || key >= KEY_STRIP + 500) return false;
    // A finger acts as it lifts on what it went down on, so a drag that scrolls the shelf chooses nothing.
    if (c.finger !== 0) {
      if (kind === 0) d.pressed = key;
      else if (kind === 1 && d.pressed === key) this.act(d, strip, key, true, c);
      if (kind === 1 || kind === 3) d.pressed = -1;
      return true;
    }
    if (kind === 0) this.act(d, strip, key, false, c);
    return true;
  }

  private act(d: StripDrawn, strip: BuildStrip, key: number, finger: boolean, c: ScreenCtx): void {
    const item = this.builder!.choice.item;
    if (key === KEY_STRIP_GROUP) {
      c.hear("tab");
      return strip.stepGroup(1);
    }
    if (key >= KEY_STRIP_CHIP && key < KEY_STRIP_CHIP + GROUP_NAMES.length) {
      const g = key - KEY_STRIP_CHIP;
      c.hear("tab");
      return g === strip.group ? strip.stepGroup(1) : strip.openGroup(g);
    }
    if (key >= KEY_STRIP_MAKE && key <= KEY_STRIP_MAKE + MAKE_STOP) {
      const k = key - KEY_STRIP_MAKE;
      if (k === MAKE_BACK) {
        d.makeRow = false;
        c.hear("back");
      } else if (k === MAKE_STOP) strip.takeBack();
      else c.hear(strip.make(k === MAKE_ONE ? 1 : k === MAKE_FIVE ? 5 : Infinity) > 0 ? "craft/queue" : "error");
      return;
    }
    if (key < KEY_STRIP_TILE || (key - KEY_STRIP_TILE) % 8 !== 0) return;
    const chosen = d.slotItem[(key - KEY_STRIP_TILE) / 8] ?? 0;
    if (chosen === 0) return;
    // By touch the chosen tile pressed again offers to make it; where it is made at a station, says so.
    if (finger && chosen === item) {
      if (strip.view?.counts.why(item) === MAKE_STATION) strip.make(1);
      else [d.makeRow, d.makeFor] = [true, item];
      return;
    }
    strip.choose(chosen, true);
  }

  /** The rail over the hotbar: the names and make buttons, then the tiles, as many as fit, round the chosen one. */
  private drawRail(f: UiFrame, d: StripDrawn, strip: BuildStrip, reg: Registry, box: { x: number; y: number; w: number; h: number }, item: number): void {
    const { x, y, w, h } = box, view = strip.view!, counts = view.counts;
    f.add(KEY_RAIL, K_PANEL, x, y, w, h, S_HUD_HIT).panelClass = "instrument-glass";
    let right = x + w - 4;
    const why = counts.why(item), can = counts.canMake(item) > 0;
    if (why !== MAKE_STATION) {
      for (let k = MAKE_STOP; k >= MAKE_ONE; k--) {
        if (k === MAKE_STOP && counts.making(item) === 0) continue;
        const words = DESK_MAKE[k]!, bw = Math.ceil(textWidth(words, S_CHIP)) + 12;
        const n = this.button(f, KEY_STRIP_MAKE + k, right - bw, y + 4, bw, CHIP, S_CHIP, words, false);
        n.label = MAKE_WORDS[k]!;
        if (!can && k !== MAKE_STOP) n.alpha = .5;
        right -= bw + 4;
      }
    }
    this.chips(f, strip, x + 4, right - 4, y + 4);
    const tiles = strip.tiles, count = tiles.length, ty = y + 24;
    if (count === 0) {
      f.text(KEY_MESSAGE, x + 8, ty + 12, w - 16, S_LABEL, d.nothing(w - 16));
      return;
    }
    let left = x + 4, room = w - 8, fits = Math.max(1, Math.floor((room + PITCH - TILE) / PITCH));
    const over = count > fits;
    if (over) {
      left += 10;
      room -= 20;
      fits = Math.max(1, Math.floor((room + PITCH - TILE) / PITCH));
    }
    const at = tiles.indexOf(item);
    if (at >= 0 && at < d.first) d.first = at;
    else if (at >= d.first + fits) d.first = at - fits + 1;
    d.first = Math.max(0, Math.min(d.first, count - fits));
    for (let i = d.first; i < Math.min(count, d.first + fits); i++) this.tile(f, d, strip, reg, i, left + (i - d.first) * PITCH, ty, TILE, item);
    if (!over) return;
    f.text(KEY_BEFORE, x + 3, ty + 14, 8, S_CHIP, "‹").alpha = d.first > 0 ? 1 : .3;
    f.text(KEY_AFTER, x + w - 11, ty + 14, 8, S_CHIP, "›").alpha = d.first + fits < count ? 1 : .3;
  }

  /** The groups' names from `left` to `right`: those with tiles, in full where they fit, else short, else the one shown alone. */
  private chips(f: UiFrame, strip: BuildStrip, left: number, right: number, y: number): void {
    let full = 0, short = 0;
    for (let g = 0; g < GROUP_NAMES.length; g++) {
      if (g !== strip.group && !strip.has(g)) continue;
      full += Math.ceil(textWidth(GROUP_NAMES[g]!, S_CHIP)) + 16;
      short += Math.ceil(textWidth(SHORT_NAMES[g]!, S_CHIP)) + 16;
    }
    if (short > right - left) {
      const words = ONE_NAME[strip.group]!;
      this.button(f, KEY_STRIP_CHIP + strip.group, left, y, Math.min(right - left, Math.ceil(textWidth(words, S_CHIP)) + 12), CHIP, S_CHIP, words, true);
      return;
    }
    const names = full <= right - left ? GROUP_NAMES : SHORT_NAMES;
    for (let g = 0, x = left; g < GROUP_NAMES.length; g++) {
      if (g !== strip.group && !strip.has(g)) continue;
      const bw = Math.ceil(textWidth(names[g]!, S_CHIP)) + 12;
      this.button(f, KEY_STRIP_CHIP + g, x, y, bw, CHIP, S_CHIP, names[g]!, g === strip.group).label = GROUP_NAMES[g]!;
      x += bw + 4;
    }
  }

  /** By touch: the group button, then the tiles on a shelf a finger drags; or with the chosen tile pressed again, the make row. */
  private drawTouch(f: UiFrame, d: StripDrawn, strip: BuildStrip, reg: Registry, box: { x: number; y: number; w: number; h: number }, item: number): void {
    const u = 1 / f.unit, { x, y, w, h } = box;
    f.add(KEY_RAIL, K_PANEL, x, y, w, h, S_HUD_HIT).panelClass = "instrument-glass";
    if (d.makeRow) {
      const gap = 4 * u, bw = (w - 4 * gap) / 5, making = strip.view!.counts.making(item) > 0;
      for (let k = MAKE_BACK; k <= MAKE_STOP; k++) {
        const n = this.button(f, KEY_STRIP_MAKE + k, x + k * (bw + gap), y, bw, h, S_TOUCH, TOUCH_MAKE[k]!, false);
        n.label = TOUCH_MAKE[k]!;
        if (k === MAKE_STOP && !making) {
          n.alpha = .45;
          n.interactive = false;
        }
      }
      return;
    }
    const gw = TOUCH_GROUP * u;
    this.button(f, KEY_STRIP_GROUP, x, y, gw, h, S_TOUCH, TOUCH_NAMES[strip.group]!, false).label = "Next group";
    const tiles = strip.tiles, count = tiles.length, sx = x + gw + 4 * u, sw = x + w - sx;
    if (count === 0) {
      f.text(KEY_MESSAGE, sx + 4 * u, y + 4 * u, sw - 8 * u, S_LABEL, d.nothing(sw - 8 * u));
      return;
    }
    const pitch = TOUCH_PITCH * u, size = TOUCH_TILE * u, contentW = count * pitch - (pitch - size);
    const mark = shelf(f, KEY_SHELF, sx, y, sw, h, contentW), sh = mark > 0 ? f.shelves[mark - 1]! : null;
    const at = tiles.indexOf(item);
    // The chosen tile is scrolled into view when it or the group changes, not while a finger drags.
    if (sh && (d.scrolledItem !== item || d.scrolledGroup !== strip.group)) {
      [d.scrolledItem, d.scrolledGroup] = [item, strip.group];
      const from = at < 0 ? 0 : at * pitch;
      if (at < 0 || from < sh.scrollLeft || from + size > sh.scrollLeft + sw) sh.scrollTo = Math.max(0, Math.min(contentW - sw, from - (sw - size) / 2));
    }
    const scroll = sh ? sh.scrollLeft : 0, first = Math.max(0, Math.floor(scroll / pitch) - 3);
    const last = Math.min(count, first + SLOTS, Math.ceil((scroll + sw) / pitch) + 3);
    f.onShelf = mark;
    for (let i = first; i < last; i++) {
      // Without a shelf, what does not fit is left out.
      if (!sh && i * pitch + size > sw) break;
      this.tile(f, d, strip, reg, i, sx + i * pitch, y, size, item);
    }
    f.onShelf = 0;
  }

  /** Tile `i` of the group shown, `size` square at `x`, `y`. */
  private tile(f: UiFrame, d: StripDrawn, strip: BuildStrip, reg: Registry, i: number, x: number, y: number, size: number, chosen: number): void {
    const view = strip.view!, item = strip.tiles[i]!, e = view.catalog.entryOf[item]!, slot = i % SLOTS, key = KEY_STRIP_TILE + slot * 8;
    const lit = item === chosen, alpha = (view.flags[e]! & ENTRY_DIM) !== 0 ? .42 : 1, entries = view.catalog.entries.length;
    d.slotItem[slot] = item;
    const back = tile(f, key + 1, x, y, size, size, lit);
    if (back) back.alpha = alpha;
    else line(f, key + 1, x, y, size, size, lit ? 0x2f7494 : 0x0d2a3c, (lit ? .95 : .72) * alpha);
    const icon = f.picture(key + 2, x + size * .16, y + size * .1, size * .68, size * .68, S_LABEL, reg.ids[item]!);
    if (icon) icon.alpha = alpha;
    else f.text(key + 2, x + 2, y + size * .3, size - 4, S_KEY_SMALL, d.short(reg, item, size - 4)).alpha = alpha;
    const held = view.held[e]!, more = view.more[e]!;
    if (held > 0) f.text(key + 3, x + 2, y + size - 18, size - 5, S_HUD_COUNT, d.held(e, held, entries)).alpha = alpha;
    if (more > 0) f.text(key + 4, x + 2, y + 1, size - 4, S_MORE, d.more(e, more, entries)).alpha = alpha;
    // The tier's line, which fills from its start while a unit of the piece is made.
    const done = strip.unitDone(item, reg), bar = f.add(key + 5, K_BAR, x + 4, y + size - 4, size - 8, 2, S_TIER + view.catalog.entries[e]!.tier);
    bar.value = done > 0 ? done : 1;
    bar.alpha = alpha;
    if (lit) this.chosenMarks(f, d, strip, reg, x, y, size);
    const hit = this.button(f, key, x, y, size, size, S_HUD_HIT, "", false);
    hit.label = d.name(reg, item);
    hit.panelClass = undefined;
  }

  /** On the chosen tile: its form among the item's forms, and the ring that fills while G is held. */
  private chosenMarks(f: UiFrame, d: StripDrawn, strip: BuildStrip, reg: Registry, x: number, y: number, size: number): void {
    const b = this.builder!, forms = reg.places[b.choice.item]?.length ?? 0;
    if (forms > 1) f.text(KEY_DOTS, x + 3, y + 1, size - 6, S_DOTS, d.form((b.wheelOpen ? b.wheelAt : b.variant) % forms, forms));
    const hold = strip.holding();
    if (hold <= 0) return;
    const r = size * (.8 + .3 * hold), ring = f.picture(KEY_RING, x + (size - r) / 2, y + (size - r) / 2, r, r, S_LABEL, "ui:part-dial");
    if (ring) ring.alpha = .35 + .65 * hold;
    else f.add(KEY_RING, K_BAR, x + 3, y + size * .45, size - 6, 4, S_HOLD).value = hold;
  }

  /** A button with `words`, lit when `chosen`. */
  private button(f: UiFrame, key: number, x: number, y: number, w: number, h: number, style: number, words: string, chosen: boolean): UiNode {
    const n = f.add(key, K_BUTTON, x, y, w, h, style);
    n.text = words;
    n.label = words;
    n.interactive = true;
    n.panelClass = chosen ? "instrument-key instrument-chosen" : "instrument-key";
    return n;
  }

  /** Part `part` of the strip drawn unseen and dead, so its nodes are made before build mode first wants them. */
  private warm(f: UiFrame, d: StripDrawn, box: { x: number; y: number; w: number; h: number }, touch: boolean, part: number): void {
    const start = f.count, u = touch ? 1 / f.unit : 1, size = (touch ? TOUCH_TILE : TILE) * u, pitch = (touch ? TOUCH_PITCH : PITCH) * u;
    const slots = touch ? 24 : 15, per = Math.ceil(slots / (WARM - 1));
    if (part === 0) {
      f.add(KEY_RAIL, K_PANEL, box.x, box.y, box.w, box.h, S_HUD_HIT).panelClass = "instrument-glass";
      for (let g = 0; g < GROUP_NAMES.length; g++) this.button(f, KEY_STRIP_CHIP + g, box.x + g * 40, box.y, 36, CHIP, S_CHIP, SHORT_NAMES[g]!, false);
      for (let k = MAKE_BACK; k <= MAKE_STOP; k++) this.button(f, KEY_STRIP_MAKE + k, box.x + k * 40, box.y, 36, CHIP, S_CHIP, DESK_MAKE[k]!, false);
      this.button(f, KEY_STRIP_GROUP, box.x, box.y, 40, 40, S_TOUCH, TOUCH_NAMES[0]!, false);
      f.text(KEY_DOTS, box.x, box.y, 20, S_DOTS, "●");
    }
    for (let slot = Math.max(0, part - 1) * per; part > 0 && slot < Math.min(slots, part * per); slot++) {
      const key = KEY_STRIP_TILE + slot * 8, x = box.x + slot * pitch, y = box.y;
      if (!tile(f, key + 1, x, y, size, size, false)) line(f, key + 1, x, y, size, size, 0x0d2a3c, 1);
      if (!f.picture(key + 2, x, y, size, size, S_LABEL, "ui:part-tile")) f.text(key + 2, x, y, size, S_KEY_SMALL, "");
      f.text(key + 3, x, y, size, S_HUD_COUNT, "");
      f.text(key + 4, x, y, size, S_MORE, "");
      f.add(key + 5, K_BAR, x, y, size, 2, S_TIER);
      this.button(f, key, x, y, size, size, S_HUD_HIT, "", false).panelClass = undefined;
    }
    for (let i = start; i < f.count; i++) [f.nodes[i]!.alpha, f.nodes[i]!.interactive] = [0, false];
  }
}
