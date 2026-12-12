// His screen loads with the other play screens on first use.

import type { UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { buildWaiting, playScreens, retried } from "./screens-load.ts";

export const KEY_EE_SCREEN = 10000, EE_ROW_STOP = 3;

export class EeBase implements Screen {
  readonly name = "ee";
  readonly layer = "modal";
  readonly keepsField = true;
  readonly bands = [{ from: KEY_EE_SCREEN, count: 1000 }];
  // Build comes first on every server, even when the shop is closed.
  readonly dock = [{ id: "ee", label: "Sir. EE", art: "ee", rank: 7, open: (c: ScreenCtx) => this.show(c) }];
  open = false;
  /** The row that has the focus, and the page of the list of places: -1 while his own rows show. */
  row = 0;
  list = -1;

  constructor() {
    playScreens.grow(this, (code) => code.EeScreen);
  }

  absorb(): void {
    playScreens.grow(this, (code) => code.EeScreen);
  }

  isOpen(): boolean {
    return this.open;
  }

  show(c?: ScreenCtx): void {
    playScreens.ask();
    this.open = true;
    this.row = ((c?.session?.ee?.bits ?? 0) & 2) !== 0 ? EE_ROW_STOP : 0;
    this.list = -1;
  }

  close(): void {
    this.open = false;
  }

  pressWorld(): boolean {
    this.close();
    return true;
  }

  key(code: string, down: boolean, _repeat: boolean, _c: ScreenCtx): boolean {
    if (code !== "Escape") return false;
    if (down) this.close();
    return true;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    buildWaiting(f, c, KEY_EE_SCREEN, "ee", "Sir. EE", playScreens.failed);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, _c: ScreenCtx): boolean {
    if (!playScreens.failed || !retried(kind, key, button, KEY_EE_SCREEN)) return false;
    playScreens.ask();
    return true;
  }
}
