// The view from the sky's place in the first frame (planning/workstreams/uplink.md, View). Its code comes in late files
// (sky-view.ts, sky-late.ts), fetched the first time the visor's SAT row is raised or a desk opens it. Until then a
// stand-in holds its place in SCREENS and one in the frame, and the view is shut.

import type { AppFrame, FramePart } from "./frame.ts";
import type { ClientSession } from "./session.ts";
import type { Screen, ScreenCtx } from "./ui/screen.ts";
import { linkOf } from "./uplink-load.ts";
import type { Visor } from "./visor.ts";

/** The view's node keys, which its stand-in declares too. */
export const SKY_BANDS = [{ from: 52000, count: 1000 }] as const;

/** What the view's part reads of the sight: the visor, and the worn helmet's optic while it works. */
export interface SkySight {
  readonly visor: Visor;
  readonly visorOptic: unknown;
}

/** The view's code, once it has come: its screen, its part of the frame, and what the first frame asks of it. */
export const SKY_CODE: {
  screen: (() => Screen) | null;
  /** The frame's part; `asked` says the visor's SAT row was raised before the code came. */
  part: ((sight: SkySight, pause: () => void, asked: boolean) => FramePart) | null;
  /** Whether the session's view is open. */
  open(s: ClientSession): boolean;
  /** Places the frame's camera over the open view. */
  place(f: AppFrame): void;
  /** The open view's centre for the map's pages (map-want.ts), or null. */
  want(s: ClientSession, aspect: number): { x: number; z: number; half: number; statics: boolean } | null;
} = { screen: null, part: null, open: () => false, place: () => {}, want: () => null };

let asked: Promise<unknown> | null = null;

/** The view's code, fetched once. A fetch that fails may be asked again. */
export function askSky(): Promise<unknown> {
  return (asked ??= import("./sky-late.ts").catch((e: unknown) => {
    asked = null;
    throw e;
  }));
}

/**
 * The view's part of the frame, after the sight and before the camera is placed. Until its code has come it fetches it
 * when the visor's SAT row is raised, and takes the visor off SAT once that row is not offered; then the code's part runs.
 */
export class SkyPart implements FramePart {
  private late: FramePart | null = null;
  private asked = false;
  private readonly sight: SkySight;
  private readonly pause: () => void;

  constructor(sight: SkySight, pause: () => void) {
    this.sight = sight;
    this.pause = pause;
  }

  step(f: AppFrame): void {
    if (this.late) return this.late.step(f);
    const make = SKY_CODE.part;
    if (make) return (this.late = make(this.sight, this.pause, this.asked)).step(f);
    const visor = this.sight.visor, u = linkOf(f.session);
    if (visor.id !== "sat") return;
    if (!u.signal || !u.helmet) visor.row = 0;
    else if (visor.up && !this.asked) {
      this.asked = true;
      askSky().catch(() => (this.asked = false));
    }
  }
}

/** The view's place in SCREENS until its code has come, when its own screen takes the place. */
export class SkyWaiting implements Screen {
  readonly name = "sky";
  readonly layer = "modal";
  readonly bands = SKY_BANDS;

  isOpen(): boolean {
    return false;
  }

  close(): void {}

  build(): void {}

  absorb(c: ScreenCtx): void {
    const make = SKY_CODE.screen;
    if (make) (c.screens as Screen[])[c.screens.indexOf(this)] = make();
  }
}
