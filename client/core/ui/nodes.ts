// A screen is a flat list of nodes, each with an explicit rectangle on a virtual canvas 720 units high, or as high as a
// short window has room for (canvasHeight). All layout is decided in core, so it can be tested in Bun without a browser.
// A node's key stays the same from frame to frame.
// Node objects are reused by list position, not key. Copy keys and values needed beyond the current frame.

import type { TextRun } from "../../../shared/net/chat.ts";
import { STYLES, LINE_HEIGHT, CHAR_ADVANCE } from "./style.ts";
import { FONT_ADVANCES, FONT_UNITS } from "./font-metrics.ts";

/** A filled rectangle. */
export const K_PANEL = 0;
/** One line of text. */
export const K_TEXT = 1;
/** A track filled from the left to `value` (0 to 1). */
export const K_BAR = 2;
/** A picture from the frame's image table, stretched to the rectangle: the whole of it, or the part `sx` to `sh` say. */
export const K_IMAGE = 3;
/** A text field the viewer types into. `text` is its content, owned by core. */
export const K_INPUT = 4;
/** A panel with a centred label that can be pressed. */
export const K_BUTTON = 5;
/** Native range interaction; core draws its track and thumb separately. */
export const K_SLIDER = 6;
/** A region turned by a press, as a dial: the pointer is held to it from the press to its release, and every move goes to it. */
export const K_DIAL = 7;
/** A text field whose content is never shown: a password. */
export const K_SECRET = 8;

/**
 * A control a finger holds (a touch zone, a button that acts while pressed): as a dial, the pointer stays with it from
 * the press to its release, and every move and a cancelled touch go to it.
 */
export const K_HOLD = 9;

export const CANVAS_HEIGHT = 720;
/** The narrowest canvas laid out: 720 units at 9 to 16. */
export const MIN_WIDTH = 405;
/**
 * The least a canvas unit is drawn at, in CSS pixels. A window too short for 720 units at that gets a shorter canvas,
 * so its controls keep their size and its screens are laid out for less room (planning/workstreams/touch.md).
 */
export const SCALE_FLOOR = 0.8;
/** The shortest canvas laid out: a small phone on its side. */
export const MIN_HEIGHT = 400;

/**
 * The canvas's height in units for a window of `widthPx` by `heightPx` CSS pixels. One scale serves both ways: 720
 * units high where the window is wide enough for that, taller where it is narrower than 9 to 16 (a phone upright, whose
 * canvas would otherwise be wider than its screen), and shorter where 720 would draw a unit under the floor.
 */
export function canvasHeight(widthPx: number, heightPx: number): number {
  const fit = Math.min(heightPx / CANVAS_HEIGHT, widthPx / MIN_WIDTH);
  const scale = Math.max(fit, Math.min(SCALE_FLOOR, widthPx / MIN_WIDTH));
  return Math.max(MIN_HEIGHT, Math.round(heightPx / Math.max(scale, 1e-6)));
}

export const MAX_ASPECT = 32 / 9;

/**
 * A strip that scrolls sideways, declared by `shelf` (shelf-math.ts). A node marked with it (UiNode.shelf) is its content,
 * placed as if it were not scrolled.
 */
export interface UiShelf {
  /** The same from frame to frame, as a node's key is: its scroll stays with it. */
  key: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its content's width from x. */
  contentW: number;
  /** How far its content is scrolled, in units, as the shell last saw it. */
  scrollLeft: number;
  /** A scroll asked of the shell, in units, or -1 for none. The shell clears it once done. */
  scrollTo: number;
  /** Its place among the frame's nodes, which sets what it is drawn over. */
  order: number;
}

export interface PanelPage {
  id: string;
  label: string;
  start: number;
  end: number;
  bottom: number;
  clearance: number;
  scrollRequest?: number;
  onScroll?(offset: number): void;
  nonmodal?: boolean;
  visit?: object;
  /** Units at the foot of the screen the page leaves uncovered, as the hotbar's band. */
  foot?: number;
  /** Units at the top the page leaves uncovered and scrolls under, as a fixed header's band. */
  head?: number;
}

export interface UiNode {
  panelClass?: string;
  key: number;
  kind: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Index into STYLES. */
  style: number;
  text: string;
  /** `text` in runs of ink, or null for one ink. Compared by reference: the same runs are the same array. */
  runs: readonly TextRun[] | null;
  /** Accessible name and hover detail, without permanent HUD text. */
  label: string;
  value: number;
  step: number;
  /** Index into the frame's image table, for K_IMAGE. */
  image: number;
  /** For K_IMAGE, the part of the image shown, in its pixels: left, top, width, height. A width of 0 shows all of it. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  interactive: boolean;
  /** Should hold the keyboard focus, for K_INPUT. */
  focus: boolean;
  /** A fill colour that replaces the style's, 0xRRGGBB. -1 for none. */
  tint: number;
  /** Opacity of the whole node, 0 to 1. */
  alpha: number;
  /** Who drew it: the index in SCREENS of a screen, WIDGET_OWNER - i for HUD widget i, or -1 for the interface itself. */
  owner: number;
  /** Its screen drew it with the HUD (Screen.play), not as the open screen. */
  inPlay: boolean;
  /** Its box is the ellipse inside it: a press on a corner goes to what lies under. */
  round: boolean;
  /** The shelf it is content of: its index in UiFrame.shelves plus one, or 0. */
  shelf: number;
  /** A press on it holds the pointer, and the shell says when it lifts into a drag (UiEvents.pointer kind 4). It must be interactive. */
  grab: boolean;
}

/** HUD widget i stamps its nodes with this less i. */
export const WIDGET_OWNER = -2;

/** A paint for a pen: a colour, or a gradient the pen made. */
export type Ink = string | { addColorStop(at: number, colour: string): void };

/** The part of a page's 2D context a painted picture draws with. Core names no browser type. */
export interface Pen {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  globalAlpha: number;
  globalCompositeOperation: string;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, from: number, to: number, counter?: boolean): void;
  fill(): void;
  stroke(): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): Exclude<Ink, string>;
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): Exclude<Ink, string>;
}

export interface UiImage {
  width: number;
  height: number;
  /** RGBA. */
  data: Uint8ClampedArray;
  /** Changes when `data` does. */
  version: number;
  /** Scaled smoothly, as a painting is, where a map's cells are kept square. */
  smooth?: boolean;
  /**
   * A file the page fetches the picture from, for an image too large to hand over by its pixels: a sheet of inventory
   * pictures. `data` may then be empty, and is the same picture where a tool fills it.
   */
  url?: string;
  /**
   * Draws the picture on a clear canvas of `width` by `height`, each time `version` changes: glass that turns or opens
   * (ui/touch-glass.ts). `data` is then empty.
   */
  paint?(pen: Pen): void;
}

/** Where a screen finds the picture of a definition (client/core/assets/icons.ts). */
export interface UiIcons {
  /** Points a K_IMAGE node at the picture of the definition `owner`, and is true; false where it has none. */
  place(n: UiNode, owner: string): boolean;
}

/** A figure's subject (FigureAsk): the survivor, or the tame whose box is open (ClientSession.subject). */
export const FIGURE_SURVIVOR = -1, FIGURE_TAME = -2;

/** What turns a figure: a drag along it, as a screen's pointer kinds (0 press, 1 release, 2 move, 3 cancel), and an arrow's step. */
export interface FigureTurner {
  pointer(kind: number, x: number): void;
  nudge(by: number): void;
}

/** What a stat sheet asks the scene to draw in its figure box (figure-box.ts): the survivor or a tame, turned. */
export interface FigureAsk {
  /** FIGURE_SURVIVOR or FIGURE_TAME. */
  subject: number;
  /** The figure box's image node, and the dial over it that turns it. */
  key: number;
  dial: number;
  /** The image's size, in units. */
  w: number;
  h: number;
  /** Whole turns from facing the viewer. */
  turn: number;
  /** A still, as a phone shows: drawn until it settles, then again only when it changes. */
  still: boolean;
  /** What the interface hands a drag on the dial and the arrows to while the dial has the focus (game-ui.ts). */
  turner: FigureTurner | null;
}

export class UiFrame {
  panelPage: PanelPage | null = null;
  /** The figure a sheet asks for this frame, or null. The scene draws it a frame later (game-app.ts). */
  figure: FigureAsk | null = null;
  diagnosticPage: PanelPage | null = null;
  /** A second column that scrolls on its own beside panelPage, such as an open box beside the bag. Non-modal. */
  sidePage: PanelPage | null = null;
  /** A third column between the two, such as a tame's stat sheet between the bag and its contents. Non-modal. */
  midPage: PanelPage | null = null;
  width = 1280;
  height = CANVAS_HEIGHT;
  /** What the screen's edges take from each side (a notch, a home bar), in units: anchored things stay inside. */
  left = 0;
  top = 0;
  right = 0;
  bottom = 0;
  /** CSS pixels to a unit, where the app knows it: pictures cut into slices meet on whole pixels (snap). */
  unit = 1;
  count = 0;
  readonly nodes: UiNode[] = [];
  readonly images: (UiImage | null)[] = [null];
  /** The inventory pictures, or null where there are none: then every item shows its swatch. */
  icons: UiIcons | null = null;
  /** Stamped on each node added: the screen being built (UiNode.owner), and whether it draws with the HUD. */
  owner = -1;
  inPlay = false;
  /** The shelves declared this frame are the first `shelfCount`; the rest keep their scroll for a later frame. */
  readonly shelves: UiShelf[] = [];
  shelfCount = 0;
  /** Stamped on each node added (UiNode.shelf): set it to what `shelf` returned for its content, and back to 0 after. */
  onShelf = 0;
  /** A drag is under way: the shell keeps a finger's move from scrolling anything. */
  dragging = false;

  /** `aspect` is width over height, and `height` the canvas's in units (canvasHeight). */
  begin(aspect: number, height = CANVAS_HEIGHT): void {
    this.height = height;
    this.owner = -1;
    this.inPlay = false;
    this.shelfCount = this.onShelf = 0;
    this.dragging = false;
    // Never narrower than the narrowest layout, which a canvas taller than 720 reaches at less than 9 to 16.
    this.width = Math.max(MIN_WIDTH, Math.round(height * Math.min(aspect, MAX_ASPECT)));
    this.count = 0;
    this.panelPage = this.diagnosticPage = this.sidePage = this.midPage = this.figure = null;
  }

  add(key: number, kind: number, x: number, y: number, w: number, h: number, style: number): UiNode {
    let n = this.nodes[this.count];
    if (!n) {
      n = { key: 0, kind: 0, x: 0, y: 0, w: 0, h: 0, style: 0, text: "", runs: null, label: "", value: 0, step: .01, image: 0, sx: 0, sy: 0, sw: 0, sh: 0, interactive: false, focus: false, tint: -1, alpha: 1, owner: -1, inPlay: false, round: false, shelf: 0, grab: false };
      this.nodes.push(n);
    }
    this.count++;
    n.panelClass = undefined;
    n.key = key;
    n.kind = kind;
    n.x = x;
    n.y = y;
    n.w = w;
    n.h = h;
    n.style = style;
    n.text = "";
    n.runs = null;
    n.label = "";
    n.value = 0;
    n.step = .01;
    n.image = 0;
    n.sx = n.sy = n.sw = n.sh = 0;
    n.interactive = false;
    n.focus = false;
    n.tint = -1;
    n.alpha = 1;
    n.owner = this.owner;
    n.inPlay = this.inPlay;
    n.round = false;
    n.shelf = this.onShelf;
    n.grab = false;
    return n;
  }

  /** The height comes from the style's font. */
  text(key: number, x: number, y: number, w: number, style: number, text: string): UiNode {
    const n = this.add(key, K_TEXT, x, y, w, lineHeight(style), style);
    n.text = text;
    return n;
  }

  /**
   * The picture of the definition `owner` as a K_IMAGE node, where there is one. Null where there is not, and nothing is
   * added: the caller draws what stands in.
   */
  picture(key: number, x: number, y: number, w: number, h: number, style: number, owner: string): UiNode | null {
    if (!this.icons) return null;
    const n = this.add(key, K_IMAGE, x, y, w, h, style);
    if (this.icons.place(n, owner)) return n;
    this.count--;
    return null;
  }

  /** `v` moved to the nearest whole CSS pixel. */
  snap(v: number): number {
    return Math.round(v * this.unit) / this.unit;
  }

  find(key: number): UiNode | null {
    for (let i = 0; i < this.count; i++) if (this.nodes[i]!.key === key) return this.nodes[i]!;
    return null;
  }
}

export function lineHeight(style: number): number {
  return Math.ceil(STYLES[style]!.font * LINE_HEIGHT);
}

/**
 * The key a node made from another's stands for: a slider's parts (slider.ts), a vital's (vitals.ts), a glass panel's
 * slices (skin.ts), and the lights and lines a control adds 60,000 to 99,999 above its own key (menu.ts, settings.ts).
 */
export function baseKey(key: number): number {
  if (key >= 10000000) return key;
  if (key >= 4000000) return Math.floor((key - 4000000) / 4);
  if (key >= 3000000 && key < 3100000) return Math.floor((key - 3000000) / 4);
  if (key >= 3000000) return key;
  if (key >= 2000000) return Math.floor((key - 2000000) / 16);
  if (key >= 60000 && key < 100000) return key % 10000;
  return key;
}

/** Advance with kerning disabled, matching the bundled face in the shell. */
export function glyphAdvance(code: number, style: number): number {
  const s = STYLES[style]!;
  return s.font * (s.sans ? (FONT_ADVANCES[code] ?? FONT_UNITS) / FONT_UNITS : CHAR_ADVANCE);
}

export function textWidth(text: string, style: number): number {
  let width = 0;
  for (const c of text) width += glyphAdvance(c.codePointAt(0)!, style);
  return width;
}

/** Characters that fit in `width`. */
export function columns(width: number, style: number): number {
  const s = STYLES[style]!;
  return Math.max(1, Math.floor(width / (s.font * (s.sans ? .92 : CHAR_ADVANCE))));
}

/** Fits live labels by measured advance instead of cutting a surrogate or assuming equal-width letters. */
export function fitText(text: string, width: number, style: number): string {
  if (textWidth(text, style) <= width) return text;
  let out = "", used = 0;
  if (width < textWidth("…", style)) return "";
  const end = "…", room = Math.max(0, width - textWidth(end, style));
  for (const c of text) {
    const next = glyphAdvance(c.codePointAt(0)!, style);
    if (used + next > room) break;
    out += c; used += next;
  }
  return out + end;
}

/** Word wrapping with the face's actual advances, retaining complete Unicode characters. */
export function wrapText(text: string, width: number, style: number, out: string[]): void {
  let rest = text;
  while (textWidth(rest, style) > width) {
    let cut = 0, used = 0;
    for (const c of rest) {
      const next = glyphAdvance(c.codePointAt(0)!, style);
      if (cut && used + next > width) break;
      used += next; cut += c.length;
    }
    const space = rest.lastIndexOf(" ", cut);
    if (space > 0) cut = space;
    out.push(rest.slice(0, cut));
    rest = rest.slice(rest[cut] === " " ? cut + 1 : cut);
  }
  out.push(rest);
}

/** Appends the rows wrapText makes of the runs' text joined, each row its runs' pieces in their inks. */
export function wrapRuns(runs: readonly TextRun[], width: number, style: number, out: TextRun[][]): void {
  let all = "";
  for (const r of runs) all += r.text;
  const rows: string[] = [];
  wrapText(all, width, style, rows);
  let start = 0;
  for (let i = 0; i < rows.length; i++) {
    const end = start + rows[i]!.length;
    const row: TextRun[] = [];
    for (let k = 0, from = 0; k < runs.length && from < end; from += runs[k]!.text.length, k++) {
      const r = runs[k]!;
      const a = Math.max(start, from) - from, b = Math.min(end, from + r.text.length) - from;
      if (b > a) row.push(r.ink === undefined ? { text: r.text.slice(a, b) } : { text: r.text.slice(a, b), ink: r.ink });
    }
    out.push(row);
    // wrapText drops the space a row breaks at.
    start = i < rows.length - 1 && all[end] === " " ? end + 1 : end;
  }
}

/** Appends rows of at most `cols` characters to `out`, breaking at spaces where it can. */
export function wrap(text: string, cols: number, out: string[]): void {
  let rest = text;
  while (rest.length > cols) {
    let cut = rest.lastIndexOf(" ", cols);
    if (cut <= 0) cut = cols;
    out.push(rest.slice(0, cut));
    rest = rest.slice(rest[cut] === " " ? cut + 1 : cut);
  }
  out.push(rest);
}
