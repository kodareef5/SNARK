// A device's panel comes in a file of its own (device-panel-late.ts), fetched the first time a session is sent one. Until
// it has come, the newest panel (OWN_PANEL) each session was sent is kept here as its bytes, and SCREENS holds a stand-in
// that gives its place to the panel's screen once the code is there.

import { OWN_PANEL } from "../../shared/net/protocol.ts";
import { ownKinds } from "./readers.ts";
import type { ClientSession } from "./session.ts";
import type { Screen, ScreenCtx } from "./ui/screen.ts";

/** shared/net/panel.ts PANEL_BYTES, which is not read here to keep it out of the first frame. */
export const PANEL_MOST = 1024;
/** The panel's node keys. */
export const PANEL_BANDS = [{ from: 44000, count: 400 }] as const;

/** The newest panel each session was sent that the screen has not taken: empty for none open. */
const held = new WeakMap<ClientSession, Uint8Array>();

/** The newest panel `s` was sent since the last taken, which is then the taker's; undefined where none has come. */
export function takePanel(s: ClientSession): Uint8Array | undefined {
  const bytes = held.get(s);
  if (bytes) held.delete(s);
  return bytes;
}

/** The panel's code, once it has come. */
export const PANEL_CODE: { screen: (() => Screen) | null } = { screen: null };

let asked: Promise<unknown> | null = null;

/** The panel's code, fetched once. A fetch that fails may be asked again. */
export function askPanel(): Promise<unknown> {
  return (asked ??= import("./device-panel-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

/** The panel's place in SCREENS until its code has come, when the panel's own screen takes the place. */
export class PanelWaiting implements Screen {
  readonly name = "device";
  readonly layer = "modal";
  readonly bands = PANEL_BANDS;

  isOpen(): boolean {
    return false;
  }

  close(): void {}

  build(): void {}

  absorb(c: ScreenCtx): void {
    const make = PANEL_CODE.screen;
    // The list is the interface's own; the panel reads what is held from the next frame.
    if (make) (c.screens as Screen[])[c.screens.indexOf(this)] = make();
  }
}

ownKinds.add({
  kind: OWN_PANEL,
  read(s, r) {
    const bytes = r.blob(PANEL_MOST);
    if (r.overflow) return;
    held.set(s, bytes);
    if (bytes.length > 0) askPanel().catch(() => {});
  },
});
