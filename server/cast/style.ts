// How a driver drives: what it is doing (its intent) and who it is (its character, from its seed and traits). The
// driver (drive.ts) reads both through a Style: the pace it wishes, how near what the ground holds it drives, how far
// behind it follows, how readily it passes, how smooth its keys are. A calm driver in town is one Style of the same model.

import { Rng } from "../../shared/rng.ts";

/** What a driver is doing. */
export type Intent = "cruise" | "hurry" | "highway" | "chase" | "getaway" | "park" | "creep";
export const INTENTS: readonly Intent[] = ["cruise", "hurry", "highway", "chase", "getaway", "park", "creep"];

export interface Style {
  readonly intent: Intent;
  /** Metres a second it wishes on an open road: a cap, never the physics. */
  readonly wish: number;
  /** Share of what the ground holds sideways that it corners at. */
  readonly limit: number;
  /** Share of its brakes it plans its stops with. */
  readonly brake: number;
  /** Seconds it keeps behind what it follows, at least, and metres. */
  readonly follow: number;
  /** 0 to 1: how readily it passes something slower. */
  readonly pass: number;
  /** 0 to 1: how slowly its steer and throttle change. */
  readonly smooth: number;
  /** Share of a road's room it uses to straighten a corner (0 keeps the middle). */
  readonly apex: number;
  /** What a cell costs a route over its seconds on asphalt, where the physics alone would price it as asphalt: a walk
   * (paving: where people are) and plain ground (a lawn, a lot). Soft ground (gravel, sand, mud) costs `rough` times its
   * own seconds. */
  readonly walks: number;
  readonly lawns: number;
  readonly rough: number;
  /** Whether it looks along its way for what moves and follows or passes it, as the decider's steering point does. */
  readonly sees: boolean;
  /** Metres ahead it would stop within for what it cannot yet see: a street's, or a highway's. */
  readonly sight: number;
  /** Metres a second it backs at most: a creep's or a parker's slowly, a getaway's quicker. */
  readonly back: number;
  /** Metres it moves over at most to pass something (a lane is 3.5). */
  readonly over: number;
  /** 0 to 1: how far over to its lane, the right half of a road two cars wide, it keeps. */
  readonly side: number;
  /** Metres of a route's cells, and the room it keeps past half the car's width. */
  readonly cell: number;
  readonly room: number;
  /** How much its pace wanders along a road, as a share of its wish, and the seed it wanders by. */
  readonly wander: number;
  readonly seed: number;
}

/** Each intent's style for a driver of middling character. */
export const BASE: Readonly<Record<Intent, Style>> = {
  cruise: { intent: "cruise", wish: 9, limit: 0.5, brake: 0.4, follow: 1.5, pass: 0.5, smooth: 0.5, apex: 0, walks: 4, lawns: 5, rough: 1, sees: false, sight: 25, back: 2.5, over: 2.5, side: 0, cell: 4, room: 0.5, wander: 0, seed: 0 },
  hurry: { intent: "hurry", wish: 15, limit: 0.75, brake: 0.7, follow: 1, pass: 0.8, smooth: 0.4, apex: 0.6, walks: 4, lawns: 4, rough: 1, sees: true, sight: 40, back: 3, over: 3, side: 1, cell: 4, room: 0.5, wander: 0, seed: 0 },
  highway: { intent: "highway", wish: 27, limit: 0.6, brake: 0.6, follow: 1.8, pass: 0.7, smooth: 0.7, apex: 0.3, walks: 4, lawns: 5, rough: 1, sees: true, sight: 90, back: 2.5, over: 4.5, side: 1, cell: 4, room: 0.5, wander: 0, seed: 0 },
  chase: { intent: "chase", wish: 40, limit: 0.85, brake: 0.8, follow: 0.5, pass: 1, smooth: 0.3, apex: 0.8, walks: 1.5, lawns: 1.5, rough: 1, sees: true, sight: 50, back: 4, over: 3.5, side: 0, cell: 4, room: 0.5, wander: 0, seed: 0 },
  getaway: { intent: "getaway", wish: 40, limit: 0.85, brake: 0.8, follow: 0.5, pass: 1, smooth: 0.3, apex: 0.8, walks: 1.5, lawns: 1.5, rough: 1, sees: true, sight: 50, back: 4, over: 3.5, side: 0, cell: 4, room: 0.5, wander: 0, seed: 0 },
  park: { intent: "park", wish: 4, limit: 0.4, brake: 0.4, follow: 1.5, pass: 0, smooth: 0.8, apex: 0, walks: 4, lawns: 5, rough: 1, sees: false, sight: 25, back: 1.2, over: 1.5, side: 0, cell: 4, room: 0.5, wander: 0, seed: 0 },
  creep: { intent: "creep", wish: 1.5, limit: 0.3, brake: 0.3, follow: 2, pass: 0, smooth: 0.9, apex: 0, walks: 4, lawns: 5, rough: 1, sees: true, sight: 25, back: 1, over: 1.5, side: 0, cell: 1, room: 0.15, wander: 0, seed: 0 },
};

/** Cast's people's traits, 0 to 1 each (shared/cast/state.ts). */
export interface Traits {
  readonly calm: number;
  readonly social: number;
  readonly bold: number;
  readonly playful: number;
}

/**
 * A driver's style for an intent: the intent's, moved by who it is. Bold drives nearer the limit and wishes more pace,
 * calm follows further back and is smoother, playful passes more readily; its seed adds a little of its own and
 * makes its pace wander along a road.
 */
export function styleOf(intent: Intent, seed: number, traits?: Traits): Style {
  const b = BASE[intent], rng = new Rng((seed * 2246822519 + 3266489917) >>> 0);
  const own = () => rng.range(-1, 1);
  const bold = (traits?.bold ?? 0.5) - 0.5, calm = (traits?.calm ?? 0.5) - 0.5, playful = (traits?.playful ?? 0.5) - 0.5;
  const within = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return {
    ...b,
    wish: b.wish * within(1 + 0.3 * bold - 0.15 * calm + 0.05 * own(), 0.75, 1.25),
    limit: within(b.limit * (1 + 0.35 * bold - 0.15 * calm + 0.05 * own()), 0.25, 0.9),
    brake: within(b.brake * (1 + 0.3 * bold - 0.1 * calm), 0.25, 0.9),
    follow: b.follow * within(1 + 0.6 * calm - 0.5 * bold + 0.1 * own(), 0.5, 1.6),
    pass: within(b.pass + 0.5 * playful + 0.4 * bold, 0, 1),
    smooth: within(b.smooth + 0.5 * calm - 0.3 * playful, 0, 1),
    wander: within(0.06 + 0.1 * playful + 0.04 * own(), 0, 0.2),
    seed,
  };
}

/** Knots of a driver's wander, one every WANDER_M metres, made once a style. */
const KNOTS = 32, WANDER_M = 40;
const knots = new WeakMap<Style, Float32Array>();

/** Its wish at `metres` driven: its own pace wandering slowly about the wish, the same each time for the same seed. */
export function wishAt(s: Style, metres: number): number {
  if (s.wander === 0) return s.wish;
  let k = knots.get(s);
  if (!k) {
    const rng = new Rng((s.seed * 374761393 + 668265263) >>> 0);
    k = new Float32Array(KNOTS);
    for (let i = 0; i < KNOTS; i++) k[i] = rng.range(-1, 1);
    knots.set(s, k);
  }
  const at = Math.max(0, metres) / WANDER_M, i = Math.floor(at), f = at - i, a = k[i % KNOTS]!, c = k[(i + 1) % KNOTS]!;
  // Eased between knots, so it never jerks.
  const e = f * f * (3 - 2 * f);
  return s.wish * (1 + s.wander * (a + (c - a) * e));
}
