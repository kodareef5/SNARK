// His search for prey out of sight: legs from home, each farther off and on a new heading, then a rest. A round that
// finds nothing makes the next rest longer, and a place he has looked at is left alone for hours, so that a search
// that does not pay takes less and less of his day.

import type { Spot } from "./land.ts";
import type { Tune } from "./tune.ts";

export interface Search {
  /** Legs walked in this round, and legs in a row that failed. */
  leg: number;
  fails: number;
  /** The heading of the next leg, in eighths of a turn. */
  turn: number;
  /** The time in milliseconds until which other work goes first. */
  rest: number;
  /** Rounds in a row that found no prey. */
  dry: number;
  /** Places he has looked at and when, in milliseconds, oldest first. `near` is how far round one he need not look again, where that is not a leg's length. */
  shores: (Spot & { at: number; near?: number })[];
}

const HEADINGS = 8;
/** Eighths of a turn from one leg to the next: eight legs take each heading once. */
const TURN = 3;
/** Places he remembers, and the milliseconds one of them is left alone. */
const SHORES = 64, SHORE_REST = 2 * 3600 * 1000;
/** Each dry round makes the rest after it this many times longer, up to DRY_MOST rounds: 4, 16, 64 and 256 minutes at ScoutRestSeconds=240. */
const LONGER = 4, DRY_MOST = 3;

export function newSearch(): Search {
  return { leg: 0, fails: 0, turn: 0, rest: 0, dry: 0, shores: [] };
}

/** Whether a leg has failed on every heading in a row. */
export function spent(s: Search): boolean {
  return s.fails >= HEADINGS;
}

/** Whether the round has walked its legs, or is spent. */
function over(s: Search, t: Tune): boolean {
  return s.leg * t.ScoutMetres >= t.ScoutFarMetres || spent(s);
}

/** Begins a new round after one that is over. Returns whether other work goes first at `now`, in milliseconds. */
export function resting(s: Search, t: Tune, now: number): boolean {
  if (over(s, t)) {
    s.leg = s.fails = 0;
    s.rest = now + t.ScoutRestSeconds * 1000 * LONGER ** Math.min(s.dry, DRY_MOST);
    s.dry++;
  }
  return now < s.rest;
}

/** Prey came in sight: the next search starts a new round at once, and its rests are short again. */
export function found(s: Search): void {
  s.leg = s.fails = s.rest = s.dry = 0;
}

/** Where the next leg over land ends: a leg farther from `home` than the last, on the first heading from his next that `fits`. */
export function landLeg(s: Search, t: Tune, home: Spot, fits: (x: number, z: number) => boolean): Spot | undefined {
  for (; !over(s, t); s.leg++) {
    const far = Math.min(t.ScoutFarMetres, t.ScoutMetres * (s.leg + 1));
    for (let i = 0; i < HEADINGS; i++) {
      const a = (s.turn + i) * 2 * Math.PI / HEADINGS, x = home.x + far * Math.cos(a), z = home.z + far * Math.sin(a);
      if (!fits(x, z)) continue;
      s.turn = (s.turn + i) % HEADINGS;
      return { x, z };
    }
  }
}

/** Whether a place lies within a leg's length of one he has looked at of late, or within that place's own reach. */
export function looked(s: Search, t: Tune, x: number, z: number, now: number): boolean {
  return s.shores.some(p => now - p.at < SHORE_REST && Math.hypot(p.x - x, p.z - z) < (p.near ?? t.ScoutMetres));
}

/**
 * A leg ended at `now`. One that failed gives its place to the next heading. `shore` is its end, when that is a place to
 * remember: a stretch of shore, or with `near` the spot of prey he went to, which rules out that spot and not the
 * beach it stood on.
 */
export function legOver(s: Search, arrived: boolean, shore: Spot | undefined, now: number, near?: number): void {
  if (shore) {
    s.shores.push({ x: shore.x, z: shore.z, at: now, ...(near !== undefined && { near }) });
    if (s.shores.length > SHORES) s.shores.shift();
  }
  s.turn = (s.turn + (arrived ? TURN : 1)) % HEADINGS;
  if (arrived) s.leg++;
  s.fails = arrived ? 0 : s.fails + 1;
}
