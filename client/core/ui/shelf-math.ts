// Shelves and drags: how a screen declares a shelf, where a point falls on one, what a wheel does over one, when a held
// press lifts. The shell's late shelf code (client/shell/shelf.ts) and the screens that draw shelves use them; the first
// frame does not.

import type { UiFrame } from "./nodes.ts";
import { wheelNotches } from "./screen.ts";

/** The most shelves one frame holds. */
export const MAX_SHELVES = 4;

/** CSS px a mouse moves before a held press lifts, and a finger; and how long a finger held still takes to lift. */
export const LIFT_MOUSE = 4;
export const LIFT_FINGER = 8;
export const LIFT_HOLD_MS = 300;

/** What a held press on a grabbable node has become: nothing yet, a drag, or a sideways swipe its shelf scrolls by. */
export const PRESS_HELD = 0;
export const PRESS_LIFT = 1;
export const PRESS_SCROLL = 2;

/**
 * What a press has become, `dx`, `dy` CSS px and `ms` after it. A finger that moves mostly up or down lifts; one that moves
 * sideways on a shelf that `scrolls` is the shelf's; one held still lifts after LIFT_HOLD_MS.
 */
export function pressTurn(dx: number, dy: number, ms: number, finger: boolean, scrolls: boolean): number {
  const d = Math.hypot(dx, dy);
  if (!finger) return d >= LIFT_MOUSE ? PRESS_LIFT : PRESS_HELD;
  if (d < LIFT_FINGER) return ms >= LIFT_HOLD_MS ? PRESS_LIFT : PRESS_HELD;
  return scrolls && Math.abs(dx) >= Math.abs(dy) ? PRESS_SCROLL : PRESS_LIFT;
}

/** The px a wheel over a shelf adds to its scroll: a vertical wheel's, turned sideways. 0 leaves a sideways one to the browser. */
export function shelfWheel(dx: number, dy: number, mode: number): number {
  return Math.abs(dx) >= Math.abs(dy) ? 0 : wheelNotches(dy, mode) * 100;
}

/**
 * Declares a shelf of `f`, `w` by `h` at `x`, `y`, whose content is `contentW` wide. Returns the mark for its nodes
 * (UiFrame.onShelf, UiNode.shelf), or 0 where the frame has MAX_SHELVES already. A key keeps its slot, and its scroll,
 * from frame to frame.
 */
export function shelf(f: UiFrame, key: number, x: number, y: number, w: number, h: number, contentW: number): number {
  const all = f.shelves, i = f.shelfCount;
  while (all.length < MAX_SHELVES) all.push({ key: 0, x: 0, y: 0, w: 0, h: 0, contentW: 0, scrollLeft: 0, scrollTo: -1, order: 0 });
  if (i >= MAX_SHELVES) return 0;
  // Its own slot, or else the last, which a frame of fewer than four shelves leaves free.
  let j = i;
  while (j < MAX_SHELVES - 1 && all[j]!.key !== key) j++;
  const s = all[j]!;
  all[j] = all[i]!;
  all[i] = s;
  if (s.key !== key) {
    s.key = key;
    s.scrollLeft = 0;
  }
  s.x = x;
  s.y = y;
  s.w = w;
  s.h = h;
  s.contentW = contentW;
  s.scrollTo = -1;
  s.order = f.count;
  f.shelfCount = i + 1;
  return i + 1;
}

/** The index of the shelf of `f` whose box holds the canvas point, or -1. */
export function shelfAt(f: UiFrame, x: number, y: number): number {
  for (let i = f.shelfCount - 1; i >= 0; i--) {
    const s = f.shelves[i]!;
    if (x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h) return i;
  }
  return -1;
}

/** A canvas `x` over shelf `i` as a place on its content, where its nodes are laid. */
export function alongShelf(f: UiFrame, i: number, x: number): number {
  return x + f.shelves[i]!.scrollLeft;
}
