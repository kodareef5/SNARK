// Drives the item menu (client/core/ui/inventory.ts) without the whole client: a frame at a window's size, a context, and
// presses by node key as the shell sends them.
import type { Registry } from "../../shared/content/registry.ts";
import { HudModel } from "../../client/core/hud.ts";
import type { ClientSession } from "../../client/core/session.ts";
import { InventoryScreen } from "../../client/core/ui/inventory.ts";
import { UiFrame, canvasHeight, type UiNode } from "../../client/core/ui/nodes.ts";
import type { ScreenCtx } from "../../client/core/ui/screen.ts";

export interface MenuWindow {
  /** CSS pixels: 1440 by 900 unless said. */
  width?: number;
  height?: number;
  /** Laid out and pressed as by a finger. */
  touch?: boolean;
}

export class MenuDriver {
  readonly f = new UiFrame();
  readonly c: ScreenCtx;
  readonly built: number[] = [];
  /** The items started building from the menu (ScreenCtx.startBuilding). */
  readonly building: number[] = [];
  /** The frame's clock in ms; each build reads it. */
  now = 10_000;
  private readonly hud = new HudModel();
  private readonly aspect: number;
  private readonly units: number;

  readonly session: ClientSession;
  readonly reg: Registry;
  readonly screen: InventoryScreen;

  constructor(session: ClientSession, reg: Registry, screen = new InventoryScreen(), w: MenuWindow = {}) {
    [this.session, this.reg, this.screen] = [session, reg, screen];
    const width = w.width ?? 1440, height = w.height ?? 900;
    this.units = canvasHeight(width, height);
    this.aspect = width / height;
    this.f.unit = height / this.units;
    const touch = !!w.touch;
    this.c = {
      session, registry: reg, palette: null, hud: this.hud, settings: {} as ScreenCtx["settings"], focus: 0,
      inputDevice: touch ? 2 : 0, finger: 0, mods: 0, hear: () => {}, frame: this.f, covered: false, focusPending: false,
      focusTo: (key) => void (this.c.focus = key), moveFocus: () => {}, hover: () => {}, press: () => {}, adjust: () => false,
      pressKey: () => {}, holdKey: () => {}, startBuilding: (item) => void this.building.push(item), screens: [this.screen], aimed: false, shift: false,
    };
  }

  private builtAt = NaN;

  /** One frame: the screen reads the session and draws. */
  build(): this {
    this.builtAt = this.now;
    this.f.begin(this.aspect, this.units);
    this.f.owner = 0;
    this.hud.hotbarNow = this.now;
    this.screen.absorb(this.c);
    this.screen.build(this.f, this.c);
    return this;
  }

  node(key: number): UiNode | null {
    return this.f.find(key);
  }

  /** Where node `key` is on the screen: its centre, its shelf's scroll taken off. */
  at(key: number): [number, number] {
    const n = this.f.find(key);
    if (!n) throw new Error(`node ${key} is not drawn`);
    const scroll = n.shelf > 0 ? this.f.shelves[n.shelf - 1]!.scrollLeft : 0;
    return [n.x + n.w / 2 - scroll, n.y + n.h / 2];
  }

  private send(kind: number, key: number, x: number, y: number, button = 0, mods = 0): void {
    // Frames run while time passes, so a press reads the clock moved on.
    if (this.now !== this.builtAt) this.build();
    this.c.finger = this.c.inputDevice === 2 ? 1 : 0;
    this.c.mods = mods;
    this.screen.pointer?.(kind, key, x, y, button, this.c);
    this.c.finger = this.c.mods = 0;
  }

  /** A button's press, as the shell sends it. */
  press(key: number, button = 0, mods = 0): this {
    const [x, y] = this.at(key);
    this.send(0, key, x, y, button, mods);
    return this;
  }

  /** A click or a tap on node `key`: down and up where it is drawn. */
  click(key: number, mods = 0, button = 0): this {
    const [x, y] = this.at(key);
    this.send(0, key, x, y, button, mods);
    this.send(1, key, x, y, button, mods);
    return this;
  }

  /** The pointer over node `key`. */
  hover(key: number): this {
    const [x, y] = this.at(key);
    this.send(2, key, x, y);
    return this;
  }

  /** A drag from node `from` that lifts, moves and lets go over `to`: a node's key, or a point on the screen. */
  drag(from: number, to: number | [number, number], mods = 0, release = true): this {
    const [x, y] = this.at(from);
    this.send(0, from, x, y, 0, mods);
    this.send(4, from, x, y, 0, mods);
    this.build();
    const [tx, ty] = typeof to === "number" ? this.at(to) : to;
    this.send(2, from, tx, ty, 0, mods);
    this.build();
    if (release) this.send(1, from, tx, ty, 0, mods);
    return this;
  }

  /** A key pressed and let go; `shift` holds Shift through it. */
  key(code: string, shift = false): boolean {
    this.c.shift = shift;
    const used = this.screen.key?.(code, true, false, this.c) ?? false;
    this.screen.key?.(code, false, false, this.c);
    this.c.shift = false;
    return used;
  }
}
