// The skate lab's scenes: each a board and its rider, a course and a time limit, every measure drawn from its seed. A
// family has one thing that makes the riding hard. A scene is plain data (pieces to set down, cars and walkers, where the
// board starts and how fast, its gates, whether it shows off), so it prints, saves and replays alike; skate-lab.ts plays it.

import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { Course, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { Rng } from "../../shared/rng.ts";
import { hitKind } from "../../shared/world/bends.ts";
import { skatePiece } from "../../content/skate-park.ts";
import type { GateSpec } from "./scenes.ts";
import type { VehicleSpec } from "../../shared/sim/vehicle.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";

/** A structure set down by its content id: its middle across the ground (y its middle's height, or NaN to stand it on the ground) and yaw in radians. */
export interface SkatePiece {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface SkateScene {
  family: string;
  seed: number;
  map: { kind: "flat" | "miami"; chunks: number };
  pieces: SkatePiece[];
  /** Parked cars (yaw in radians) and people standing about. */
  cars: { x: number; z: number; yaw: number }[];
  walkers: { x: number; z: number }[];
  /** Where the board starts, which way it faces (radians), how fast it is rolling, and on what height (NaN: the ground). */
  start: { x: number; y: number; z: number; yaw: number; speed: number };
  gates: GateSpec[];
  /** Showing off: a line of tricks for points where there is room. */
  show: boolean;
  /**
   * The world tuned as a server or its content tunes it: settings set by its console (the ground's grip), the board's spec
   * changed in the content, the map's ground all of one class; `blind` rides by the content's own board instead of this one.
   */
  tune?: { rules?: Record<string, string>; board?: Partial<VehicleSpec>; ground?: number; blind?: boolean };
  /** Ticks the scene is played for at most, seconds of its way at the board's cruise (the bound), metres of the way. */
  limit: number;
  bound: number;
  way: number;
}

/** The families of the lab, and those that play one of them again on a world tuned (the proof that the pilot reads the board). */
export const PLAIN_FAMILIES = ["line", "corner", "kerb", "gap", "stairs", "rail", "stop", "crowd", "streets", "park"] as const;
export const TUNED_FAMILIES = ["corner-grip", "corner-board", "corner-blind", "line-board", "line-blind", "line-asphalt", "stop-board", "stop-blind"] as const;
export const SKATE_FAMILIES = [...PLAIN_FAMILIES, ...TUNED_FAMILIES] as const;

/** A board with a slower push, a lower top speed, a wider carve and weaker brakes, as content may make one. */
export const SLOW_BOARD: Partial<VehicleSpec> = { acceleration: 2.8, maxForward: 6.5, maxSteer: 0.34, brake: 5 };
/** The tunings of the tuned families, by the word after the family's dash. */
const TUNINGS: Record<string, NonNullable<SkateScene["tune"]>> = {
  grip: { rules: { SurfaceGripGround: "1.2", SurfaceGripAsphalt: "1.5", SurfaceGripPaving: "1.5" } },
  board: { board: SLOW_BOARD },
  blind: { board: SLOW_BOARD, blind: true },
  asphalt: { ground: GROUND_CLASS.ASPHALT },
};

/** The lab's yardstick for a scene's bound and limit: metres a second, not the pilot's, which measures its board. */
export const LAB_PACE = 8.5;
export type SkateFamily = (typeof SKATE_FAMILIES)[number];

/** Seeds of each family start here, so two families never share a scene's seed (and none shares the suit's). */
const FAMILY_SEED = 50_000_000;
const FLAT = 4;
const KERB = hitKind(false, 2, 8);

/** A local frame: metres along the way (`f`) and to its left (`l`), from an origin at a quarter turn. */
class Frame {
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
  /** The yaw in radians of something facing along the way, and of something lying across it. */
  get yaw(): number { return Math.atan2(this.fx, this.fz); }
  get across(): number { return this.quarter % 2 === 0 ? 0 : Math.PI / 2; }
  get along(): number { return this.quarter % 2 === 0 ? Math.PI / 2 : 0; }
}

type Draft = Omit<SkateScene, "limit" | "bound" | "way">;

function base(family: string, seed: number, rng: Rng, map: SkateScene["map"] = { kind: "flat", chunks: FLAT }): { fr: Frame; s: Draft } {
  const side = map.chunks * CHUNK_SIZE;
  const quarter = rng.int(4);
  // The way starts 30 m in from the edge it leaves, so a way of 190 m fits.
  const fr = new Frame(side / 2 - [0, 1, 0, -1][quarter]! * (side / 2 - 30), side / 2 - [1, 0, -1, 0][quarter]! * (side / 2 - 30), quarter);
  return { fr, s: { family, seed, map, pieces: [], cars: [], walkers: [], start: { x: fr.x(0, 0), y: NaN, z: fr.z(0, 0), yaw: fr.yaw, speed: 0 }, gates: [], show: false } };
}

const gate = (kind: number, fr: Frame, f: number, l: number, y: number, hw = 2, radius = 1.5): GateSpec =>
  ({ kind, x: fr.x(f, l), y: y + 0.9, z: fr.z(f, l), hw, hh: 1.6, radius });

/** Metres from the start through each gate in turn. */
function wayOf(s: Draft): number {
  let way = 0, px = s.start.x, pz = s.start.z;
  for (const g of s.gates) {
    way += Math.hypot(g.x - px, g.z - pz);
    px = g.x;
    pz = g.z;
  }
  return way;
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** The scene finished: its way, its bound at the cruise, a limit of three times that and a few seconds to spin up and stop. */
function finish(s: Draft, more = 6): SkateScene {
  const way = wayOf(s), bound = way / LAB_PACE;
  return { ...s, way: round(way), bound: round(bound), limit: Math.round((3 * bound + more) * TICK_RATE) };
}

/** Wall panels (3 m, one storey) along the way at `l`, from `f0` to `f1`. */
function side(s: Draft, fr: Frame, l: number, f0: number, f1: number): void {
  const n = Math.max(1, Math.ceil((f1 - f0) / 3 - 1e-6));
  for (let i = 0; i < n; i++) {
    const f = n === 1 ? (f0 + f1) / 2 : f0 + 1.5 + (i * (f1 - f0 - 3)) / (n - 1);
    s.pieces.push({ id: "core:wall", x: fr.x(f, l), y: NaN, z: fr.z(f, l), yaw: fr.along });
  }
}

/** Wall panels across the way at `f`, from `l0` to `l1`. */
function across(s: Draft, fr: Frame, f: number, l0: number, l1: number): void {
  const n = Math.max(1, Math.ceil((l1 - l0) / 3 - 1e-6));
  for (let i = 0; i < n; i++) {
    const l = n === 1 ? (l0 + l1) / 2 : l0 + 1.5 + (i * (l1 - l0 - 3)) / (n - 1);
    s.pieces.push({ id: "core:wall", x: fr.x(f, l), y: NaN, z: fr.z(f, l), yaw: fr.across });
  }
}

/** The facing of each pass gate as the pilot's course faces it (Course.faceAlong). */
export function facings(s: Pick<SkateScene, "start" | "gates">): { nx: number; nz: number }[] {
  const c = new Course();
  for (const g of s.gates) c.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  c.faceAlong(s.start.x, s.start.z);
  return s.gates.map((_, i) => ({ nx: c.nx[i]!, nz: c.nz[i]! }));
}

/** The scene of `family` drawn from `seed`. */
export function skateScene(family: SkateFamily, seed: number): SkateScene {
  const dash = family.indexOf("-");
  if (dash > 0) {
    // The same scene as its plain family's, on a tuned world.
    const s = skateScene(family.slice(0, dash) as SkateFamily, seed);
    return { ...s, family, tune: TUNINGS[family.slice(dash + 1)]! };
  }
  const rng = new Rng(FAMILY_SEED * (PLAIN_FAMILIES.indexOf(family as (typeof PLAIN_FAMILIES)[number]) + 1) + seed);
  return MAKERS[family as (typeof PLAIN_FAMILIES)[number]](rng, seed);
}

const MAKERS: Record<(typeof PLAIN_FAMILIES)[number], (rng: Rng, seed: number) => SkateScene> = {
  // A street held at speed: gates a little to either side of a straight way.
  line(rng, seed) {
    const { fr, s } = base("line", seed, rng);
    s.start.speed = rng.range(4, 7);
    const n = 3 + rng.int(4);
    let f = 0;
    for (let i = 0; i < n; i++) {
      f += rng.range(18, 32);
      s.gates.push(gate(GATE_PASS, fr, f, rng.range(-3, 3), 0, rng.range(1.2, 2.5)));
    }
    return finish(s);
  },

  // A street between walls that turns a quarter left or right: taken at speed, without a bail against the wall.
  corner(rng, seed) {
    const { fr, s } = base("corner", seed, rng);
    const half = rng.range(3, 5.5), leg = rng.range(25, 45), turn = rng.int(2) === 0 ? 1 : -1, out = rng.range(20, 35);
    s.start.speed = rng.range(5, 8);
    // The inner wall of the first leg stops at the turn; the outer runs on to the wall across its end.
    side(s, fr, turn * half, -5, leg);
    side(s, fr, -turn * half, -5, leg + 2 * half);
    const far = turn * (out + 2 * half);
    across(s, fr, leg + 2 * half, Math.min(-turn * half, far), Math.max(-turn * half, far));
    across(s, fr, leg, Math.min(turn * half, far), Math.max(turn * half, far));
    // Through the middle of the first leg, the middle of the turn, and out along the second leg.
    s.gates.push(gate(GATE_PASS, fr, leg * 0.6, 0, 0, half - 0.6));
    s.gates.push(gate(GATE_PASS, fr, leg + half, turn * half * 0.3, 0, half - 0.6));
    s.gates.push(gate(GATE_PASS, fr, leg + half, turn * (out + half), 0, half - 0.6));
    return finish(s);
  },

  // Kerbs across the street, too long to go round: each wants an ollie.
  kerb(rng, seed) {
    const { fr, s } = base("kerb", seed, rng);
    s.start.speed = rng.range(4, 8);
    const n = 1 + rng.int(3);
    let f = 0;
    for (let i = 0; i < n; i++) {
      f += rng.range(14, 26);
      for (let l = -20; l <= 20; l += 8) s.pieces.push({ id: KERB, x: fr.x(f, l), y: NaN, z: fr.z(f, l), yaw: fr.across });
    }
    s.gates.push(gate(GATE_PASS, fr, f + rng.range(12, 20), rng.range(-3, 3), 0.15, 2));
    return finish(s);
  },

  // A raised walk of foundations, two or three wide, with a gap across it to ollie over.
  gap(rng, seed) {
    const { fr, s } = base("gap", seed, rng);
    const tiers = 2 + rng.int(2), top = tiers * 0.3, gap = rng.range(1.2, 3.2), at = rng.range(12, 24), wide = 2 + rng.int(2);
    s.start.speed = rng.range(5, 8);
    const deck = (f: number): void => {
      for (let k = 0; k < wide; k++) for (let t = 0; t < tiers; t++) {
        const l = (k - (wide - 1) / 2) * 3;
        s.pieces.push({ id: "core:foundation", x: fr.x(f, l), y: 0.15 + t * 0.3, z: fr.z(f, l), yaw: 0 });
      }
    };
    // The near walk ends at `at`, the far one starts `gap` on.
    for (let f = at - 1.5; f > -6; f -= 3) deck(f);
    for (let f = at + gap + 1.5; f < at + gap + 20; f += 3) deck(f);
    s.start.y = top;
    s.gates.push(gate(GATE_PASS, fr, at + gap + 12, 0, top, 1.5));
    return finish(s);
  },

  // Off a deck 3 m up down a flight of stairs, then on.
  stairs(rng, seed) {
    const { fr, s } = base("stairs", seed, rng);
    const deck = 2 + rng.int(3);
    s.start.speed = rng.range(2, 5);
    // The flight rises toward its own +z: turned to face back up the way, so it is ridden down going along it.
    for (let k = 0; k < deck; k++) s.pieces.push({ id: "core:foundation", x: fr.x(-3 * k, 0), y: 2.85, z: fr.z(-3 * k, 0), yaw: 0 });
    s.pieces.push({ id: "core:stairs_wood", x: fr.x(3, 0), y: 1.5, z: fr.z(3, 0), yaw: fr.yaw + Math.PI });
    s.start.x = fr.x(-3 * (deck - 1), 0);
    s.start.z = fr.z(-3 * (deck - 1), 0);
    s.start.y = 3;
    s.gates.push(gate(GATE_PASS, fr, 14 + rng.range(0, 8), rng.range(-2, 2), 0, 2));
    s.gates.push(gate(GATE_PASS, fr, 34 + rng.range(0, 10), rng.range(-4, 4), 0, 2));
    return finish(s);
  },

  // A rail on the line, worth grinding: shown off on.
  rail(rng, seed) {
    const { fr, s } = base("rail", seed, rng);
    s.show = true;
    s.start.speed = rng.range(5, 7);
    const at = rng.range(14, 22), n = 1 + rng.int(3), l = rng.range(-1, 1);
    for (let k = 0; k < n; k++) s.pieces.push({ id: skatePiece(rng.int(3) === 0 ? "ledge" : "rail"), x: fr.x(at + 3 * k, l), y: NaN, z: fr.z(at + 3 * k, l), yaw: fr.along });
    s.gates.push(gate(GATE_PASS, fr, at + 3 * n + rng.range(10, 20), rng.range(-2, 2), 0, 2));
    return finish(s);
  },

  // A stop at a point.
  stop(rng, seed) {
    const { fr, s } = base("stop", seed, rng);
    s.start.speed = rng.range(3, 8);
    s.gates.push(gate(GATE_STOP, fr, rng.range(20, 60), rng.range(-8, 8), 0, 2, 1.5));
    return finish(s);
  },

  // A parked car or someone standing on the way.
  crowd(rng, seed) {
    const { fr, s } = base("crowd", seed, rng);
    s.start.speed = rng.range(5, 8);
    const at = rng.range(14, 26), l = rng.range(-1, 1);
    if (rng.int(2) === 0) s.cars.push({ x: fr.x(at, l), z: fr.z(at, l), yaw: rng.int(2) === 0 ? fr.yaw : fr.yaw + Math.PI / 2 });
    else {
      for (let k = 0, n = 1 + rng.int(3); k < n; k++) {
        const df = rng.range(-2, 2), dl = rng.range(-2, 2);
        s.walkers.push({ x: fr.x(at + df, l + dl), z: fr.z(at + df, l + dl) });
      }
    }
    s.gates.push(gate(GATE_PASS, fr, at + rng.range(12, 20), rng.range(-1, 1), 0, 2));
    return finish(s);
  },

  // The Miami slice's streets: from one point to a stop at another.
  streets(rng, seed) {
    const { fr, s } = base("streets", seed, rng, { kind: "miami", chunks: 9 });
    s.start.speed = 0;
    const len = rng.range(30, 70), l = rng.range(-15, 15);
    // On the ground wherever it is: the lab sets the gate's height, and its route along the streets (skate-lab.ts).
    s.gates.push(gate(GATE_STOP, fr, len, l, NaN, 2, 3));
    return finish(s, 10);
  },

  // A short park: a kicker, ledges and rails to show off on, then a stop.
  park(rng, seed) {
    const { fr, s } = base("park", seed, rng);
    s.show = true;
    s.start.speed = rng.range(4, 7);
    let f = 8;
    for (let i = 0, n = 2 + rng.int(3); i < n; i++) {
      f += rng.range(8, 14);
      const kind = ["kicker", "rail", "ledge"][rng.int(3)]!, l = rng.range(-3, 3);
      s.pieces.push({ id: skatePiece(kind), x: fr.x(f, l), y: NaN, z: fr.z(f, l), yaw: kind === "kicker" ? fr.yaw + Math.PI : fr.along });
    }
    s.gates.push(gate(GATE_STOP, fr, f + rng.range(14, 22), rng.range(-3, 3), 0, 2, 2));
    return finish(s);
  },
};
