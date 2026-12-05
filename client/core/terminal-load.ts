// The desk's terminal's place in the first frame (planning/workstreams/uplink.md, Terminal). Its code comes in late files
// (terminal-late.ts, ui/terminal.ts), fetched the first time the survivor sits at a desk. Until then a stand-in holds its
// place in SCREENS, and the desk's box shows as any station's.

import type { Registry } from "../../shared/content/registry.ts";
import { emoteOf } from "../../shared/anim/emotes.ts";
import { EMOTE_ID_BITS } from "../../shared/anim/pose.ts";
import type { ClientSession } from "./session.ts";
import type { Screen, ScreenCtx } from "./ui/screen.ts";

/** The terminal's node keys, which its stand-in declares too. */
export const TERMINAL_BANDS = [{ from: 53000, count: 1000 }] as const;

/** The terminal's code, once it has come: its screen. */
export const TERMINAL_CODE: { screen: (() => Screen) | null } = { screen: null };

let asked: Promise<unknown> | null = null;

/** The terminal's code, fetched once. A fetch that fails may be asked again. */
export function askTerminal(): Promise<unknown> {
  return (asked ??= import("./terminal-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

/** Whether the survivor sits at a desk whose box is open: its chair's chain sat down or sitting, not getting up. */
export function atDesk(s: ClientSession, reg: Registry): boolean {
  const kind = s.open?.kind;
  if (kind === undefined || reg.seat[kind] == null) return false;
  const chain = emoteOf(s.ownEmote & ((1 << EMOTE_ID_BITS) - 1))?.chain;
  return chain?.family === "desk" && chain.phase !== "exit";
}

/** The terminal's place in SCREENS until its code has come, when its own screen takes the place. */
export class TerminalWaiting implements Screen {
  readonly name = "terminal";
  readonly layer = "modal";
  readonly bands = TERMINAL_BANDS;

  isOpen(): boolean {
    return false;
  }

  close(): void {}

  build(): void {}

  absorb(c: ScreenCtx): void {
    const make = TERMINAL_CODE.screen;
    if (make) (c.screens as Screen[])[c.screens.indexOf(this)] = make();
    else if (c.session && c.registry && atDesk(c.session, c.registry)) askTerminal().catch(() => {});
  }
}
