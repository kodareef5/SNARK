// The helicopter's scenes for the flight lab: each a course, the helicopter's start and a time limit, every measure drawn
// from its seed. A family has one thing that makes the flying hard: gates of posts at speed, a landing on a pad among
// posts, an orbit of a tower, a street of the Miami slice followed below its roofs. A scene is plain data, as the suit's
// are (tools/flight/scenes.ts); tools/flight/heli-lab.ts builds and plays it.

import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { Course, GATE_LAND, GATE_PASS, GATE_STOP } from "../../shared/flight/course.ts";
import { HELICOPTER_VEHICLE } from "../../content/vehicles/helicopter.ts";
import { HURT_IMPACT, HURT_LANDING } from "../../server/urban.ts";
import { heliEnvelope, slalomCourse } from "../../shared/flight/heli.ts";
import { Rng } from "../../shared/rng.ts";
import { capsuleFree, type CollisionWorld } from "../../shared/world/collide.ts";
import { castWorld, rayHit } from "../../shared/world/ray.ts";
import { lab } from "../decide/world.ts";
import { mapOf } from "./lab.ts";
import type { GateSpec, Piece } from "./scenes.ts";

/** The content's helicopter, which the scenes are drawn for: their bound is its way at its top speed. */
const ENV = heliEnvelope(HELICOPTER_VEHICLE, { impact: HURT_IMPACT, landing: HURT_LANDING });
const { radius: RADIUS, height: HEIGHT, top: TOP } = ENV;

export interface HeliScene {
  family: string;
  seed: number;
  map: { kind: "flat" | "miami"; chunks: number };
  pieces: Piece[];
  /** Where the helicopter starts: on the ground cold, or in the air at `y` over the ground with its rotor at speed. */
  start: { x: number; y: number; z: number; yaw: number; aloft: boolean };
  gates: GateSpec[];
  /** Ticks it is played for at most, and seconds of its way at the helicopter's top level speed (the bound). */
  limit: number;
  bound: number;
  way: number;
}

export const HELI_FAMILIES = ["slalom", "pad", "orbit", "street", "points", "pen"] as const;
export type HeliFamily = (typeof HELI_FAMILIES)[number];

/** Seeds of each family start here, apart from the suit's. */
const FAMILY_SEED = 7_000_000;

/** A local frame: metres along the way (`f`) and to its left (`l`), from an origin at a quarter turn. */
class Frame {
  readonly x0: number;
  readonly z0: number;
  readonly fx: number;
  readonly fz: number;
  constructor(x0: number, z0: number, quarter: number) {
    this.x0 = x0;
    this.z0 = z0;
    this.fx = [0, 1, 0, -1][quarter]!;
    this.fz = [1, 0, -1, 0][quarter]!;
  }
  x(f: number, l: number): number { return this.x0 + this.fx * f - this.fz * l; }
  z(f: number, l: number): number { return this.z0 + this.fz * f + this.fx * l; }
  get yaw(): number { return Math.atan2(this.fx, this.fz); }
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** A post of pillars from the ground to at least `top`. */
function post(out: Piece[], x: number, z: number, top: number): void {
  for (let y = 3; y - 3 < top; y += 6) out.push({ id: "core:pillar", x, y, z, yaw: 0 });
}

/** A bar of steps `width` across at height `y`, lying across a facing of `yaw` radians. */
function bar(out: Piece[], x: number, y: number, z: number, yaw: number, width: number): void {
  const n = Math.max(1, Math.ceil(width / 2));
  const ux = Math.cos(yaw), uz = -Math.sin(yaw);
  for (let i = 0; i < n; i++) {
    const at = -width / 2 + 1 + (i * (width - 2)) / Math.max(1, n - 1);
    out.push({ id: "core:step", x: x + ux * at, y, z: z + uz * at, yaw });
  }
}

/** A gate frame round an opening `hw` by `hh` (halves) centred at (x, y, z), facing (nx, nz). */
function frame(out: Piece[], x: number, y: number, z: number, nx: number, nz: number, hw: number, hh: number): void {
  const ux = -nz, uz = nx, yaw = Math.atan2(nx, nz);
  for (const side of [-1, 1]) post(out, x + ux * side * (hw + 0.25), z + uz * side * (hw + 0.25), y + hh + 0.3);
  bar(out, x, y + hh + 0.15, z, yaw, 2 * hw + 1);
  if (y - hh > 0.6) bar(out, x, y - hh - 0.15, z, yaw, 2 * hw + 1);
}

/** A column of 2 m blocks `n` by `n` round (x, z), `storeys` high. */
function blocks(out: Piece[], x: number, z: number, n: number, storeys: number): void {
  for (let r = 0; r < storeys; r++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push({ id: "core:block", x: x - n + 1 + 2 * i, y: 1 + 2 * r, z: z - n + 1 + 2 * j, yaw: 0 });
}

/** The facing of each pass gate, as the pilot's course faces it. */
export function facings(x: number, z: number, gates: readonly GateSpec[]): { nx: number; nz: number }[] {
  const c = new Course();
  for (const g of gates) c.add(g.kind, g.x, g.y, g.z, 0, 1, g.hw, g.hh, g.radius);
  c.faceAlong(x, z);
  return gates.map((_, i) => ({ nx: c.nx[i]!, nz: c.nz[i]! }));
}

function finish(s: Omit<HeliScene, "limit" | "bound" | "way">): HeliScene {
  let way = 0, px = s.start.x, py = s.start.y + HEIGHT / 2, pz = s.start.z;
  for (const g of s.gates) {
    way += Math.hypot(g.x - px, g.y - py, g.z - pz);
    px = g.x;
    py = g.y;
    pz = g.z;
  }
  const bound = way / TOP;
  // Three times the way at top speed, and time to spool up from cold, take off and settle.
  return { ...s, way: round(way), bound: round(bound), limit: Math.round((3 * bound + 15) * TICK_RATE) };
}

function base(family: HeliFamily, seed: number, rng: Rng, chunks: number): { fr: Frame; s: Omit<HeliScene, "limit" | "bound" | "way"> } {
  const side = chunks * CHUNK_SIZE, quarter = rng.int(4), inset = 60;
  const fr = new Frame(side / 2 - [0, 1, 0, -1][quarter]! * (side / 2 - inset), side / 2 - [1, 0, -1, 0][quarter]! * (side / 2 - inset), quarter);
  const aloft = rng.int(2) === 0;
  return { fr, s: { family, seed, map: { kind: "flat", chunks }, pieces: [], start: { x: fr.x(0, 0), y: aloft ? rng.range(8, 15) : 0, z: fr.z(0, 0), yaw: fr.yaw, aloft }, gates: [] } };
}

/** The scene of `family` drawn from `seed`. */
export function heliScene(family: HeliFamily, seed: number): HeliScene {
  const rng = new Rng(FAMILY_SEED * (HELI_FAMILIES.indexOf(family) + 1) + seed);
  return MAKERS[family](rng, seed);
}

const MAKERS: Record<HeliFamily, (rng: Rng, seed: number) => HeliScene> = {
  // Gates of posts alternating left and right at speed, at varied spacing, width and height.
  slalom(rng, seed) {
    const { fr, s } = base("slalom", seed, rng, 12);
    const n = 4 + rng.int(4);
    let f = 30, left = rng.int(2) === 0 ? 1 : -1, way = 0, pf = 0, pl = 0;
    const specs: GateSpec[] = [];
    for (let i = 0; i < n; i++) {
      const spacing = rng.range(55, 90), across = rng.range(8, 22);
      f += spacing;
      const l = left * across;
      way += Math.hypot(f - pf, l - pl);
      if (way > 520) break;
      pf = f;
      pl = l;
      const hh = rng.range(5, 7);
      specs.push({ kind: GATE_PASS, x: fr.x(f, l), y: Math.max(hh + 1, rng.range(10, 22)), z: fr.z(f, l), hw: rng.range(9, 12), hh, radius: 0 });
      left = -left;
    }
    const ns = facings(s.start.x, s.start.z, specs);
    specs.forEach((g, i) => frame(s.pieces, g.x, g.y, g.z, ns[i]!.nx, ns[i]!.nz, g.hw, g.hh));
    s.gates = specs;
    return finish(s);
  },

  // A landing on a pad of blocks, or on the open ground, with posts round it the rotor must keep clear of.
  pad(rng, seed) {
    const { fr, s } = base("pad", seed, rng, 8);
    const f = rng.range(80, 160), l = rng.range(-30, 30), storeys = rng.int(4), x = fr.x(f, l), z = fr.z(f, l);
    if (storeys > 0) blocks(s.pieces, x, z, 5, storeys);
    const posts = 2 + rng.int(3);
    for (let i = 0; i < posts; i++) {
      const a = rng.range(0, 2 * Math.PI), d = rng.range(10, 16);
      post(s.pieces, x + Math.sin(a) * d, z + Math.cos(a) * d, rng.range(12, 24));
    }
    s.gates = [{ kind: GATE_LAND, x, y: 2 * storeys, z, hw: 2, hh: 2, radius: 2.5 }];
    return finish(s);
  },

  // Round a tower through a ring of open gates, a lap and a quarter, at one height.
  orbit(rng, seed) {
    const { fr, s } = base("orbit", seed, rng, 8);
    const at = rng.range(100, 140), R = rng.range(28, 50), y = rng.range(12, 20), turn = rng.int(2) === 0 ? 1 : -1;
    const cx = fr.x(at, 0), cz = fr.z(at, 0);
    blocks(s.pieces, cx, cz, 2, 16);
    // From the ring's point nearest the start, round.
    const a0 = Math.atan2(s.start.x - cx, s.start.z - cz), per = 8, n = 10;
    for (let i = 1; i <= n; i++) {
      const a = a0 + (turn * i * 2 * Math.PI) / per;
      s.gates.push({ kind: GATE_PASS, x: cx + Math.sin(a) * R, y, z: cz + Math.cos(a) * R, hw: 6, hh: 5, radius: 0 });
    }
    return finish(s);
  },

  // The cheat's slalom (helislalom): points in the open, 15 to 21 m up and 15 m to either side in turn, then a hover;
  // from cold on the ground, at the cheat's counts and spacings.
  points(rng, seed) {
    const { fr, s } = base("points", seed, rng, 12);
    s.start.aloft = false;
    s.start.y = 0;
    const n = 3 + rng.int(6), spacing = [40, 60, 60, 80, 100][rng.int(5)]!, c = slalomCourse(new Course(), () => 0, s.start.x, s.start.z, fr.yaw, n, spacing);
    for (let i = 0; i < c.n; i++) s.gates.push({ kind: c.kind[i]!, x: round(c.gx[i]!), y: round(c.gy[i]!), z: round(c.gz[i]!), hw: c.hw[i]!, hh: c.hh[i]!, radius: c.radius[i]! });
    return finish(s);
  },

  // A hover inside a pen of walls open only above, the straight way in blocked at every height under their top: the
  // stuck hover, every way at it struck, unless it goes up and over.
  pen(rng, seed) {
    const { fr, s } = base("pen", seed, rng, 12);
    s.start.aloft = true;
    s.start.y = rng.range(5, 9);
    const f = rng.range(70, 110), l = rng.range(-20, 20), x = fr.x(f, l), z = fr.z(f, l), top = 2 * (4 + rng.int(4)), half = 7 + rng.int(3);
    for (let y = 1; y < top; y += 2) for (let k = -half; k <= half; k++) for (const [dx, dz] of [[k * 2, -2 * half - 2], [k * 2, 2 * half + 2], [-2 * half - 2, k * 2], [2 * half + 2, k * 2]]) s.pieces.push({ id: "core:block", x: x + dx!, y, z: z + dz!, yaw: 0 });
    s.gates = [{ kind: GATE_STOP, x: round(x), y: round(rng.range(5, top - 2)), z: round(z), hw: 2, hh: 2, radius: 4 }];
    // The way is up and over, not the straight line the bound is: a minute to find it.
    return { ...finish(s), limit: 60 * TICK_RATE };
  },

  // Along a street of the Miami slice low, through gates across it, to a hover at its end.
  street(rng, seed) {
    const streets = streetsOf();
    const st = streets[rng.int(streets.length)]!, back = rng.int(2) === 0;
    const a = back ? st.to : st.from, b = back ? st.from : st.to;
    const len = Math.abs(b - a), dir = Math.sign(b - a);
    const at = (along: number): { x: number; z: number } => (st.axis === "x" ? { x: a + dir * along, z: st.line } : { x: st.line, z: a + dir * along });
    const p0 = at(10);
    const yaw = st.axis === "x" ? Math.atan2(dir, 0) : Math.atan2(0, dir);
    const s: Omit<HeliScene, "limit" | "bound" | "way"> = { family: "street", seed, map: { kind: "miami", chunks: 9 }, pieces: [], start: { x: p0.x, y: rng.range(6, 9), z: p0.z, yaw, aloft: true }, gates: [] };
    let along = 10 + rng.range(30, 45);
    while (along < len - 25) {
      const p = at(along);
      s.gates.push({ kind: GATE_PASS, x: p.x, y: st.ground + rng.range(8, 11), z: p.z, hw: Math.min(10, st.half - 1), hh: 4, radius: 0 });
      along += rng.range(35, 50);
    }
    const end = at(len - 12);
    s.gates.push({ kind: GATE_STOP, x: end.x, y: st.ground + rng.range(8, 11), z: end.z, hw: 2, hh: 2, radius: 4 });
    return finish(s);
  },
};

/** A straight street of the slice: along `axis` at `line`, clear from `from` to `to`, `half` metres either side clear, its ground the highest on it. */
export interface Street { axis: "x" | "z"; line: number; from: number; to: number; half: number; ground: number }

let found: Street[] | null = null;

/** The slice's streets a helicopter fits down low, found once a process. */
export function streetsOf(): Street[] {
  if (found) return found;
  const l = lab(mapOf({ map: { kind: "miami", chunks: 9 } }), 1);
  try {
    found = findStreets(l.world);
  } finally {
    l.host.shutdown();
  }
  if (found.length === 0) throw new Error("no street in the Miami slice fits a helicopter");
  return found;
}

/** Heights over the ground a street's way is clear in, and its least clear run. */
const LOW = 6, BAND = 8, RUN = 100;

/** Metres to what is hit within `reach` across the street, (ux, uz) and back: the nearer side, or with `far` the farther. */
function across(w: CollisionWorld, x: number, y: number, z: number, ux: number, uz: number, reach: number, far: boolean): number {
  const a = castWorld(w, x, y, z, ux, 0, uz, reach, true) !== 0 ? rayHit.t : reach;
  const b = castWorld(w, x, y, z, -ux, 0, -uz, reach, true) !== 0 ? rayHit.t : reach;
  return far ? Math.max(a, b) : Math.min(a, b);
}

function findStreets(w: CollisionWorld): Street[] {
  const side = w.hf.sizeX, out: Street[] = [];
  for (const axis of ["x", "z"] as const) {
    // Clear runs on each line, then a street is the middle of the lines whose runs lie over each other.
    const runs: { line: number; from: number; to: number }[] = [];
    for (let line = 20; line <= side - 20; line += 4) {
      let start = -1;
      for (let t = 20; t <= side - 20; t += 2) {
        const x = axis === "x" ? t : line, z = axis === "x" ? line : t;
        const free = capsuleFree(w, x, w.hf.heightAt(x, z) + LOW, z, RADIUS + 0.5, BAND);
        if (free && start < 0) start = t;
        if ((!free || t + 2 > side - 20) && start >= 0) {
          const end = free ? t : t - 2;
          if (end - start >= RUN) runs.push({ line, from: start, to: end });
          start = -1;
        }
      }
    }
    runs.sort((p, q) => p.from - q.from || p.line - q.line);
    const used = new Set<number>();
    for (let i = 0; i < runs.length; i++) {
      if (used.has(i)) continue;
      const group = [runs[i]!];
      used.add(i);
      for (let j = i + 1; j < runs.length; j++) {
        const last = group[group.length - 1]!, r = runs[j]!;
        if (!used.has(j) && r.line === last.line + 4 && Math.min(r.to, last.to) - Math.max(r.from, last.from) >= RUN) {
          group.push(r);
          used.add(j);
        }
      }
      const mid = group[group.length >> 1]!;
      const from = Math.max(...group.map((r) => r.from)), to = Math.min(...group.map((r) => r.to));
      if (to - from < RUN) continue;
      // A street, not an open square: buildings within 30 m on both sides along much of it, near the ground.
      let walled = 0, ground = -Infinity;
      const room: number[] = [];
      for (let t = from; t <= to; t += 10) {
        const x = axis === "x" ? t : mid.line, z = axis === "x" ? mid.line : t, g = w.hf.heightAt(x, z);
        ground = Math.max(ground, g);
        const ux = axis === "x" ? 0 : 1, uz = axis === "x" ? 1 : 0;
        if (across(w, x, g + 4, z, ux, uz, 30, true) < 30) walled++;
        // Its clear half width where the rotor flies.
        room.push(across(w, x, g + LOW + 3, z, ux, uz, 30, false));
      }
      room.sort((p, q) => p - q);
      const half = room[Math.floor(room.length * 0.1)]!;
      if (walled >= room.length * 0.4 && half >= RADIUS + 1) out.push({ axis, line: mid.line, from, to, half: Math.min(half, 30), ground });
    }
  }
  return out;
}
