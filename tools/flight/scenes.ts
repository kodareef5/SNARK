// The flight lab's scenes: each a suited body, a course and a time limit, every measure drawn from its seed. A family has
// one thing that makes the flying hard. A scene is plain data (pieces to set down, where the body starts, its gear and
// reserve, its gates), so it prints, saves and replays alike; tools/flight/lab.ts builds and plays it.

import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { Course, GATE_CATCH, GATE_FLEE, GATE_LAND, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { JET_BOOTS, JET_FULL_SUIT } from "../../shared/sim/character.ts";
import { Rng } from "../../shared/rng.ts";
import { SUIT_DEFAULT as SUIT } from "../../shared/sim/suit-params.ts";
import { drawSpot, type SpotDinosaur } from "../../server/flight-spot.ts";
import { drawCity, type CityChange, type CityPart } from "../../server/flight-city.ts";
import { miamiSlice } from "../../tests/fixtures/cityslice.ts";
import { lab, type Lab } from "../decide/world.ts";

/** A structure set down by its content id, its middle and yaw in radians. */
export interface Piece {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface GateSpec {
  kind: number;
  x: number;
  y: number;
  z: number;
  hw: number;
  hh: number;
  radius: number;
}

/** A second body on a course of its own: a chase's prey on an evasive path, or a flight's pursuer after the flyer. */
export interface Other {
  x: number;
  y: number;
  z: number;
  /** Gates it flies through in a loop (prey), or none: it chases the flyer (pursuer). */
  path: { x: number; y: number; z: number }[];
  /** Flown with the look-ahead, or by the plain seek alone; with no path, whether it gets away from the flyer (else chases it). */
  looks: boolean;
  runs?: boolean;
}

/**
 * A spot scene's change of mind: at `at` seconds, or the first tick after with the suit in `when`, its dinosaur comes into
 * its sight (server/flight-spot.ts), and a reaction later its course is swapped to a flight from it (a threat) or a catch
 * of it (a quarry).
 */
export interface Spot extends SpotDinosaur {
  start: SpotStart;
  at: number;
  when: "any" | "boost" | "coast";
}

/**
 * A city flight's route (server/flight-city.ts): what each gate is for, the gates it turns at, and its change of objective,
 * `delay` seconds after gate `half` is passed or at `latest` seconds; `none` says why a seed has no route.
 */
export interface CityScene {
  parts: CityPart[];
  turns: number[];
  half: number;
  halfWay: number;
  delay: number;
  latest: number;
  change: CityChange;
  none?: string;
}

export const SPOT_STARTS = ["open-low", "open-high", "blocks-low", "blocks-high", "boost", "glide", "takeoff"] as const;
export type SpotStart = (typeof SPOT_STARTS)[number];

export interface Scene {
  family: string;
  seed: number;
  /** The map: flat ground of `chunks`, a wood on it, the Miami slice, or a slice cut for training (var/learn/slices/<slice>.gz). */
  map: { kind: "flat" | "wood" | "miami" | "slice"; chunks: number; trees?: number; slice?: string };
  pieces: Piece[];
  start: { x: number; y: number; z: number; yaw: number; aloft: boolean; speed?: number };
  /** JET_ bits worn, and seconds of hovering left in the reserve where it is not full (the lab counts them in the flyer's own units). */
  gear: number;
  left?: number;
  /** The body carries a kite in its bag. */
  kite?: boolean;
  gates: GateSpec[];
  other?: Other;
  /** A gate moved once in mid-leg: at `at` seconds gate `gate` is set at (x, y, z). */
  move?: { at: number; gate: number; x: number; y: number; z: number };
  /** Ticks the scene is played for at most, and seconds of its way at the suit's cruise (the bound). */
  limit: number;
  bound: number;
  /** Metres of the way through every gate. */
  way: number;
  spot?: Spot;
  city?: CityScene;
}

export const FAMILIES = ["slalom", "window", "bridge", "canyon", "wood", "streets", "wall", "chase", "flee", "roof", "spent", "duel", "getaway", "sky", "mixed", "long", "laps", "kitespent", "reach", "stretch", "veer", "spot", "city"] as const;
export type Family = (typeof FAMILIES)[number];

/** Seeds of each family start here, so two families never share a scene's seed. */
const FAMILY_SEED = 1_000_000;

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
  /** The yaw in radians of something facing along the way. */
  get yaw(): number { return Math.atan2(this.fx, this.fz); }
}

/** A post from the ground to at least `top`, of pillars 6 m tall. */
function post(out: Piece[], x: number, z: number, top: number): void {
  for (let y = 3; y - 3 < top; y += 6) out.push({ id: "core:pillar", x, y, z, yaw: 0 });
}

/** A bar `width` across at height `y` (its middle), lying across a facing of `yaw` radians: steps 2 m long, 0.3 thick. */
function bar(out: Piece[], x: number, y: number, z: number, yaw: number, width: number): void {
  const n = Math.max(1, Math.ceil(width / 2));
  const ux = Math.cos(yaw), uz = -Math.sin(yaw);
  for (let i = 0; i < n; i++) {
    const at = -width / 2 + 1 + (i * (width - 2)) / Math.max(1, n - 1);
    out.push({ id: "core:step", x: x + ux * (n === 1 ? 0 : at), y, z: z + uz * (n === 1 ? 0 : at), yaw });
  }
}

/** A gate frame round an opening `hw` by `hh` (halves) centred at (x, y, z), facing (nx, nz). */
export function frame(out: Piece[], x: number, y: number, z: number, nx: number, nz: number, hw: number, hh: number): void {
  const ux = -nz, uz = nx, yaw = Math.atan2(nx, nz);
  for (const side of [-1, 1]) post(out, x + ux * side * (hw + 0.25), z + uz * side * (hw + 0.25), y + hh + 0.3);
  bar(out, x, y + hh + 0.15, z, yaw, 2 * hw + 1);
  if (y - hh > 0.6) bar(out, x, y - hh - 0.15, z, yaw, 2 * hw + 1);
}

/** A wall of 3 m panels from `l0` to `l1` across the way at `f`, `storeys` high, leaving out the panels `gap` says. */
export function wall(out: Piece[], fr: Frame, f: number, l0: number, l1: number, storeys: number, ground: number, gap?: (col: number, row: number) => boolean): void {
  const yaw = fr.quarter % 2 === 0 ? 0 : Math.PI / 2;
  spread(l0, l1, (col, l) => {
    for (let row = 0; row < storeys; row++) if (!gap?.(col, row)) out.push({ id: "core:wall", x: fr.x(f, l), y: ground + 1.5 + 3 * row, z: fr.z(f, l), yaw });
  });
}

/** Middles of 3 m panels that cover `a` to `b` whole, overlapping where the length is not a whole number of panels. */
function spread(a: number, b: number, at: (col: number, middle: number) => void): void {
  const n = Math.max(1, Math.ceil((b - a) / 3 - 1e-6));
  for (let i = 0; i < n; i++) at(i, n === 1 ? (a + b) / 2 : a + 1.5 + (i * (b - a - 3)) / (n - 1));
}

/** A wall along the way at `l`, from `f0` to `f1`. */
export function side(out: Piece[], fr: Frame, l: number, f0: number, f1: number, storeys: number, ground: number): void {
  const yaw = fr.quarter % 2 === 0 ? Math.PI / 2 : 0;
  spread(f0, f1, (_c, f) => {
    for (let row = 0; row < storeys; row++) out.push({ id: "core:wall", x: fr.x(f, l), y: ground + 1.5 + 3 * row, z: fr.z(f, l), yaw });
  });
}

/** Metres from (x, z) through each gate in turn. */
function wayOf(x: number, y: number, z: number, gates: readonly GateSpec[]): number {
  let way = 0, px = x, py = y, pz = z;
  for (const g of gates) {
    way += Math.hypot(g.x - px, g.y - py, g.z - pz);
    px = g.x;
    py = g.y;
    pz = g.z;
  }
  return way;
}

/** The facing of each pass gate, as the pilot's course faces it (Course.faceAlong). */
export function facings(x: number, z: number, gates: readonly GateSpec[]): { nx: number; nz: number }[] {
  const c = new Course();
  for (const g of gates) c.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  c.faceAlong(x, z);
  return gates.map((_, i) => ({ nx: c.nx[i]!, nz: c.nz[i]! }));
}

/** Seconds the scene allows: three times the way at cruise, and a few more to take off and settle. */
function limitOf(bound: number, more = 6): number {
  return Math.round((3 * bound + more) * TICK_RATE);
}

/** The pace scenes' bounds and limits are drawn at; the lab rescales a bound to the suit's own hover as measured. */
export const PACE = 10;

export function finish(s: Omit<Scene, "limit" | "bound" | "way">, more = 6, pace = PACE): Scene {
  const way = wayOf(s.start.x, s.start.y + 0.9, s.start.z, s.gates);
  const bound = way / pace;
  return { ...s, way: round(way), bound: round(bound), limit: limitOf(bound, more) };
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** The scene of `family` drawn from `seed`. */
export function scene(family: Family, seed: number): Scene {
  const rng = new Rng(FAMILY_SEED * (FAMILIES.indexOf(family) + 1) + seed);
  return MAKERS[family](rng, seed);
}

/** Seeds `first` to `first + n - 1` of each family. */
export function scenes(families: readonly Family[], n: number, first = 1): Scene[] {
  const out: Scene[] = [];
  for (const f of families) for (let k = 0; k < n; k++) out.push(scene(f, first + k));
  return out;
}

const FLAT = 6;

export function base(family: string, seed: number, rng: Rng, map: Scene["map"] = { kind: "flat", chunks: FLAT }): { fr: Frame; s: Omit<Scene, "limit" | "bound" | "way"> } {
  const side = map.chunks * CHUNK_SIZE;
  const quarter = rng.int(4);
  // The way starts 40 m in from the edge it leaves, so a course of 260 m fits.
  const fr = new Frame(side / 2 - [0, 1, 0, -1][quarter]! * (side / 2 - 40), side / 2 - [1, 0, -1, 0][quarter]! * (side / 2 - 40), quarter);
  return { fr, s: { family, seed, map, pieces: [], start: { x: fr.x(0, 0), y: 0, z: fr.z(0, 0), yaw: fr.yaw, aloft: false }, gear: JET_FULL_SUIT, gates: [] } };
}

const MAKERS: Record<Family, (rng: Rng, seed: number) => Scene> = {
  // Gates alternating left and right at varied spacing, width and height, within the reserve's reach.
  slalom(rng, seed) {
    const { fr, s } = base("slalom", seed, rng);
    const n = 4 + rng.int(4);
    let f = 6, left = rng.int(2) === 0 ? 1 : -1, way = 0, px = 0, pl = 0;
    const specs: GateSpec[] = [];
    for (let i = 0; i < n; i++) {
      const spacing = rng.range(10, 20), across = rng.range(3, 9);
      f += spacing;
      const l = left * across;
      way += Math.hypot(f - px, l - pl);
      if (way > 85) break;
      px = f;
      pl = l;
      specs.push({ kind: GATE_PASS, x: fr.x(f, l), y: rng.range(2.5, 8), z: fr.z(f, l), hw: rng.range(1.4, 3), hh: rng.range(1.4, 2.4), radius: 0 });
      left = -left;
    }
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(2, 5);
    const ns = facings(s.start.x, s.start.z, specs);
    specs.forEach((g, i) => frame(s.pieces, g.x, g.y, g.z, ns[i]!.nx, ns[i]!.nz, g.hw, g.hh));
    s.gates = specs;
    return finish(s);
  },

  // A wall across the way with one window to thread, then a stop beyond.
  window(rng, seed) {
    const { fr, s } = base("window", seed, rng);
    const at = rng.range(20, 40), storeys = 3 + rng.int(2), half = 9 + 3 * rng.int(4);
    const col = rng.int(Math.round((2 * half) / 3)), row = 1 + rng.int(storeys - 1);
    wall(s.pieces, fr, at, -half, half, storeys, 0, (c, r) => c === col && r === row);
    const l = -half + 1.5 + 3 * col, y = 1.5 + 3 * row;
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(2, 8);
    s.start.x = fr.x(0, rng.range(-8, 8));
    s.start.z = fr.z(0, 0);
    const beyond = at + rng.range(10, 20), l2 = l + rng.range(-6, 6);
    s.gates = [
      { kind: GATE_PASS, x: fr.x(at, l), y, z: fr.z(at, l), hw: 1.5, hh: 1.5, radius: 0 },
      { kind: GATE_STOP, x: fr.x(beyond, l2), y: rng.range(2, 6), z: fr.z(beyond, l2), hw: 2, hh: 2, radius: 2 },
    ];
    return finish(s);
  },

  // A deck low over the way, held on posts, to pass under; then a stop beyond.
  bridge(rng, seed) {
    const { fr, s } = base("bridge", seed, rng);
    const at = rng.range(20, 35), under = rng.range(2.4, 4), wide = 15 + 3 * rng.int(4);
    const yaw = fr.quarter % 2 === 0 ? 0 : Math.PI / 2;
    for (let l = -wide / 2 + 1.5; l <= wide / 2 - 1.5 + 1e-6; l += 3) for (const df of [-1.5, 1.5]) s.pieces.push({ id: "core:ceiling", x: fr.x(at + df, l), y: under + 0.1, z: fr.z(at + df, l), yaw });
    // Walls over the deck, so the way over is long.
    wall(s.pieces, fr, at, -wide / 2, wide / 2, 2 + rng.int(2), under + 0.2);
    for (const l of [-wide / 2 - 0.3, wide / 2 + 0.3]) post(s.pieces, fr.x(at, l), fr.z(at, l), under);
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(3, 9);
    const l = rng.range(-wide / 2 + 3, wide / 2 - 3);
    s.gates = [
      { kind: GATE_PASS, x: fr.x(at, l), y: under / 2, z: fr.z(at, l), hw: 2, hh: under / 2, radius: 0 },
      { kind: GATE_STOP, x: fr.x(at + 15, l), y: rng.range(2, 5), z: fr.z(at + 15, l), hw: 2, hh: 2, radius: 2 },
    ];
    return finish(s);
  },

  // Two walls with a dog-leg between them: along, across, and along again.
  canyon(rng, seed) {
    const { fr, s } = base("canyon", seed, rng);
    const half = rng.range(2.5, 4.5), leg = rng.range(18, 30), storeys = 3 + rng.int(2), w = 2 * half;
    const sign = rng.int(2) === 0 ? 1 : -1, shift = sign * (w + rng.range(3, 10));
    const top = 3 * storeys, P = s.pieces;
    // The first leg's outer wall runs on past the bend; its inner wall stops at it; the second leg is mirrored.
    side(P, fr, -sign * half, 0, leg + w, storeys, 0);
    side(P, fr, sign * half, 0, leg, storeys, 0);
    wall(P, fr, leg, Math.min(sign * half, shift + sign * half), Math.max(sign * half, shift + sign * half), storeys, 0);
    side(P, fr, shift + sign * half, leg, 2 * leg + w, storeys, 0);
    wall(P, fr, leg + w, Math.min(-sign * half, shift - sign * half), Math.max(-sign * half, shift - sign * half), storeys, 0);
    side(P, fr, shift - sign * half, leg + w, 2 * leg + w, storeys, 0);
    s.start.aloft = true;
    s.start.y = rng.range(2, 4);
    s.start.x = fr.x(-8, 0);
    s.start.z = fr.z(-8, 0);
    const y = rng.range(2.5, Math.min(5, top - 3)), hh = Math.min(y, top - y) - 0.2;
    // A gate at each turn of the dog-leg, so no leg of the course runs through a wall.
    s.gates = [
      { kind: GATE_PASS, x: fr.x(leg / 2, 0), y, z: fr.z(leg / 2, 0), hw: half - 0.3, hh, radius: 0 },
      { kind: GATE_PASS, x: fr.x(leg + half, sign * 1), y, z: fr.z(leg + half, sign * 1), hw: half - 0.3, hh, radius: 0 },
      { kind: GATE_PASS, x: fr.x(leg + half, shift - sign * 1), y, z: fr.z(leg + half, shift - sign * 1), hw: half - 0.3, hh, radius: 0 },
      { kind: GATE_PASS, x: fr.x(leg + w + leg / 2, shift), y, z: fr.z(leg + w + leg / 2, shift), hw: half - 0.3, hh, radius: 0 },
      { kind: GATE_STOP, x: fr.x(2 * leg + w + 8, shift), y, z: fr.z(2 * leg + w + 8, shift), hw: 2, hh: 2, radius: 2 },
    ];
    return finish(s);
  },

  // A wood at trunk height: a stop beyond, low.
  wood(rng, seed) {
    const trees = 30 + 10 * rng.int(4);
    const { fr, s } = base("wood", seed, rng, { kind: "wood", chunks: 4, trees });
    const len = rng.range(40, 70);
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = 2;
    const l = rng.range(-10, 10);
    s.gates = [{ kind: GATE_STOP, x: fr.x(len, l), y: rng.range(2.5, 4), z: fr.z(len, l), hw: 2, hh: 2, radius: 2.5 }];
    return finish(s, 8);
  },

  // The Miami slice's streets: from one street to another, low.
  streets(rng, seed) {
    const { fr, s } = base("streets", seed, rng, { kind: "miami", chunks: 9 });
    const len = rng.range(50, 110), across = rng.range(-30, 30);
    s.start.aloft = true;
    s.start.y = rng.range(3, 6);
    s.gates = [{ kind: GATE_STOP, x: fr.x(len, across), y: rng.range(3, 6), z: fr.z(len, across), hw: 2, hh: 2, radius: 3 }];
    return finish(s, 10);
  },

  // A tall wall across the way on a thin reserve: the climb must be budgeted.
  wall(rng, seed) {
    const { fr, s } = base("wall", seed, rng);
    const at = rng.range(15, 25), storeys = 3 + rng.int(3), half = 30;
    wall(s.pieces, fr, at, -half, half, storeys, 0);
    const top = 3 * storeys;
    s.start.aloft = false;
    // The climb at lift, and twice the way to the wall at its level speed, left a fifth to a half more, in ticks of hovering.
    const climb = Math.ceil(((top + 1.5) / SUIT.climbSpeed) * TICK_RATE) + 2 * ((at / SUIT.hoverSpeed) * TICK_RATE);
    s.left = Math.min(SUIT.hoverSeconds * TICK_RATE, Math.round(climb * rng.range(1.0, 1.4))) / TICK_RATE;
    const beyond = at + rng.range(12, 25), l = rng.range(-5, 5);
    s.gates = [
      { kind: GATE_PASS, x: fr.x(at, 0), y: top + 2.5, z: fr.z(at, 0), hw: half, hh: 2.5, radius: 0 },
      { kind: GATE_LAND, x: fr.x(beyond, l), y: 0, z: fr.z(beyond, l), hw: 2, hh: 2, radius: 3 },
    ];
    return finish(s);
  },

  // A body on a set evasive path to catch.
  chase(rng, seed) {
    const { fr, s } = base("chase", seed, rng);
    const lead = rng.range(12, 22);
    const path: Other["path"] = [];
    let f = lead;
    for (let i = 0; i < 12; i++) {
      f += rng.range(8, 16);
      const l = rng.range(-12, 12);
      path.push({ x: fr.x(f, l), y: rng.range(3, 9), z: fr.z(f, l) });
    }
    s.start.aloft = true;
    s.start.y = rng.range(3, 6);
    s.other = { x: fr.x(lead, 0), y: rng.range(3, 6), z: fr.z(lead, 0), path, looks: false };
    s.gates = [{ kind: GATE_CATCH, x: s.other.x, y: s.other.y + 0.9, z: s.other.z, hw: 2, hh: 2, radius: 2 }];
    const sc = finish(s, 8);
    sc.bound = round(lead / PACE);
    sc.limit = 15 * TICK_RATE;
    return sc;
  },

  // A chase of a body that the pilot flies too, getting away: each side its own count (getaway is the other side).
  duel(_rng, seed) {
    const sc = MAKERS.getaway(_rng, seed);
    return { ...sc, family: "duel", gates: [{ ...sc.gates[0]!, kind: GATE_CATCH, radius: 2 }], other: { ...sc.other!, looks: true, runs: true } };
  },

  // Away from a pursuer the pilot flies too, among blocks that break its line of sight.
  getaway(_rng, seed) {
    // The flight's own layout, so the three are one scene seen from each side.
    const sc = MAKERS.flee(new Rng(FAMILY_SEED * (FAMILIES.indexOf("flee") + 1) + seed), seed);
    return { ...sc, family: "getaway", other: { ...sc.other!, looks: true } };
  },

  // Away from a pursuer, among blocks that break its line of sight.
  flee(rng, seed) {
    const { fr, s } = base("flee", seed, rng);
    for (let i = 0; i < 14; i++) {
      const f = rng.range(5, 70), l = rng.range(-30, 30), storeys = 2 + rng.int(4);
      for (let r = 0; r < storeys; r++) s.pieces.push({ id: "core:block", x: fr.x(f, l), y: 1 + 2 * r, z: fr.z(f, l), yaw: 0 });
    }
    s.start.aloft = true;
    s.start.y = rng.range(3, 6);
    s.start.x = fr.x(0, 0);
    s.start.z = fr.z(0, 0);
    const back = rng.range(8, 14), l = rng.range(-4, 4);
    s.other = { x: fr.x(-back, l), y: s.start.y, z: fr.z(-back, l), path: [], looks: false };
    s.gates = [{ kind: GATE_FLEE, x: s.other.x, y: s.other.y + 0.9, z: s.other.z, hw: 2, hh: 2, radius: 30 }];
    const sc = finish(s, 0);
    sc.bound = 0;
    sc.limit = 15 * TICK_RATE;
    return sc;
  },

  // Open sky: gates with nothing built round them, far apart and high, as most flying is.
  sky(rng, seed) {
    const { fr, s } = base("sky", seed, rng);
    let f = 0, way = 0, pf = 0, pl = 0, py = 0;
    for (let i = 0; i < 5; i++) {
      f += rng.range(22, 34);
      const l = rng.range(-14, 14), y = rng.range(6, 22);
      way += Math.hypot(f - pf, l - pl, y - py);
      if (way > 85) break;
      pf = f;
      pl = l;
      py = y;
      s.gates.push({ kind: GATE_PASS, x: fr.x(f, l), y, z: fr.z(f, l), hw: 3, hh: 3, radius: 0 });
    }
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(3, 10);
    return finish(s);
  },

  // Open legs and framed gates by turns, with a column of blocks now and then on the line between two.
  mixed(rng, seed) {
    const { fr, s } = base("mixed", seed, rng);
    let f = 4, way = 0, pf = 0, pl = 0;
    const specs: GateSpec[] = [], framed: boolean[] = [];
    for (let i = 0; i < 7; i++) {
      const open = i % 2 === 0;
      const step = open ? rng.range(18, 28) : rng.range(10, 16);
      const l = rng.range(-8, 8);
      f += step;
      way += Math.hypot(f - pf, l - pl);
      if (way > 85) break;
      if (open && rng.int(2) === 0) {
        const cf = (f + pf) / 2, cl = (l + pl) / 2 + rng.range(-1, 1);
        for (let r = 0; r < 2 + rng.int(3); r++) s.pieces.push({ id: "core:block", x: fr.x(cf, cl), y: 1 + 2 * r, z: fr.z(cf, cl), yaw: 0 });
      }
      pf = f;
      pl = l;
      specs.push({ kind: GATE_PASS, x: fr.x(f, l), y: rng.range(2.5, 9), z: fr.z(f, l), hw: open ? 3 : rng.range(1.5, 3), hh: open ? 3 : rng.range(1.4, 2.4), radius: 0 });
      framed.push(!open);
    }
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(2, 6);
    const ns = facings(s.start.x, s.start.z, specs);
    specs.forEach((g, i) => {
      if (framed[i]) frame(s.pieces, g.x, g.y, g.z, ns[i]!.nx, ns[i]!.nz, g.hw, g.hh);
    });
    s.gates = specs;
    return finish(s);
  },

  // Open sky as `sky` is, but longer than three reserves: the flyer carries a kite.
  long(rng, seed) {
    const { fr, s } = base("long", seed, rng);
    let f = 0, way = 0, pf = 0, pl = 0, py = 0;
    for (let i = 0; i < 12; i++) {
      f += rng.range(22, 34);
      const l = rng.range(-14, 14), y = rng.range(6, 22);
      way += Math.hypot(f - pf, l - pl, y - py);
      if (way > 280) break;
      pf = f;
      pl = l;
      py = y;
      s.gates.push({ kind: GATE_PASS, x: fr.x(f, l), y, z: fr.z(f, l), hw: 3, hh: 3, radius: 0 });
    }
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(3, 10);
    s.kite = true;
    return finish(s);
  },

  // Three laps of an oval slalom as the flyer cheat lays one (open gates 3 to 6 m up, the flyer starting low beside the
  // admin), the oval stretched and the gates raised a little by the seed. The flyer carries a kite.
  laps(rng, seed) {
    const { fr, s } = base("laps", seed, rng);
    const n = 3 + rng.int(3), k = rng.range(0.8, 1.3), along = (8 + 6 * n) * k, across = (4 + 2.5 * n) * rng.range(0.8, 1.3), cf = along + 6, laps = 3;
    const up = rng.range(0, 3);
    for (let lap = 0; lap < laps; lap++) {
      for (let i = 0; i < 2 * n; i++) {
        const t = Math.PI + (i / (2 * n)) * 2 * Math.PI, out = i % 2 === 0 ? 1 : 0.7;
        const f = cf + Math.cos(t) * along * out, l = -Math.sin(t) * across * out;
        s.gates.push({ kind: GATE_PASS, x: fr.x(f, l), y: 3 + up + (i % 3) * 1.5, z: fr.z(f, l), hw: 2.5, hh: 2, radius: 0 });
      }
    }
    s.start = { x: fr.x(3, 0), y: 2, z: fr.z(3, 0), yaw: fr.yaw, aloft: true };
    s.kite = true;
    return finish(s);
  },

  // The spent family's scene with a kite in the bag: it should glide down along the way, not fall.
  kitespent(_rng, seed) {
    const sc = MAKERS.spent(new Rng(FAMILY_SEED * (FAMILIES.indexOf("spent") + 1) + seed), seed);
    return { ...sc, family: "kitespent", kite: true };
  },

  // Open sky with long legs, 80 to 200 m, between two or three wide gates: the pace on a straight is what it judges.
  reach(rng, seed) {
    const { fr, s } = base("reach", seed, rng, { kind: "flat", chunks: 10 });
    let f = 0;
    for (let i = 0, n = 2 + rng.int(2); i < n && f < 320; i++) {
      f += rng.range(80, 200);
      s.gates.push({ kind: GATE_PASS, x: fr.x(f, rng.range(-20, 20)), y: rng.range(6, 20), z: fr.z(f, 0), hw: 3, hh: 3, radius: 0 });
    }
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(3, 10);
    return finish(s);
  },

  // A slalom of framed gates with long legs between them, 80 to 200 m, the flyer carrying a kite: as fast as it may on each
  // leg and slow enough to thread the next frame.
  stretch(rng, seed) {
    const { fr, s } = base("stretch", seed, rng, { kind: "flat", chunks: 10 });
    let f = 0, left = rng.int(2) === 0 ? 1 : -1;
    const specs: GateSpec[] = [];
    for (let i = 0, n = 2 + rng.int(2); i < n && f < 320; i++) {
      const leg = rng.range(80, 200), across = rng.range(10, 40);
      f += Math.sqrt(Math.max(0, leg * leg - across * across));
      specs.push({ kind: GATE_PASS, x: fr.x(f, left * across / 2), y: rng.range(3, 9), z: fr.z(f, left * across / 2), hw: rng.range(2, 3), hh: rng.range(1.6, 2.4), radius: 0 });
      left = -left;
    }
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(2, 5);
    const ns = facings(s.start.x, s.start.z, specs);
    specs.forEach((g, i) => frame(s.pieces, g.x, g.y, g.z, ns[i]!.nx, ns[i]!.nz, g.hw, g.hh));
    s.gates = specs;
    s.kite = true;
    return finish(s);
  },

  // One wide gate 140 to 220 m on, moved once at a seeded moment 2 to 6 s in: 25 to 60 m to a side, up or down by up to 6 m.
  veer(rng, seed) {
    const { fr, s } = base("veer", seed, rng, { kind: "flat", chunks: 10 });
    const f = rng.range(140, 220), y = rng.range(6, 16), side = (rng.int(2) === 0 ? 1 : -1) * rng.range(25, 60), dy = rng.range(-6, 6);
    s.gates.push({ kind: GATE_PASS, x: fr.x(f, 0), y, z: fr.z(f, 0), hw: 3, hh: 3, radius: 0 });
    s.start.aloft = true;
    s.start.y = rng.range(3, 8);
    const at = rng.range(2, 6), to = f + rng.range(-20, 20);
    return { ...finish(s), move: { at, gate: 0, x: fr.x(to, side), y: Math.max(4, y + dy), z: fr.z(to, side) } };
  },
  // A leg of 150 to 300 m on which a dinosaur comes into sight: odd seeds a threat to get away from, even ones a quarry to
  // catch; the start (open or over blocks, low or high, boosting, gliding, just off the ground) by turns through the seeds.
  spot(rng, seed) {
    const kind = seed % 2 === 1 ? "threat" : "quarry", start = SPOT_STARTS[Math.floor((seed - 1) / 2) % SPOT_STARTS.length]!;
    const { fr, s } = base("spot", seed, rng, { kind: "flat", chunks: 10 });
    // The way starts 150 m in from its edge, so a quarry behind is on the map.
    const fr2 = new Frame(fr.x(110, 0), fr.z(110, 0), fr.quarter);
    const leg = rng.range(150, 300), across = rng.range(-30, 30);
    const high = start === "open-high" || start === "blocks-high", blocks = start === "blocks-low" || start === "blocks-high";
    const gy = high ? rng.range(25, 40) : start === "boost" ? rng.range(8, 15) : start === "glide" ? rng.range(12, 22) : rng.range(3, 6);
    if (blocks) {
      for (let i = 0, n = 18 + rng.int(10); i < n; i++) {
        const f = rng.range(10, leg - 10), l = rng.range(-35, 35);
        // Low, the columns stand clear of the line; high, they stand under it.
        if (!high && Math.abs(l - (across * f) / leg) < 6) continue;
        const storeys = high ? 4 + rng.int(7) : 2 + rng.int(4);
        for (let r = 0; r < storeys; r++) s.pieces.push({ id: "core:block", x: fr2.x(f, l), y: 1 + 2 * r, z: fr2.z(f, l), yaw: 0 });
      }
    }
    // Just taken off: a metre or two up on a third to a half of the reserve.
    s.start = { x: fr2.x(0, 0), y: 0, z: fr2.z(0, 0), yaw: fr2.yaw, aloft: true };
    s.start.y = high ? gy - rng.range(0, 8) : start === "boost" || start === "glide" ? gy - rng.range(0, 4) : start === "takeoff" ? rng.range(1, 2) : rng.range(2, 4);
    if (start === "takeoff") s.left = rng.range(3, 5);
    s.gates = [{ kind: GATE_PASS, x: fr2.x(leg, across), y: gy, z: fr2.z(leg, across), hw: 3, hh: 3, radius: 0 }];
    const air = rng.int(2) === 0;
    // Early enough that a leg begun on a boost still has some of its reserve.
    const at = start === "takeoff" ? rng.range(0.8, 2) : start === "glide" ? rng.range(2, 6) : start === "boost" ? rng.range(1.5, 3.5) : rng.range(1.5, 4.5);
    const d = drawSpot(rng, kind, air);
    s.spot = { kind, start, air, species: d.species, at, when: start === "boost" ? "boost" : start === "glide" ? "coast" : "any", dist: d.dist, bearing: d.bearing, up: d.up, radius: d.radius };
    const sc = finish(s, 0);
    sc.limit = Math.round((s.spot.at + 4 + 20) * TICK_RATE) + 30;
    return sc;
  },

  // A flight of 400 to 700 m over the Miami slice: streets turned at their junctions, over a block, through a gap between
  // buildings and down onto a roof or a street; past its middle the landing moves (odd seeds) or a dinosaur comes into
  // sight, a threat and a quarry by turns (even seeds). The route is drawn where the game's `flyer city` draws it.
  city(_rng, seed) {
    return cityScene(cityWorld().world, { kind: "miami", chunks: 9 }, seed);
  },

  // A landing on a small roof at low speed.
  roof(rng, seed) {
    const { fr, s } = base("roof", seed, rng);
    const at = rng.range(25, 55), storeys = 1 + rng.int(4), l = rng.range(-10, 10);
    const top = 2 * storeys;
    for (let r = 0; r < storeys; r++) s.pieces.push({ id: "core:block", x: fr.x(at, l), y: 1 + 2 * r, z: fr.z(at, l), yaw: 0 });
    s.start.aloft = rng.int(2) === 0;
    if (s.start.aloft) s.start.y = rng.range(3, 12);
    s.gates = [{ kind: GATE_LAND, x: fr.x(at, l), y: top, z: fr.z(at, l), hw: 1, hh: 1, radius: 0.9 }];
    return finish(s);
  },

  // A reserve nearly spent high up, with no boots: the right answer is to come down gently.
  spent(rng, seed) {
    const { fr, s } = base("spent", seed, rng);
    s.start.aloft = true;
    s.start.y = rng.range(12, 30);
    s.gear = JET_FULL_SUIT & ~JET_BOOTS;
    s.left = Math.round(rng.range(25, 45)) / TICK_RATE;
    const far = rng.range(150, 220);
    s.gates = [{ kind: GATE_LAND, x: fr.x(far, 0), y: 0, z: fr.z(far, 0), hw: 2, hh: 2, radius: 3 }];
    const sc = finish(s, 0);
    sc.limit = 20 * TICK_RATE;
    return sc;
  },
};

export const KINDS = { GATE_PASS, GATE_STOP, GATE_LAND, GATE_CATCH, GATE_FLEE };

let cityLab: Lab | null = null;
/** A world of the Miami slice kept to draw city routes on: what is built there is the same in every world of it. */
function cityWorld(): Lab {
  return (cityLab ??= lab(miamiSlice().map, 1));
}

/** Draw the same city task over the ground used to play it. */
export function cityScene(w: Parameters<typeof drawCity>[0], m: Scene["map"], seed: number): Scene {
  const r = drawCity(w, seed);
  if (typeof r === "string") {
    const none: Scene = { family: "city", seed, map: m, pieces: [], start: { x: 288, y: 5, z: 288, yaw: 0, aloft: true }, gear: JET_FULL_SUIT, gates: [{ kind: GATE_STOP, x: 288, y: 6, z: 300, hw: 2, hh: 2, radius: 2 }], limit: 1, bound: 0, way: 0 };
    return { ...none, city: { parts: [], turns: [], half: 0, halfWay: 0, delay: 0, latest: 0, change: { kind: "move", x: 0, y: 0, z: 0, roof: false }, none: r } };
  }
  const ground = w.hf.heightAt(r.start.x, r.start.z);
  const s: Omit<Scene, "limit" | "bound" | "way"> = {
    family: "city", seed, map: m, pieces: [], gear: JET_FULL_SUIT, gates: r.gates,
    start: { x: r.start.x, y: Math.round((r.start.y - ground) * 100) / 100, z: r.start.z, yaw: r.start.yaw, aloft: true },
  };
  const sc = finish(s, 0);
  // Room to fly to the middle at a slow flyer's pace, and then to land elsewhere or deal with a dinosaur.
  sc.limit = Math.round((r.latest + (r.change.kind === "move" ? 60 : 26)) * TICK_RATE);
  return { ...sc, city: { parts: r.parts, turns: r.turns, half: r.half, halfWay: r.halfWay, delay: r.delay, latest: r.latest, change: r.change } };
}
