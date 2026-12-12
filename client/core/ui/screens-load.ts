// Screens whose drawing and presses come in a file of their own, fetched the first time one is wanted. Until then each
// screen of the list is a stand-in with the screen's state and keys, which shows that it is opening, and it becomes the
// screen once the file has come: the file's class extends the stand-in's and adds methods only, so no state is lost.

import { finishPanel, panelField } from "./panel-layout.ts";
import { K_BUTTON, fitText, type UiFrame } from "./nodes.ts";
import type { ScreenCtx } from "./screen.ts";
import { S_BUTTON, S_TITLE } from "./style.ts";

/** A late file of screens. Its module also sets `code` as it is read, so a test that has read it has the screens at once. */
export class LateScreens<T> {
  code: T | null = null;
  /** The last fetch failed, and nothing has asked again since. */
  failed = false;
  private asking = false;
  private readonly load: () => Promise<T>;

  constructor(load: () => Promise<T>) {
    this.load = load;
  }

  /** Fetches the file, unless it has come or is coming. */
  ask(): void {
    if (this.code || this.asking) return;
    this.asking = true;
    this.failed = false;
    this.load().then(
      (code) => {
        this.code = code;
        this.asking = false;
      },
      () => {
        this.failed = true;
        this.asking = false;
      },
    );
  }

  /** Makes the stand-in `s` the screen `view` picks from the code, once it has come. True if it did now. */
  grow(s: object, view: (code: T) => { prototype: object }): boolean {
    return this.code !== null && grow(s, view(this.code));
  }
}

/** Makes the stand-in `s` a screen of class `view`, which extends the stand-in's class with methods alone. True if it did now. */
export function grow(s: object, view: { prototype: object }): boolean {
  if (Object.getPrototypeOf(s) === view.prototype) return false;
  Object.setPrototypeOf(s, view.prototype);
  return true;
}

/** The menu's settings, controls guide and Creative page (menu-pages.ts), asked for as the menu opens. */
export const menuPages = new LateScreens(() => import("./menu-pages.ts").then((m) => m.MENU_PAGES));

/** The creator and the places to rise at (rise-screens.ts), asked for as the session goes to the creator or dies. */
export const riseScreens = new LateScreens(() => import("./rise-screens.ts").then((m) => m.RISE_SCREENS));

/** The play screens share one file, fetched when the player first opens one. */
export const playScreens = new LateScreens(() => import("./play-screens.ts").then((m) => m.PLAY_SCREENS));

/** The tab rail over the bag's screens (screen-rail.ts), asked for as one of them opens. */
export const screenRail = new LateScreens(() => import("./screen-rail.ts").then((m) => m.RAIL));

/**
 * A card in the middle of the screen, from `key` for three keys, that says `label` is opening, or that it could not open
 * with a Retry button (`key` + 2).
 */
export function buildWaiting(f: UiFrame, c: ScreenCtx, key: number, id: string, label: string, failed: boolean): void {
  const start = f.count;
  const width = Math.min(280, f.width - 24), x = (f.width - width) / 2, y = (f.height - 84) / 2;
  panelField(f, key, x, y, width, 84, true);
  const title = failed ? `Could not open ${label}` : `Opening ${label}…`;
  f.text(key + 1, x + 12, y + 10, width - 24, S_TITLE, fitText(title, width - 24, S_TITLE));
  if (failed) {
    const retry = f.add(key + 2, K_BUTTON, x + 12, y + 43, 80, 28, S_BUTTON);
    retry.text = "Retry";
    retry.interactive = true;
  }
  finishPanel(f, id + "-loading", title, start, y + 84, c.inputDevice === 2);
}

/** Whether a press is on the Retry of a card from `key`. */
export function retried(kind: number, key: number, button: number, from: number): boolean {
  return kind === 0 && button === 0 && key === from + 2;
}
