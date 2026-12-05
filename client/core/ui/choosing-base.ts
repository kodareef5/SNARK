// The list of places to rise at, in the list of screens: up while the survivor is dead, with what was chosen and typed.
// Its drawing and presses (choosing.ts) are fetched as soon as the session is dead (screens-load.ts).

import { SESSION_DEAD } from "../../../shared/net/protocol.ts";
import type { ClientSession } from "../session.ts";
import type { UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { buildWaiting, retried, riseScreens } from "./screens-load.ts";

export const KEY_CHOOSE_PANEL = 900;
export const KEY_CHOOSE_ROW = 910;
export const KEY_CHOOSE_PIN = 47000;
/** The first rows have keys from KEY_CHOOSE_ROW, the rest from EXTRA_ROWS. */
export const FIRST_ROWS = 8;
export const EXTRA_ROWS = 47256;

export class ChoosingBase implements Screen {
  readonly name = "choosing";
  readonly layer = "modal";
  readonly focusNav = true;
  readonly bands = [{ from: KEY_CHOOSE_PANEL, count: KEY_CHOOSE_ROW + FIRST_ROWS - KEY_CHOOSE_PANEL }, { from: KEY_CHOOSE_PIN, count: 256 }, { from: EXTRA_ROWS, count: 256 }];
  session: ClientSession | null = null;
  filter = "";
  filtering = false;
  list = -1;
  shown: number[] = [];
  pin = -1;
  requested = -1;
  sequence = 0;
  failure = "";
  readonly map = { x: 0, y: 0, size: 0, u0: 0, v0: 0, du: 1, dv: 1 };

  constructor() {
    riseScreens.grow(this, (code) => code.ChoosingScreen);
  }

  isOpen(): boolean {
    return this.session?.sessionState === SESSION_DEAD;
  }

  absorb(c: ScreenCtx): void {
    riseScreens.grow(this, (code) => code.ChoosingScreen);
    if (this.session !== c.session || c.session?.sessionState !== SESSION_DEAD || c.session.state !== "active") {
      this.list = -1;
      this.sequence = 0;
      this.filtering = false;
      this.filter = "";
    }
    this.session = c.session;
    if (this.isOpen() && !riseScreens.failed) riseScreens.ask();
  }

  /** The server returns a body after accepting a destination. */
  close(): void {}

  keyboard(): boolean { return this.filtering; }
  typing(): boolean { return this.filtering; }

  build(f: UiFrame, c: ScreenCtx): void {
    buildWaiting(f, c, KEY_CHOOSE_PANEL, "choosing", "the places to rise", riseScreens.failed);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, _c: ScreenCtx): boolean {
    if (!riseScreens.failed || !retried(kind, key, button, KEY_CHOOSE_PANEL)) return false;
    riseScreens.ask();
    return true;
  }
}
