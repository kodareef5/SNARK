// The figure box of a stat sheet: the survivor or the open tame as the scene draws it, read back into an image
// (figure-load.ts). A drag along it turns the figure, and so do the arrow keys while it has the focus: the interface
// hands both to the ask's turner (game-ui.ts), so no screen routes them. Until a picture has come the box shows what
// stood there before.

import { IMAGE_FIGURE } from "../figure-load.ts";
import { FIGURE_SURVIVOR, FIGURE_TAME, K_DIAL, K_IMAGE, type FigureAsk, type FigureTurner, type UiFrame } from "./nodes.ts";
import { S_HUD_HIT, S_LABEL } from "./style.ts";

/** From a sheet's base: the live figure's picture, and the dial over it that turns it. */
export const FIGURE_KEY = 21, FIGURE_DIAL = 22;
/** Units of drag along x that turn the figure once round. */
export const FIGURE_TURN_UNITS = 360;
/** The share of a turn an arrow key turns it by. */
export const FIGURE_NUDGE = 1 / 24;

/** How far a sheet's figure is turned, and the drag turning it. A new subject starts facing the viewer. */
export class FigureTurn implements FigureTurner {
  /** Whole turns from facing the viewer, from 0 up to 1. */
  turn = 0;
  private subject = "";
  /** Where the drag last was, in units; NaN while none is under way. */
  private from = NaN;

  /** `kind` 0 for a press, 1 a release, 2 a move and 3 a cancel, at `x` in units. Dragging right turns it on. */
  pointer(kind: number, x: number): void {
    if (kind === 0) this.from = x;
    else if (kind === 2 && !Number.isNaN(this.from)) {
      this.by((x - this.from) / FIGURE_TURN_UNITS);
      this.from = x;
    } else if (kind === 1 || kind === 3) this.from = NaN;
  }

  /** An arrow key's step: -1 or 1. */
  nudge(by: number): void {
    this.by(by * FIGURE_NUDGE);
  }

  /** The figure is of `subject` now: any words that tell one subject from another. */
  of(subject: string): void {
    if (subject === this.subject) return;
    this.subject = subject;
    this.turn = 0;
    this.from = NaN;
  }

  private by(turns: number): void {
    this.turn = (((this.turn + turns) % 1) + 1) % 1;
  }
}

/** Each dial's turn, kept from frame to frame. */
const turns = new Map<number, FigureTurn>();

/** The turn of the figure under dial `dial`. */
export function figureTurn(dial: number): FigureTurn {
  return turns.get(dial) ?? turns.set(dial, new FigureTurn()).get(dial)!;
}

const ASK: FigureAsk = { subject: FIGURE_SURVIVOR, key: 0, dial: 0, w: 0, h: 0, turn: 0, still: false, turner: null };

/**
 * The figure of the survivor, or of the open tame where `tame`, in the rect at x, y, `w` by `h`: its picture as node
 * `key` once one has come, else what `stand` draws there, and the dial `dial` over it. `who` tells one subject from the
 * next, which faces the viewer again. The scene is asked for it through `f.figure`; with `still`, as a phone shows it.
 */
export function figureBox(f: UiFrame, key: number, dial: number, x: number, y: number, w: number, h: number, tame: boolean, who: string, still: boolean, stand: () => void): void {
  const turn = figureTurn(dial);
  turn.of(who);
  const image = f.images[IMAGE_FIGURE];
  if (image && image.version > 0) f.add(key, K_IMAGE, x, y, w, h, S_LABEL).image = IMAGE_FIGURE;
  else stand();
  const hit = f.add(dial, K_DIAL, x, y, w, h, S_HUD_HIT);
  hit.interactive = true;
  hit.label = "Turn the figure: drag it, or use the arrow keys";
  ASK.subject = tame ? FIGURE_TAME : FIGURE_SURVIVOR;
  ASK.key = key;
  ASK.dial = dial;
  ASK.w = w;
  ASK.h = h;
  ASK.turn = turn.turn;
  ASK.still = still;
  ASK.turner = turn;
  f.figure = ASK;
}
