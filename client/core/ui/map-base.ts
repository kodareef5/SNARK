// The map's place in the list of screens: M, the dock's entry and a press on the corner chart open it, and it keeps its
// mode, the place chosen for a pin and the next pin's kind. Its drawing and presses (screens.ts, pins-panel.ts) are
// fetched the first time it opens (screens-load.ts).

import { fitBytes } from "../../../shared/net/codec.ts";
import { PIN_LABEL_BYTES, RESULT_FAR, RESULT_NOT_YOURS, RESULT_OK, RESULT_RATE } from "../../../shared/net/protocol.ts";
import { MAX_MARKERS } from "../hud.ts";
import { KEY_MINIMAP, KEY_MINIMAP_TOGGLE } from "./hud.ts";
import { K_BUTTON, type UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { buildWaiting, playScreens, retried } from "./screens-load.ts";
import { S_HUD_HIT } from "./style.ts";

export const KEY_MAP_PANEL = 950;
export const KEY_MAP_TOOLS = 955;
/** A line for each death, then one that says the zoom and the place pointed at. */
export const KEY_MAP_LINE = 980;
/** One mark for each marker but deaths and the reader, which have pins. */
export const KEY_MAP_MARK = 4300;
/** The pins panel's keys (pins-panel.ts), and its list's past the first rows. */
export const KEY_PIN_PANEL = 4600;
export const PIN_BAND = { from: KEY_PIN_PANEL, count: 60 };
export const PIN_LIST_BAND = { from: 14800000, count: 4 * 256 };

/** The fingers on the map: the one that drags it, where it was last and whether it has moved, and a second that pinches with it. */
export const mapGrip = () => ({ first: 0, x: 0, y: 0, moved: false, second: 0, x2: 0, y2: 0, apart: 0 });

/** What the next pin will be, and the panel's own state. */
export class PinChoice {
  kind = 0;
  shared = true;
  label = "";
  /** The label field has the keyboard. */
  typing = false;
  /** Why the last pin asked for was refused, or "". */
  note = "";
  /** The sequence number of the last pin command sent, whose answer is awaited. */
  asked = 0;
  /** The pin each row of the list shows, -1 for none. */
  readonly rows: number[] = [];
  /** The Go pins a patrol would walk, as the panel was last built. */
  readonly go: number[] = [];

  /** The label as typed, cut to what the server keeps. */
  edit(value: string): void {
    this.label = fitBytes(value, PIN_LABEL_BYTES);
  }

  /** A pin was asked for or removed by command `seq`; its answer is told in `note`. */
  sent(seq: number): void {
    if (seq !== 0) this.asked = seq;
    this.note = seq === 0 ? "not sent" : "";
  }

  /** The server's answer to a command. */
  result(seq: number, code: number): void {
    if (seq !== this.asked || this.asked === 0) return;
    this.asked = 0;
    this.note = code === RESULT_OK ? "" : code === RESULT_RATE ? "too many pins at once: wait a moment" : code === RESULT_FAR ? "nothing there to pin" : code === RESULT_NOT_YOURS ? "not yours to remove" : "refused";
  }

  reset(): void {
    this.typing = false;
    this.note = "";
  }
}

export class MapBase implements Screen {
  readonly name = "map";
  readonly layer = "modal";
  readonly group = "bag";
  readonly hotkey = "KeyM";
  readonly dock = [{ id: "map", label: "Map", art: "map", rank: 40, tab: 1, open: (c: ScreenCtx) => c.pressKey("KeyM") }];
  readonly quiet = true;
  mode: "peek" | "tools" | "mark" | "atlas" = "peek";
  /** Tab 1 is the whole map, which the tab rail shows; 0 the corner chart. */
  get tab(): number { return this.mode === "atlas" ? 1 : 0; }
  selectTab(tab: number): void { if (tab) this.mode = "atlas"; }
  get cornerOpen(): boolean { return this.open && this.mode !== "atlas"; }
  /** The corner chart leaves the body to be played around it. */
  get keepsField(): boolean { return this.cornerOpen; }
  dismiss(): void { this.close(); }
  pressWorld(): boolean { this.dismiss(); return true; }
  letGo(): void { this.cancelContact(); }
  get bareHud(): boolean { return this.open && this.mode === "atlas"; }
  readonly grip = mapGrip();
  /** Where the pointer last was over the picture, as shares of its sides, or -1 when it was not. */
  overX = -1;
  overY = -1;
  /** The wheel's part of a notch not yet stepped. */
  turned = 0;
  pendingU = -1;
  pendingV = -1;
  /** The next pin's kind, sharing and label, plus the commands on the register. */
  readonly pins = new PinChoice();
  readonly bands = [{ from: KEY_MAP_PANEL, count: KEY_MAP_LINE + 19 - KEY_MAP_PANEL }, { from: KEY_MAP_MARK, count: MAX_MARKERS }, PIN_BAND, PIN_LIST_BAND];
  open = false;

  constructor() {
    playScreens.grow(this, (code) => code.MapScreen);
  }

  absorb(): void {
    playScreens.grow(this, (code) => code.MapScreen);
  }

  /** The pin's label field has the keyboard while a pin is placed. */
  keyboard(): boolean {
    return this.open && this.mode === "mark" && this.pins.typing;
  }

  typing(): boolean {
    return this.keyboard();
  }

  result(seq: number, code: number): void {
    this.pins.result(seq, code);
  }

  isOpen(): boolean {
    return this.open;
  }

  show(): void {
    playScreens.ask();
    this.mode = "peek";
    this.open = true;
  }

  /** Shift and the map's key open the whole map at once, past the corner chart. */
  playKey(code: string, down: boolean, repeat: boolean, c: ScreenCtx): boolean {
    if (code !== this.hotkey || !c.shift) return false;
    if (down && !repeat) { this.show(); this.mode = "atlas"; }
    return true;
  }

  close(): void {
    this.open = false;
    this.cancel();
    this.pins.reset();
  }

  cancelContact(): void {
    this.grip.first = this.grip.second = 0;
  }

  cancel(): void {
    this.cancelContact();
    this.pendingU = this.pendingV = -1;
    this.pins.typing = false;
  }

  reset(): void { this.close(); }

  play(f: UiFrame): void {
    const picture = f.find(KEY_MINIMAP);
    if (!picture || this.open) return;
    const hit = f.add(KEY_MAP_TOOLS, K_BUTTON, picture.x, picture.y, picture.w, picture.h - (f.find(KEY_MINIMAP_TOGGLE) ? 34 : 0), S_HUD_HIT);
    hit.label = "Expand corner map";
    hit.interactive = true;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    buildWaiting(f, c, KEY_MAP_PANEL, "map", "the map", playScreens.failed);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, _c: ScreenCtx): boolean {
    if (kind === 0 && button === 0 && !this.open && key === KEY_MAP_TOOLS) { this.show(); return true; }
    if (!playScreens.failed || !retried(kind, key, button, KEY_MAP_PANEL)) return false;
    playScreens.ask();
    return true;
  }
}
