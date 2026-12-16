// A led body's drawing and all that is seen of Sir. EE (led-late.ts and what it brings) come after the first frame.
// Until they have come, a body the server leads is drawn as each snapshot has it, and he is not shown. What the server
// tells of him is read here, so none of it is missed.

import { EE_DOING_BYTES, EE_WHY_BYTES, OWN_EE } from "../../shared/net/protocol.ts";
import type { AppFrame } from "./frame.ts";
import type { OverheadModel } from "./hud.ts";
import type { HudWidget } from "./hud/widget.ts";
import { ownKinds } from "./readers.ts";
import type { Camera } from "./render/camera.ts";
import type { ClientSession } from "./session.ts";
import type { UiFrame } from "./ui/nodes.ts";
import type { Director } from "./view/director.ts";

export const KEY_EE = 3660;

export interface EeModel {
  /** The chip's words, or "" while there is nothing to say of him. */
  ee: string;
}

/**
 * OWN_EE as it came: out 1, leading 2, how his last lead ended in the next two bits; his words; and the session tick it
 * came on. Then the kind of the job he has or last had, and the bytes after, which say what it did and where his home box
 * stands: the late file reads those (hud/ee-late.ts eeNews, shared/net/ee.ts).
 */
export interface EeTold { bits: number; doing: string; why: string; at: number; kind?: number; more?: Uint8Array }

ownKinds.add({
  kind: OWN_EE,
  read(s, r) {
    const bits = r.bits(4), kind = r.bits(4), doing = r.string(EE_DOING_BYTES), why = r.string(EE_WHY_BYTES);
    if (!r.overflow) s.ee = { bits, doing, why, at: s.tickClock, kind, more: r.rest() };
  },
});

/** What the late file gives: its turn in the frame, the border and chip with a thumb's press on it, and the lines over the drones. */
export const LED: {
  dots?(f: UiFrame, s: ClientSession, view: { u0: number; v0: number; du: number; dv: number }, x: number, y: number, size: number, key: number): void;
  step: ((f: AppFrame, d: Director) => void) | null;
  chip: Pick<Required<HudWidget<EeModel>>, "fill" | "build" | "press"> & { frame(f: UiFrame, m: EeModel): void } | null;
  pick?(s: ClientSession, u: number, v: number, touchHeight: number): boolean;
  speech: ((m: OverheadModel, session: ClientSession, cam: Camera) => void) | null;
} = { step: null, chip: null, speech: null };

let frames = 0;

/** The led body's turn in the frame, after the own body is posed. Its code is asked for on the second frame; a fetch that fails, a second later. */
export function ledStep(f: AppFrame, d: Director): void {
  if (LED.step) LED.step(f, d);
  else if (++frames === 2) import("./led-late.ts").catch(() => { frames = -60; });
}
