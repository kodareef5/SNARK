// A flyer with moves (shared/sim/soar.ts) comes with code of its own (soar-late.ts), fetched the first time one is in
// view. Until it comes such a flyer is stepped and posed as any flyer, and the server corrects its rider.

import type { CreatureGroundActions } from "../../shared/content/defs.ts";
import type { AppFrame, FramePart } from "./frame.ts";
import type { ActionModel } from "./hud/action.ts";
import type { ClientSession } from "./session.ts";

/** What the late file gives the HUD: the action line's words, and the prompt's for a device. */
export const SOAR_CODE: {
  code: {
    fill(m: ActionModel & { ammo: string }, session: ClientSession, c: CreatureGroundActions): void;
    words(c: CreatureGroundActions, flying: boolean, inv: string, device: number, act: number): string;
  } | null;
} = { code: null };

let asked: Promise<unknown> | null = null;

/** Asks for the code once such a flyer is among the bodies in view. A fetch that fails is asked again. */
export class SoarPart implements FramePart {
  private frame = 0;

  step(f: AppFrame): void {
    if (asked || (this.frame++ & 7) !== 0) return;
    const r = f.remote, moves = f.reg.groundActions;
    for (let i = 0; i < r.count; i++) {
      if (!moves[r.kind[i]!]?.soar) continue;
      asked = import("./soar-late.ts").catch(() => void (asked = null));
      return;
    }
  }
}
