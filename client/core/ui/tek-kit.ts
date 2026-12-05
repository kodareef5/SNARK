// The Tek console's look, shared by the desk's terminal and the helmet's tracker (planning/workstreams/uplink.md,
// Terminal): deep teal glass with a cyan edge, keys that light when chosen, mono headings. Styles are data (style.ts), so
// the browser and the software rasterizer draw the same. Loaded late, with the screens that use it.

import { K_BUTTON, K_INPUT, K_PANEL, fitText, type UiFrame, type UiNode } from "./nodes.ts";
import { LENS_SCAN, addStyles, type Style } from "./style.ts";

const sans = (fill: number, ink: number, font: number, align = 0): Style => ({ fill, ink, font, align, shadow: false, sans: true });
const mono = (fill: number, ink: number, font: number, align = 0): Style => ({ fill, ink, font, align, shadow: false, sans: false });

/** Ink of the console: its cyan, its glow, its amber and its red. */
export const TEK_CYAN = 0x3ff0d2, TEK_GLOW = 0x7fe6d4, TEK_AMBER = 0xffb04a, TEK_RED = 0xff5a48;

const at = addStyles([
  /* glass */ sans(0x061820eb, 0xd6f5f0, 13),
  /* deep glass, a well inside a panel */ sans(0x020c10d9, 0xd6f5f0, 13),
  /* edge, a hairline in the cyan */ sans(0x3ff0d2ff, 0x3ff0d2, 13),
  /* key */ sans(0x0d3340e0, 0xc6f7ef, 13, 1),
  /* key chosen */ sans(0x1b7f76f0, 0xffffff, 13, 1),
  /* key that cannot be pressed */ sans(0x0a1c22c0, 0x56787c, 13, 1),
  /* key that does the thing */ sans(0x2fd8bff5, 0x02161a, 14, 1),
  /* key that fires */ sans(0xd2392ef5, 0xffffff, 14, 1),
  /* heading, mono in the glow */ mono(0, 0x7fe6d4, 11),
  /* words */ sans(0, 0xd6f5f0, 13),
  /* small words */ sans(0, 0x86aeb0, 11),
  /* large words */ sans(0, 0xffffff, 20),
  /* a warning, mono amber */ mono(0, 0xffb04a, 12),
  /* an alarm, mono red */ mono(0, 0xff6a5a, 13),
  /* a field to type in */ mono(0x020c10f2, 0xe9fffb, 14),
  /* a tile of the grid */ sans(0x0b2731d0, 0xd6f5f0, 11, 1),
  /* a tile chosen */ sans(0x17605ef0, 0xffffff, 11, 1),
  /* scanlines over a picture that waits for its signal */ { ...mono(0x02141aff, 0xffffff, 13), lens: LENS_SCAN },
  /* readout, mono white */ mono(0, 0xe9f8f6, 13),
  /* readout to the right */ mono(0, 0xe9f8f6, 13, 2),
  /* large readout in the middle */ mono(0, 0xe9fffb, 20, 1),
  /* a row of a list */ sans(0x0d3340d0, 0xc6f7ef, 12),
  /* a row chosen */ sans(0x1b7f76f0, 0xffffff, 12),
]);

export const TK_GLASS = at, TK_WELL = at + 1, TK_EDGE = at + 2, TK_KEY = at + 3, TK_KEY_ON = at + 4, TK_KEY_OFF = at + 5, TK_GO = at + 6,
  TK_FIRE = at + 7, TK_HEAD = at + 8, TK_TEXT = at + 9, TK_SMALL = at + 10, TK_BIG = at + 11, TK_WARN = at + 12, TK_ALARM = at + 13,
  TK_INPUT = at + 14, TK_TILE = at + 15, TK_TILE_ON = at + 16, TK_SCAN = at + 17, TK_READ = at + 18, TK_READ_RIGHT = at + 19,
  TK_READ_BIG = at + 20, TK_ROW = at + 21, TK_ROW_ON = at + 22;

/** A panel of glass with a cyan hairline along its top: two nodes from `key`. */
export function glass(f: UiFrame, key: number, x: number, y: number, w: number, h: number, style = TK_GLASS): UiNode {
  const n = f.add(key, K_PANEL, x, y, w, h, style);
  f.add(key + 1, K_PANEL, x, y, w, 1.5, TK_EDGE).alpha = 0.8;
  return n;
}

/** A key: chosen (`on`), greyed where it cannot be pressed, or one that does the screen's thing (`style` TK_GO, TK_FIRE). */
export function key(f: UiFrame, k: number, x: number, y: number, w: number, h: number, text: string, enabled = true, on = false, style = TK_KEY): UiNode {
  const n = f.add(k, K_BUTTON, x, y, w, h, !enabled ? TK_KEY_OFF : on ? (style === TK_ROW ? TK_ROW_ON : TK_KEY_ON) : style);
  n.text = fitText(text, w - 8, n.style);
  n.label = text;
  n.interactive = enabled;
  // Its own look in the browser too, not the instrument skin's (panel-layout.ts instrumentSkin).
  n.panelClass = "tek";
  return n;
}

/** Words cut to `w` with an ellipsis. */
export function words(f: UiFrame, k: number, x: number, y: number, w: number, style: number, text: string): UiNode {
  return f.text(k, x, y, w, style, fitText(text, w, style));
}

/** A field to type in, with the keyboard where `focus`. */
export function field(f: UiFrame, k: number, x: number, y: number, w: number, h: number, text: string, focus: boolean, label: string): UiNode {
  const n = f.add(k, K_INPUT, x, y, w, h, TK_INPUT);
  n.text = text;
  n.label = label;
  n.interactive = true;
  n.focus = focus;
  n.panelClass = "tek";
  return n;
}

/** A bearing in words from a point `east` and `north` metres off: N, NE, E... */
export function bearing(east: number, north: number): string {
  if (Math.hypot(east, north) < 1) return "";
  const i = Math.round(((Math.atan2(east, north) * 180) / Math.PI + 360) / 45) % 8;
  return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][i]!;
}

/** Metres as "340 M" or "2.4 KM". */
export function distanceWords(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} KM` : `${Math.round(m)} M`;
}
