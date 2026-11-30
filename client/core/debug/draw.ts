// What the debug bar builds its interface with. The bar lays its nodes out a few times a second, or when something is
// pressed, into a record; every frame between, it plays the record into the interface's frame. Keys are handed out in
// order from KEY_DEBUG, and a pressed key finds its action and argument in two tables.

import { K_BUTTON, K_IMAGE, K_PANEL, K_TEXT, fitText, lineHeight, textWidth, type UiFrame } from "../ui/nodes.ts";
import { D_DIM, D_DRAWER, D_HEAD, D_NUM, D_TAB_ON, D_WELL } from "./styles.ts";

/** The debug bar's keys, clear of every other screen's. */
export const KEY_DEBUG = 600000;
/** Nodes in a record at most. */
const MOST = 3000;

interface Rec {
  kind: number;
  x: number;
  y: number;
  w: number;
  h: number;
  style: number;
  text: string;
  label: string;
  tint: number;
  alpha: number;
  image: number;
  interactive: boolean;
}

export class Draw {
  private readonly recs: Rec[] = [];
  private n = 0;
  bottom = 0;

  extend(y: number): void {
    this.bottom = Math.max(this.bottom, y);
  }
  /** What pressing each node does, and with what, by its place in the record. */
  readonly act = new Int32Array(MOST);
  readonly arg = new Int32Array(MOST);

  /** Starts a new record. */
  begin(): void {
    this.n = this.bottom = 0;
  }

  get count(): number {
    return this.n;
  }

  private rec(kind: number, x: number, y: number, w: number, h: number, style: number, act: number, arg: number): Rec | null {
    if (this.n >= MOST) return null;
    let r = this.recs[this.n];
    if (!r) this.recs.push((r = { kind: 0, x: 0, y: 0, w: 0, h: 0, style: 0, text: "", label: "", tint: -1, alpha: 1, image: 0, interactive: false }));
    this.act[this.n] = act;
    this.arg[this.n] = arg;
    this.n++;
    r.kind = kind;
    r.x = x;
    r.y = y;
    r.w = w;
    r.h = h;
    r.style = style;
    r.text = r.label = "";
    r.tint = -1;
    r.alpha = 1;
    r.image = 0;
    r.interactive = act !== 0;
    return r;
  }

  /** A filled box in `style`, or in `tint` (0xRRGGBB) where one is given. Pressable where `act` is not 0. */
  box(x: number, y: number, w: number, h: number, style: number, tint = -1, alpha = 1, act = 0, arg = 0): void {
    const r = this.rec(K_PANEL, x, y, w, h, style, act, arg);
    if (!r) return;
    r.tint = tint;
    r.alpha = alpha;
  }

  /** One line of words, cut to fit `w`. Returns the line's height. */
  text(x: number, y: number, w: number, style: number, text: string, act = 0, arg = 0, label = ""): number {
    const h = lineHeight(style), r = this.rec(K_TEXT, x, y, w, h, style, act, arg);
    if (r) {
      r.text = textWidth(text, style) <= w ? text : fitText(text, w, style);
      r.label = label;
    }
    return h;
  }

  /** A section's heading. Returns the room it takes. */
  heading(x: number, y: number, w: number, text: string): number {
    return this.text(x, y, w, D_HEAD, text) + 2;
  }

  /** A label at the left of `w` and its value at the right. Returns the line's height. */
  pair(x: number, y: number, w: number, label: string, value: string, valueStyle = D_NUM): number {
    const v = Math.min(w * 0.55, textWidth(value, valueStyle) + 2);
    this.text(x, y, w - v - 6, D_DIM, label);
    return this.text(x + w - v, y, v, valueStyle, value);
  }

  /** A button with its words in the middle. */
  button(x: number, y: number, w: number, h: number, style: number, text: string, act: number, arg = 0, label = ""): void {
    const r = this.rec(K_BUTTON, x, y, w, h, style, act, arg);
    if (!r) return;
    r.text = textWidth(text, style) <= w - 6 ? text : fitText(text, w - 6, style);
    r.label = label || text;
  }

  /**
   * A row of buttons from `x`, each `widths[i]` wide, wrapping onto a new row where the next would pass `x + w`. Each is
   * `on[i]` chosen or not, and pressing it gives `act` and its index in `args`. Returns the room the rows take.
   */
  buttons(x: number, y: number, w: number, labels: readonly string[], widths: readonly number[], on: readonly boolean[], act: number, args: readonly number[], chosen: number, plain: number): number {
    let bx = x, by = y;
    for (let i = 0; i < labels.length; i++) {
      const bw = Math.min(widths[i]!, w);
      if (bx > x && bx + bw > x + w) {
        bx = x;
        by += 22;
      }
      this.button(bx, by - 2, bw, 18, on[i] ? chosen : plain, labels[i]!, act, args[i]!);
      bx += bw + 4;
    }
    return by - y + 22;
  }

  /**
   * A picture from the interface's image table, stretched to the box. A chart the bar paints takes `chart`: a node that
   * changes between a painted chart and a picture fetched by its URL changes style too, so the interface clears it.
   */
  picture(x: number, y: number, w: number, h: number, image: number, act = 0, arg = 0, chart = false): void {
    const r = this.rec(K_IMAGE, x, y, w, h, chart ? D_WELL : 0, act, arg);
    if (r) r.image = image;
  }

  /** The drawer background extends under all rows of its native page. */
  heightOfFirst(h: number): void { if (this.n) this.recs[0]!.h = h; }

  /** Plays the record into the interface's frame. */
  play(f: UiFrame, base = KEY_DEBUG): void {
    for (let i = 0; i < this.n; i++) {
      const r = this.recs[i]!, n = f.add(base + i, r.kind, r.x, r.y, r.w, r.h, r.style);
      n.text = r.text;
      n.label = r.label;
      n.tint = r.tint;
      n.alpha = r.alpha;
      n.image = r.image;
      if (r.style === D_DRAWER && r.h > 4) n.panelClass = "instrument-glass";
      if (r.kind === K_BUTTON) n.panelClass = r.style === D_WELL ? "diagnostic-row" : r.style === D_TAB_ON ? "instrument-key instrument-chosen" : "instrument-key";
      n.interactive = r.interactive;
    }
  }

  /** The action and argument of the node `key`, or null where it is not one of the record's or does nothing. */
  hit(key: number, base = KEY_DEBUG): readonly [number, number] | null {
    const i = key - base;
    return i >= 0 && i < this.n && this.act[i] !== 0 ? [this.act[i]!, this.arg[i]!] : null;
  }

  /** The box of the node `key` as last recorded, for where a press fell inside it. */
  boxOf(key: number, base = KEY_DEBUG): Rec | null {
    const i = key - base;
    return i >= 0 && i < this.n ? this.recs[i]! : null;
  }
}
