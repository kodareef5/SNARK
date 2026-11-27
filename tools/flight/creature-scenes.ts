// The creature lab's scenes: a tame pteranodon, a place to fly to and a time limit, every measure drawn from its seed. A
// family has one thing that makes the flying hard. A scene is plain data (the ground's shape, pieces, where the flyer
// starts, its course), so it prints, saves and replays alike; tools/flight/creature-lab.ts builds and plays it.

import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { GATE_CATCH, GATE_LAND } from "../../shared/flight/course.ts";
import { Rng } from "../../shared/rng.ts";
import type { GateSpec, Piece } from "./scenes.ts";

/** Raised ground in a scene's frame: a block from `f0` to `f1` along the way and `l0` to `l1` across, its top `top` up. */
export interface Rise {
  f0: number;
  f1: number;
  l0: number;
  l1: number;
  top: number;
}

export interface CreatureScene {
  family: string;
  seed: number;
  /** Flat ground of `chunks` with raised ground (`rises`, in the frame), or a wood on it. */
  map: { kind: "flat" | "wood"; chunks: number; trees?: number };
  /** The frame the rises are laid in: its origin and its quarter turn. */
  frame: { x0: number; z0: number; quarter: number };
  rises: Rise[];
  pieces: Piece[];
  start: { x: number; y: number; z: number; yaw: number; aloft: boolean };
  /** Its course. A point to come down at with no height (`y` NaN) is found as the game finds one (server/courses.ts landing). */
  gates: GateSpec[];
  /** A flyer to catch, flown along `path` in a loop. */
  other?: { x: number; y: number; z: number; path: { x: number; y: number; z: number }[] };
  /** Flown by the numbers of one ridden, whose flight spends stamina, starting with `stamina` points. */
  ridden?: boolean;
  stamina?: number;
  /** Ticks the scene is played for at most, and seconds of its way at the flyer's sprint (the bound). */
  limit: number;
  bound: number;
  way: number;
}

export const CREATURE_FAMILIES = ["open", "wood", "cliff", "ledge", "chase", "tired"] as const;
export type CreatureFamily = (typeof CREATURE_FAMILIES)[number];

/** The pace the bounds are drawn at; the lab rescales a bound to the flyer's own sprint as measured. */
export const CREATURE_PACE = 19;
const FAMILY_SEED = 3_000_000;

/** A local frame: metres along the way (`f`) and to its left (`l`), from an origin at a quarter turn. */
export class Frame {
  readonly x0: number;
  readonly z0: number;
  readonly quarter: number;
  constructor(x0: number, z0: number, quarter: number) {
    this.x0 = x0;
    this.z0 = z0;
    this.quarter = quarter;
  }
  get fx(): number { return [0, 1, 0, -1][this.quarter]!; }
  get fz(): number { return [1, 0, -1, 0][this.quarter]!; }
  x(f: number, l: number): number { return this.x0 + this.fx * f - this.fz * l; }
  z(f: number, l: number): number { return this.z0 + this.fz * f + this.fx * l; }
  /** Along and across of a point of the world. */
  f(x: number, z: number): number { return (x - this.x0) * this.fx + (z - this.z0) * this.fz; }
  l(x: number, z: number): number { return -(x - this.x0) * this.fz + (z - this.z0) * this.fx; }
  get yaw(): number { return Math.atan2(this.fx, this.fz); }
}

const round = (v: number): number => Math.round(v * 100) / 100;

function wayOf(x: number, y: number, z: number, gates: readonly GateSpec[]): number {
  let way = 0, px = x, py = y, pz = z;
  for (const g of gates) {
    const gy = g.y === g.y ? g.y : py;
    way += Math.hypot(g.x - px, gy - py, g.z - pz);
    px = g.x;
    py = gy;
    pz = g.z;
  }
  return way;
}

type Draft = Omit<CreatureScene, "limit" | "bound" | "way">;

/** Seconds the scene allows: three times its way at the pace, and a few more to take off and come down. */
function finish(s: Draft, more = 8): CreatureScene {
  const way = wayOf(s.start.x, s.start.y, s.start.z, s.gates), bound = way / CREATURE_PACE;
  return { ...s, way: round(way), bound: round(bound), limit: Math.round((3 * bound + more) * TICK_RATE) };
}

/** The scene of `family` drawn from `seed`. */
export function creatureScene(family: CreatureFamily, seed: number): CreatureScene {
  const rng = new Rng(FAMILY_SEED * (CREATURE_FAMILIES.indexOf(family) + 1) + seed);
  return MAKERS[family](rng, seed);
}

/** A frame whose way starts `margin` m in from the edge it leaves, on a map of `chunks`. */
function base(family: string, seed: number, rng: Rng, map: CreatureScene["map"], margin = 40): { fr: Frame; s: Draft } {
  const side = map.chunks * CHUNK_SIZE;
  const quarter = rng.int(4);
  const fr = new Frame(side / 2 - [0, 1, 0, -1][quarter]! * (side / 2 - margin), side / 2 - [1, 0, -1, 0][quarter]! * (side / 2 - margin), quarter);
  const s: Draft = { family, seed, map, frame: { x0: fr.x0, z0: fr.z0, quarter }, rises: [], pieces: [], start: { x: fr.x(0, 0), y: 0, z: fr.z(0, 0), yaw: fr.yaw, aloft: false }, gates: [] };
  return { fr, s };
}

/** A point to come down at, its height found as the game finds one. */
const point = (x: number, z: number, radius: number): GateSpec => ({ kind: GATE_LAND, x, y: NaN, z, hw: radius, hh: 2, radius });

const MAKERS: Record<CreatureFamily, (rng: Rng, seed: number) => CreatureScene> = {
  // Open ground: a point 80 to 260 m off, from the ground or the air.
  open(rng, seed) {
    const { fr, s } = base("open", seed, rng, { kind: "flat", chunks: 6 });
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(5, 40);
    const len = rng.range(80, 260), l = rng.range(-60, 60);
    s.gates = [point(fr.x(len, l), fr.z(len, l), 2)];
    return finish(s);
  },

  // A wood: a point among the trees or over their crowns, 50 to 150 m in.
  wood(rng, seed) {
    const trees = 40 + 15 * rng.int(4);
    const { fr, s } = base("wood", seed, rng, { kind: "wood", chunks: 4, trees }, 20);
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(3, 25);
    const len = rng.range(50, 150), l = rng.range(-30, 30);
    s.gates = [point(fr.x(len, l), fr.z(len, l), 2)];
    return finish(s, 10);
  },

  // A headland across the way, 25 to 70 m tall: a point behind it, round its end or over it.
  cliff(rng, seed) {
    const { fr, s } = base("cliff", seed, rng, { kind: "flat", chunks: 6 });
    const at = rng.range(30, 70), thick = rng.range(12, 40), top = rng.range(25, 70);
    const across = rng.range(40, 140), off = rng.range(-0.4, 0.4) * across;
    s.rises = [{ f0: at, f1: at + thick, l0: off - across / 2, l1: off + across / 2, top }];
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(3, 15);
    const beyond = at + thick + rng.range(12, 40), l = rng.range(-15, 15);
    s.gates = [point(fr.x(beyond, l), fr.z(beyond, l), 2)];
    return finish(s, 12);
  },

  // A shelf partway up a cliff's face: come in from the open side and land on it.
  ledge(rng, seed) {
    const { fr, s } = base("ledge", seed, rng, { kind: "flat", chunks: 6 });
    const at = rng.range(60, 120), top = rng.range(30, 60), shelf = rng.range(8, top - 10), deep = 2 * (3 + rng.int(2)), wide = rng.range(6, 14);
    const l = rng.range(-20, 20);
    // The cliff, and the shelf before its face.
    s.rises = [
      { f0: at, f1: at + 60, l0: -100, l1: 100, top },
      { f0: at - deep, f1: at, l0: l - wide / 2, l1: l + wide / 2, top: shelf },
    ];
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(3, 30);
    const l0 = rng.range(-30, 30);
    s.start.x = fr.x(0, l0);
    s.start.z = fr.z(0, l0);
    s.gates = [point(fr.x(at - deep / 2, l), fr.z(at - deep / 2, l), 1.5)];
    return finish(s, 12);
  },

  // A wild pteranodon on a winding way through the air, to catch.
  chase(rng, seed) {
    const { fr, s } = base("chase", seed, rng, { kind: "flat", chunks: 6 });
    const lead = rng.range(15, 30);
    const path: { x: number; y: number; z: number }[] = [];
    let f = lead;
    for (let i = 0; i < 12; i++) {
      f += rng.range(15, 30);
      const l = rng.range(-30, 30);
      path.push({ x: fr.x(f, l), y: rng.range(5, 25), z: fr.z(f, l) });
    }
    s.start.aloft = true;
    s.start.y = rng.range(5, 15);
    s.other = { x: fr.x(lead, 0), y: rng.range(5, 15), z: fr.z(lead, 0), path };
    s.gates = [{ kind: GATE_CATCH, x: s.other.x, y: s.other.y + 1, z: s.other.z, hw: 2, hh: 2, radius: 2.5 }];
    const sc = finish(s);
    sc.bound = round(lead / CREATURE_PACE);
    sc.limit = 25 * TICK_RATE;
    return sc;
  },

  // Flown as one ridden, on a little stamina, to a point farther than it holds: down to rest, then on.
  tired(rng, seed) {
    const { fr, s } = base("tired", seed, rng, { kind: "flat", chunks: 6 });
    s.ridden = true;
    s.stamina = rng.range(4, 12);
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(5, 20);
    const len = rng.range(220, 300), l = rng.range(-40, 40);
    s.gates = [point(fr.x(len, l), fr.z(len, l), 2)];
    const sc = finish(s, 40);
    sc.limit = 120 * TICK_RATE;
    return sc;
  },
};
