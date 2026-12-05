// The travel list's place in the list of screens: the use key at an obelisk's terminal opens it, and the app fills it
// with the cluster's servers and opens it when a server turned the survivor away. Its drawing and presses (travel.ts)
// are fetched the first time it opens (screens-load.ts).

import type { ClusterList, ClusterServer } from "../travel.ts";
import type { UiFrame } from "./nodes.ts";
import type { Screen, ScreenCtx } from "./screen.ts";
import { buildWaiting, playScreens, retried } from "./screens-load.ts";

export const KEY_TRAVEL_PANEL = 6000;
/** The keys of the servers past the first rows. */
export const MORE_SERVERS = 14400000;
/** Milliseconds between two asks of the server for the list while it is open. */
export const TRAVEL_REFRESH_MS = 3000;

export class TravelBase implements Screen {
  readonly name = "travel";
  readonly layer = "modal";
  readonly group = "bag";
  readonly bands = [{ from: KEY_TRAVEL_PANEL, count: 100 }, { from: MORE_SERVERS, count: 2 * 65536 }];
  open = false;
  /** Null until the server has answered. */
  list: ClusterList | null = null;
  /** A line under the title: what was asked, or what went wrong. */
  note = "";
  /** Chosen while the session was closed: the page goes to it. */
  goTo: ClusterServer | null = null;
  /** When the list was last asked for. */
  askedAt = -Infinity;
  /** The terminal it was opened at, which the server checks the survivor stands at. */
  at = -1;

  constructor() {
    playScreens.grow(this, (code) => code.TravelScreen);
  }

  /** Opens the list at terminal `ref`. */
  openAt(ref: number): void {
    this.open = true;
    this.at = ref;
    this.note = "";
    this.askedAt = -Infinity;
  }

  absorb(): void {
    playScreens.grow(this, (code) => code.TravelScreen);
    if (this.open && !playScreens.failed) playScreens.ask();
  }

  isOpen(): boolean {
    return this.open;
  }

  close(): void {
    this.open = false;
  }

  build(f: UiFrame, c: ScreenCtx): void {
    buildWaiting(f, c, KEY_TRAVEL_PANEL, "travel", "the server list", playScreens.failed);
  }

  pointer(kind: number, key: number, _x: number, _y: number, button: number, _c: ScreenCtx): boolean {
    if (!playScreens.failed || !retried(kind, key, button, KEY_TRAVEL_PANEL)) return false;
    playScreens.ask();
    return true;
  }
}
