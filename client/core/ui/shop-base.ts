// The shop's place in the list of screens, where the server has one (RULE_SHOP): a tab on the rail, Shift+O and /shop
// open it. Its drawing, presses and reader (shop.ts) are fetched the first time it opens (screens-load.ts).

import type { UiFrame } from "./nodes.ts";
import type { DockEntry, Screen, ScreenCtx } from "./screen.ts";
import { buildWaiting, playScreens, retried } from "./screens-load.ts";

export const KEY_SHOP_PANEL = 18200000;
/** The shop's tabs: what it sells, the kits, what it buys, and the bank. */
export const SHOP_SELLS = 0, SHOP_KITS = 1, SHOP_BUYS = 2, SHOP_BANK_TAB = 3;
const NO_KEYS: Readonly<Record<string, number>> = {};
const SHIFT_KEYS: Readonly<Record<string, number>> = { KeyO: SHOP_SELLS };

export class ShopBase implements Screen {
  readonly name = "shop";
  readonly layer = "modal";
  readonly group = "bag";
  readonly sound = "inventory";
  readonly word = "shop";
  readonly bands = [{ from: KEY_SHOP_PANEL, count: 65536 }];
  open = false;
  /** The server has a shop, as its rules last said. */
  offered = false;
  tab = SHOP_SELLS;
  /** The session the server sends the screen to, which asked it to; null for none. */
  watchedBy: object | null = null;
  /** What the search holds, and whether it has the keyboard; the chosen row's id; the chosen category, "" for all. */
  filter = "";
  searching = false;
  chosen = "";
  category = "";
  /** How many to buy or sell at once. */
  amount = 1;
  /** The bank's amount field, and whether it has the keyboard. */
  bankAmount = "";
  typingBank = false;
  /** The cards of the last build, in order, where they stood, and the last press of one. */
  shown: { id: string; key: number; x: number; y: number }[] = [];
  lastPress = { id: "", t: 0 };
  clock: () => number = Date.now;
  private readonly entry: DockEntry = { id: "shop", label: "Shop", art: "shop", rank: 39, open: (c) => this.openFromDock(c) };

  constructor() {
    playScreens.grow(this, (code) => code.ShopScreen);
  }

  get dock(): readonly DockEntry[] {
    return this.offered ? [this.entry] : [];
  }

  get shiftKeys(): Readonly<Record<string, number>> {
    return this.offered ? SHIFT_KEYS : NO_KEYS;
  }

  isOpen(): boolean {
    return this.open;
  }

  absorb(c: ScreenCtx): void {
    this.offered = c.session?.shop === true;
    if (this.open && !this.offered) this.close(c);
    playScreens.grow(this, (code) => code.ShopScreen);
  }

  show(_c: ScreenCtx): void {
    if (!this.offered) return;
    this.open = true;
    playScreens.ask();
  }

  selectTab(tab: number): void {
    this.tab = tab;
  }

  close(_c: ScreenCtx): void {
    this.open = false;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    buildWaiting(f, c, KEY_SHOP_PANEL, "shop", "the shop", playScreens.failed);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, _c: ScreenCtx): boolean {
    if (!playScreens.failed || !retried(kind, key, button, KEY_SHOP_PANEL)) return false;
    playScreens.ask();
    return true;
  }

  /** From the field menu: the bag's other screens shut, as a key would shut them. */
  private openFromDock(c: ScreenCtx): void {
    for (const s of c.screens) if (s !== this && s.group === "bag" && s.isOpen()) s.close(c);
    this.show(c);
  }
}
