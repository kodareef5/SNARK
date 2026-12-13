// His search for prey out of sight: legs from home, each farther off and on a new heading, then a rest.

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
  /** Shores he has looked along, oldest first. */
  shores: Spot[];
}

const HEADINGS = 8;
/** Eighths of a turn from one leg to the next: eight legs take each heading once. */
const TURN = 3;
/** Shores he remembers. */
const SHORES = 8;

export function newSearch(): Search {
  return { leg: 0, fails: 0, turn: 0, rest: 0, shores: [] };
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
    s.rest = now + t.ScoutRestSeconds * 1000;
  }
  return now < s.rest;
}

/** Prey came in sight: the next search starts a new round at once. */
export function found(s: Search): void {
  s.leg = s.fails = s.rest = 0;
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

/** Whether a shore lies within a leg's length of one he has looked along. */
export function looked(s: Search, t: Tune, x: number, z: number): boolean {
  return s.shores.some(p => Math.hypot(p.x - x, p.z - z) < t.ScoutMetres);
}

/** No shore is left to look along: the oldest is forgotten, to be looked along again. */
export function forget(s: Search): void {
  s.shores.shift();
}

/** A leg ended. One that failed gives its place to the next heading. `shore` is its end, when that is a shore. */
export function legOver(s: Search, arrived: boolean, shore?: Spot): void {
  if (shore) {
    s.shores.push({ x: shore.x, z: shore.z });
    if (s.shores.length > SHORES) s.shores.shift();
  }
  s.turn = (s.turn + (arrived ? TURN : 1)) % HEADINGS;
  if (arrived) s.leg++;
  s.fails = arrived ? 0 : s.fails + 1;
}
