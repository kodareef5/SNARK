// A led body's drawing and Sir. EE's chip (led-late.ts, hud/ee-late.ts) come after the first frame. Until they have
// come, a body the server leads is drawn as each snapshot has it, and no chip is shown.

import type { AppFrame } from "./frame.ts";
import type { HudWidget } from "./hud/widget.ts";
import type { Director } from "./view/director.ts";

export const KEY_EE = 3660;

export interface EeModel {
  /** The chip's words, or "" while the body is the player's own. */
  ee: string;
}

/** What the late file gives: its turn in the frame, and the chip. */
export const LED: { step: ((f: AppFrame, d: Director) => void) | null; chip: Pick<Required<HudWidget<EeModel>>, "fill" | "build"> | null } = { step: null, chip: null };

let frames = 0;

/** The led body's turn in the frame, after the own body is posed. Its code is asked for on the second frame; a fetch that fails, a second later. */
export function ledStep(f: AppFrame, d: Director): void {
  if (LED.step) LED.step(f, d);
  else if (++frames === 2) import("./led-late.ts").catch(() => { frames = -60; });
}
