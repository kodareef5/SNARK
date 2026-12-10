// Things too heavy to carry (shared/sim/heavy.ts) come with code of their own (heavy-late.ts), fetched the first time
// one is in view. Until it comes none is drawn, and the use key's words say nothing of one: the press still goes to the
// server, which drags it or lets it go.

import type { AppFrame, FramePart } from "./frame.ts";

/** What the late file gives. */
export interface HeavyCode {
  /** The part that gives each scene the pass that draws them. */
  part(): FramePart;
  /** How far along the look from (ox, oy, oz), unit way `d`, it meets the heavy thing that is remote body `i`, or Infinity. */
  lookHit(f: AppFrame, i: number, ox: number, oy: number, oz: number, d: ArrayLike<number>): number;
  /** The use key's words for the heavy thing that is remote body `i`, looked at on foot within reach. */
  looked(f: AppFrame, i: number): string;
  /** The use key's words while the survivor or its mount drags one, or while its mount's mouth is at one: else "". Null while one is held and nothing is to be said. */
  held(f: AppFrame): string | null;
}

export const HEAVY_CODE: { code: HeavyCode | null } = { code: null };

let asked: Promise<unknown> | null = null;

/** The heavy things' code, fetched once. A fetch that fails may be asked again. */
export function askHeavy(): Promise<unknown> {
  return (asked ??= import("./heavy-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

/** The heavy things in the frame: their code asked for when one is in view, then its part's turn each frame. */
export class HeavyPart implements FramePart {
  private late: FramePart | null = null;
  private asked = false;
  private frame = 0;
  private readonly failed = (): void => {
    this.asked = false;
  };

  step(f: AppFrame): void {
    if (this.late) return this.late.step(f);
    const code = HEAVY_CODE.code;
    if (code) return (this.late = code.part()).step(f);
    if (this.asked || (this.frame++ & 7) !== 0) return;
    const r = f.remote, heavy = f.reg.heavyItem;
    for (let i = 0; i < r.count; i++) {
      if (heavy[r.kind[i]!] === 0) continue;
      this.asked = true;
      askHeavy().catch(this.failed);
      return;
    }
  }
}
