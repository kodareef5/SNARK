// The intent lab: a family of scenes for each of a driver's intents (server/cast/style.ts), each with counts of its own,
// so every change to the driver is judged by what it is for. A scene is plain data drawn from its seed, laid out in its
// own frame (the car at the bottom facing +v, its right +u), turned a whole number of quarters about the map's middle and
// built on a flat lab world (world.ts). Any number of cars are driven by Cast's drivers (server/cast/drive.ts) and by the
// lab's own scripts. intent-audit.ts prints them by intent.
//
// What is measured and what is inferred. Measured from the physics (the entity rows after each tick): every place,
// heading and speed, and from them seconds, top and mean speed, metres off asphalt, standing and backing, a park's error,
// distances to a quarry, catches and getaways by distance. The keys are as the driver gave them, not as the car took
// them. Inferred: contacts (boxes and circles overlapping, not the physics' own contacts), clearances, yielding gaps,
// the side of the road (from the road's rectangle), passes (by projection along the road), sight (by sampling the line
// between two cars against what is built), corners (from the car's own heading along its path), and a highway's bound
// (its length over the kind's most forward speed, a cap the car may never reach).

import { BUILT, Driver, inCone, sight, type CarState, type Quarry, type Spot } from "../../server/cast/drive.ts";
import { styleOf, type Intent, type Style } from "../../server/cast/style.ts";
import type { CastWorld } from "../../server/cast/world.ts";
import { GOAL_RUN, GOAL_WALK } from "../../server/behavior.ts";
import { ruinKind } from "../../content/ruins.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { Rng } from "../../shared/rng.ts";
import type { MapData, MapStatic } from "../../shared/world/mapfile.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { isWheelVehicle } from "../../shared/sim/vehicle.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { ARRIVE, TURN, Watcher, horizonOf, seat, type Minds, type Other, type Rect, type Seen } from "./streets.ts";
import { lab, stateHash, type Lab } from "./world.ts";

export const INTENT_FAMILIES: readonly Intent[] = ["cruise", "hurry", "highway", "chase", "getaway", "park", "creep"];
/** Cast's cars (content/cast/scenes.ts): every family draws its car from these. */
export const KINDS = ["core:compact", "core:fastback", "core:taxi", "core:panel_van", "core:patrol_sedan", "core:patrol_jeep", "core:muscle_car", "core:berlinetta"] as const;
/** Seeds 1 to 48 are for tuning; 101 to 124 of every family are held out, played once at the end by someone else. */
export const TUNE_LAST = 48, HELD_FIRST = 101, HELD_LAST = 124;
export const isHeld = (seed: number) => seed > 100;

export interface IntentRect extends Rect {
  /** A two-way road: a car keeps to the right of its middle. */
  two?: boolean;
}

/** Something more than streets.ts's: a body that runs from far point to far point, a scripted car that brakes for no one, or a lane car that does. */
export interface IntentOther extends Other {
  /** A running body's far points, one after another. */
  points?: { x: number[]; z: number[] };
  /** A scripted car that slows for what is in front of it, the car under test (traffic), or not (one running away). */
  waits?: boolean;
  /** The one chased. */
  quarry?: boolean;
}

/** A car Cast drives: the car under test is the first; a getaway's pursuer is the second. */
export interface CastCar {
  role: "car" | "pursuer";
  kind: string;
  intent: Intent;
  x: number;
  z: number;
  yaw: number;
}

export interface IntentScene {
  family: Intent;
  seed: number;
  /** The seed of the layout: cruise and hurry of one seed share it. */
  layout: number;
  fact: string;
  /** The map's side in metres, a whole number of chunks. */
  side: number;
  roads: IntentRect[];
  lots: (Rect & { ground: number })[];
  built: boolean;
  blocks: Rect[];
  /** Small pieces set down: bollards. */
  props: { kind: string; x: number; z: number; yaw: number }[];
  kerbs: false;
  /** The car under test's start (its kind in `cars[0]`) and goal. */
  start: { x: number; z: number; yaw: number };
  goal: { x: number; z: number };
  cars: CastCar[];
  others: IntentOther[];
  /** A park's spot. */
  spot?: Spot;
  /** A highway's finish: the car is through when it is `length` along `dir` from the start. */
  finish?: { length: number; dx: number; dz: number };
  spare: number;
}

const WALK = 2.4, TILE = 4, BUILT_M = 24;
const UP = 0, RIGHT = Math.PI / 2, DOWN = Math.PI, LEFT = -Math.PI / 2;
const R = (u0: number, v0: number, u1: number, v1: number, more: { bare?: boolean; two?: boolean } = {}): IntentRect => ({ x0: Math.min(u0, u1), z0: Math.min(v0, v1), x1: Math.max(u0, u1), z1: Math.max(v0, v1), ...more });
const pick = <T>(rng: Rng, list: readonly T[]): T => list[rng.int(list.length)]!;
const line = (...p: [number, number][]) => ({ x: p.map((q) => q[0]), z: p.map((q) => q[1]) });
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

let specs: Map<string, { halfWidth: number; halfLength: number; maxForward: number }> | null = null;
/** A kind's half width and length, and its most forward speed. */
export function specOf(kind: string): { halfWidth: number; halfLength: number; maxForward: number } {
  if (!specs) {
    specs = new Map();
    const reg = coreRegistry();
    for (const k of new Set<string>([...KINDS])) {
      const def = reg.vehicle[reg.index.get(k)!];
      if (!def || !isWheelVehicle(def)) throw new Error(`${k} is not a car`);
      specs.set(k, { halfWidth: def.spec.halfWidth, halfLength: def.spec.halfLength, maxForward: def.spec.maxForward });
    }
  }
  return specs.get(kind)!;
}

/** The scene of `family` and `seed`; a held-out seed only when `held` says so. */
export function intentScene(family: Intent, seed: number, held = false): IntentScene {
  if (isHeld(seed) && !held) throw new Error(`seed ${seed} is held out`);
  if (!INTENT_FAMILIES.includes(family)) throw new Error(`no family ${family}`);
  const fam = INTENT_FAMILIES.indexOf(family);
  // Cruise and hurry share a layout: the hurried driver is judged against the calm one on the same streets.
  const layoutKey = family === "hurry" ? INTENT_FAMILIES.indexOf("cruise") : fam;
  const rng = new Rng((seed * 2654435761 + layoutKey * 40503 + 911) >>> 0);
  const laid = lay(family, rng);
  const s = turned({ ...laid, family, seed, layout: seed, kerbs: false }, rng.int(4));
  const on = (x: number, z: number, pad: number) => x >= pad && z >= pad && x <= s.side - pad && z <= s.side - pad;
  const points = [s.start, s.goal, ...s.cars, ...s.others, ...s.others.flatMap((o) => (o.path ? o.path.x.map((x, i) => ({ x, z: o.path!.z[i]! })) : []))];
  if (!points.every((p) => on(p.x, p.z, 12)) || !s.roads.every((r) => on(r.x0, r.z0, 4) && on(r.x1, r.z1, 4))) throw new Error(`${family} ${seed} is off the map`);
  return s;
}

type Laid = Omit<IntentScene, "family" | "seed" | "layout" | "kerbs">;

const base = (side: number): Omit<Laid, "fact" | "roads" | "start" | "goal" | "cars"> => ({ side, lots: [], built: true, blocks: [], props: [], others: [], spare: 0 });
const car = (kind: string, intent: Intent, x: number, z: number, yaw: number, role: CastCar["role"] = "car"): CastCar => ({ role, kind, intent, x, z, yaw });

function lay(family: Intent, rng: Rng): Laid {
  const kind = pick(rng, KINDS);
  switch (family) {
    case "cruise": case "hurry": return town(rng, kind, family);
    case "highway": return highway(rng, kind);
    case "chase": return chase(rng, kind);
    case "getaway": return getaway(rng, kind);
    case "park": return park(rng, kind);
    case "creep": return creep(rng, kind);
  }
}

/** A town street set: a straight, a corner or an S-bend, every street two-way, sometimes a car coming and a person crossing. */
function town(rng: Rng, kind: string, intent: Intent): Laid {
  const w = pick(rng, [7, 8, 10, 12]), shape = pick(rng, ["straight", "corner", "sbend"] as const), v0 = -20;
  const two = { two: true };
  let roads: IntentRect[], start: { x: number; z: number; yaw: number }, goal: { x: number; z: number }, first: [number, number], fact: string;
  if (shape === "straight") {
    const l = Math.round(rng.range(100, 200));
    roads = [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12, two)];
    start = { x: w / 4, z: -l / 2, yaw: UP };
    goal = { x: w / 4, z: l / 2 };
    first = [-l / 2, l / 2 + 8];
    fact = `straight ${l} m`;
  } else {
    // The first street runs on past the junction, so a car may come down it.
    const run = Math.round(rng.range(40, 110)), after = Math.round(rng.range(40, 90)), sign = rng.int(2) ? 1 : -1;
    roads = [R(-w / 2, v0 - run - 12, w / 2, v0 + 40, two)];
    start = { x: w / 4, z: v0 - run, yaw: UP };
    first = [v0 - run, v0 + 36];
    if (shape === "corner") {
      roads.push(R(0, v0 - w / 2, sign * (after + 12), v0 + w / 2, two));
      goal = { x: sign * after, z: v0 - sign * (w / 4) };
      fact = `${sign > 0 ? "right" : "left"} after ${run} m`;
    } else {
      const jog = Math.round(rng.range(30, 50)) * sign;
      roads.push(R(0, v0 - w / 2, jog + (w / 2) * sign, v0 + w / 2, two), R(jog - w / 2, v0 - w / 2, jog + w / 2, v0 + after + 12, two));
      goal = { x: jog + w / 4, z: v0 + after };
      fact = `a jog of ${jog} m after ${run} m`;
    }
  }
  const others: IntentOther[] = [];
  const lots: (Rect & { ground: number })[] = [];
  if (rng.float() < 0.65) {
    const speed = rng.range(6, 9);
    others.push({ kind: "car", species: pick(rng, KINDS), x: -w / 4, z: first[1], yaw: DOWN, path: line([-w / 4, first[0] - 10]), speed, waits: true });
    fact += `, a car coming at ${speed.toFixed(1)}`;
  }
  if (rng.float() < 0.5) {
    const at = first[0] + rng.range(25, Math.max(30, Math.min(90, first[1] - first[0] - 50))), from = rng.int(2) ? 1 : -1, near = rng.range(15, 35), run = rng.float() < 0.2;
    lots.push({ ...R(-w / 2 - 6, at - 5, w / 2 + 6, at + 5), ground: GROUND_CLASS.PAVING });
    others.push({ kind: "person", species: "core:civilian", x: from * (w / 2 + 3), z: at, yaw: from > 0 ? LEFT : RIGHT, path: line([-from * (w / 2 + 4), at]), speed: run ? 5 : 2, trigger: near });
    fact += `, someone ${run ? "runs" : "walks"} across at ${near.toFixed(0)} m`;
  }
  return { ...base(5 * CHUNK_SIZE), fact: `${w} m streets, ${fact}`, roads, lots, start, goal, cars: [car(kind, intent, start.x, start.z, start.yaw)], others };
}

/** A long multi-lane road with gentle bends, slower traffic in the lanes, a car stopped in one, and an on-ramp joining. */
function highway(rng: Rng, kind: string): Laid {
  const L = Math.round(rng.range(600, 1500)), n = pick(rng, [3, 4]), lane = 3.6, median = 1.2, half = median / 2 + n * lane;
  const side = Math.ceil((L + 280) / CHUNK_SIZE) * CHUNK_SIZE;
  const period = rng.range(500, 900), amp = rng.range(0, 0.22) * period / (2 * Math.PI), phase = rng.range(0, 2 * Math.PI);
  const v0 = -L / 2, v1 = L / 2 + 70;
  const c = (v: number) => amp * Math.sin((2 * Math.PI * (v - v0)) / period + phase) - amp * Math.sin(phase);
  const laneU = (i: number) => median / 2 + (i + 0.5) * lane;
  const roads: IntentRect[] = [];
  for (let v = v0 - 12; v < v1; v += 4) roads.push(R(c(v + 2) - half, v, c(v + 2) + half, v + 4.5, { bare: true }));
  const path = (u: number, from: number, to: number) => {
    const xs: number[] = [], zs: number[] = [];
    for (let v = from; v <= to; v += 8) {
      xs.push(c(v) + u);
      zs.push(v);
    }
    return { x: xs, z: zs };
  };
  const startLane = rng.int(n), others: IntentOther[] = [];
  let fact = `${L} m, ${n} lanes a side`;
  // A car stopped in a lane: no traffic is put in that lane, which would run into it.
  let shut = -1;
  if (rng.float() < 0.75) {
    shut = rng.int(n);
    const v = v0 + rng.range(150, L - 100);
    others.push({ kind: "parked", species: pick(rng, KINDS), x: c(v) + laneU(shut), z: v, yaw: UP + rng.range(-0.1, 0.1) });
    fact += `, one stopped in lane ${shut + 1} at ${Math.round(v - v0)} m`;
  }
  const traffic = 3 + rng.int(5), taken: { lane: number; v: number }[] = [];
  let put = 0;
  for (let k = 0; k < traffic * 4 && put < traffic; k++) {
    const i = rng.int(n), v = v0 + rng.range(25, Math.min(L - 150, 450));
    if (i === shut || (i === startLane && v < v0 + 30) || taken.some((t) => t.lane === i && Math.abs(t.v - v) < 25)) continue;
    taken.push({ lane: i, v });
    others.push({ kind: "car", species: pick(rng, KINDS), x: c(v) + laneU(i), z: v, yaw: UP, path: path(laneU(i), v + 8, v1 - 4), speed: rng.range(10, 22), waits: true });
    put++;
  }
  fact += `, ${put} slower`;
  for (let k = rng.int(4); k > 0; k--) {
    const i = rng.int(n), v = v0 + rng.range(100, L), way = path(-laneU(i), v0 - 10, v);
    others.push({ kind: "car", species: pick(rng, KINDS), x: c(v) - laneU(i), z: v, yaw: DOWN, path: { x: way.x.reverse(), z: way.z.reverse() }, speed: rng.range(14, 24), waits: true });
  }
  const lots: (Rect & { ground: number })[] = [];
  if (rng.float() < 0.6) {
    // An acceleration lane on the right for 140 m before the merge, and a side road into its start.
    const vm = v0 + rng.range(220, L - 150), va = vm - 140, edge = half;
    for (let v = va; v < vm; v += 4) roads.push(R(c(v + 2) + edge - 0.5, v, c(v + 2) + edge + lane, v + 4.5, { bare: true }));
    roads.push(R(c(va) + edge, va - 8, c(va) + edge + 60, va, { bare: true }));
    const speed = rng.range(12, 17), trigger = rng.range(100, 170);
    const ramp = { x: [c(va) + edge + 40, c(va) + edge + 1.8, c(va + 16) + edge + 1.8], z: [va - 4, va - 4, va + 16] };
    const on = path(edge + 1.8, va + 24, vm - 20), into = path(laneU(n - 1), vm + 12, v1 - 4);
    others.push({ kind: "car", species: pick(rng, KINDS), x: c(va) + edge + 54, z: va - 4, yaw: LEFT, path: { x: [...ramp.x, ...on.x, ...into.x], z: [...ramp.z, ...on.z, ...into.z] }, speed, trigger, waits: true });
    fact += `, a merge at ${Math.round(vm - v0)} m`;
  }
  const start = { x: c(v0) + laneU(startLane), z: v0, yaw: UP };
  const goal = { x: c(v1 - 20) + laneU(1), z: v1 - 20 };
  return { ...base(side), built: false, fact, roads, lots, start, goal, cars: [car(kind, "highway", start.x, start.z, start.yaw)], others, finish: { length: L, dx: 0, dz: 1 } };
}

/** A grid town on a map of eight chunks: streets every `b` metres, blocks built up between. */
function grid(rng: Rng): { b: number; w: number; lines: number[]; roads: IntentRect[]; side: number } {
  const b = pick(rng, [48, 56, 64]), w = pick(rng, [8, 10]), side = 8 * CHUNK_SIZE, n = Math.floor(400 / b) + 1;
  const lines = Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * b), ext = lines[n - 1]! + w / 2;
  const roads = lines.flatMap((u) => [R(u - w / 2, -ext, u + w / 2, ext, { two: true }), R(-ext, u - w / 2, ext, u + w / 2, { two: true })]);
  return { b, w, lines, roads, side };
}

/** A walk over the grid's junctions from (i, j) heading (di, dj): straight on or a turn at each, never back, `steps` of them. */
function walkGrid(rng: Rng, n: number, i: number, j: number, di: number, dj: number, steps: number): [number, number][] {
  const out: [number, number][] = [[i, j]];
  for (let k = 0; k < steps; k++) {
    const ways = [[di, dj], [dj, -di], [-dj, di]].filter(([a, c]) => i + a! >= 0 && i + a! < n && j + c! >= 0 && j + c! < n);
    if (!ways.length) break;
    // Straight on half the time where it can; a turn else.
    const straight = ways.find(([a, c]) => a === di && c === dj);
    const [a, c] = straight && rng.float() < 0.45 ? straight : pick(rng, ways);
    [di, dj, i, j] = [a!, c!, i + a!, j + c!];
    out.push([i, j]);
  }
  return out;
}

/** A target that runs through a grid town: a scripted car turning at junctions, or a person or a raptor sent to far points; the chaser 30 to 80 m behind. */
function chase(rng: Rng, kind: string): Laid {
  const g = grid(rng), n = g.lines.length, at = (i: number) => g.lines[i]!;
  // Its first junction has two more behind it, so the chaser starts on a street.
  const i = 2 + rng.int(n - 4), j = 2 + rng.int(n - 4), [di, dj] = pick(rng, [[1, 0], [-1, 0], [0, 1], [0, -1]] as const);
  const back = Math.round(rng.range(30, 80)), body = rng.float() < 0.4;
  const yaw = Math.atan2(di, dj);
  const sx = at(i) - di * back, sz = at(j) - dj * back;
  const others: IntentOther[] = [];
  let fact: string;
  if (!body) {
    const walk = walkGrid(rng, n, i, j, di, dj, 22 + rng.int(10)), speed = rng.range(9, 15);
    others.push({ kind: "car", species: pick(rng, KINDS), x: at(i), z: at(j), yaw, path: { x: walk.slice(1).map(([a]) => at(a)), z: walk.slice(1).map(([, c]) => at(c)) }, speed, quarry: true });
    fact = `a car at ${speed.toFixed(1)} through ${walk.length} junctions, ${back} m ahead`;
  } else {
    const species = rng.int(2) ? "core:civilian" : "core:raptor";
    const pts: [number, number][] = [];
    let [pi, pj] = [i, j];
    for (let k = 0; k < 8; k++) {
      // A far junction: two to four blocks off.
      let qi = pi, qj = pj;
      for (let t = 0; t < 20 && Math.abs(qi - pi) + Math.abs(qj - pj) < 2; t++) [qi, qj] = [rng.int(n), rng.int(n)];
      pts.push([qi, qj]);
      [pi, pj] = [qi, qj];
    }
    others.push({ kind: species === "core:civilian" ? "person" : "creature", species, x: at(i), z: at(j), yaw, points: { x: pts.map(([a]) => at(a)), z: pts.map(([, c]) => at(c)) }, speed: 5, quarry: true });
    fact = `a ${species.replace("core:", "")} running to far corners, ${back} m ahead`;
  }
  const start = { x: sx, z: sz, yaw };
  return { ...base(g.side), fact: `${g.b} m blocks, ${fact}`, roads: g.roads, start, goal: { x: at(i), z: at(j) }, cars: [car(kind, "chase", sx, sz, yaw)], others };
}

/** Our car runs from a pursuer driven by Cast's driver with the chase style, both in a grid town. */
function getaway(rng: Rng, kind: string): Laid {
  const g = grid(rng), n = g.lines.length, at = (i: number) => g.lines[i]!;
  const i = 2 + rng.int(n - 4), j = 2 + rng.int(n - 4), [di, dj] = pick(rng, [[1, 0], [-1, 0], [0, 1], [0, -1]] as const);
  const back = Math.round(rng.range(30, 60)), yaw = Math.atan2(di, dj), them = pick(rng, KINDS);
  const start = { x: at(i) + di * 6, z: at(j) + dj * 6, yaw };
  const px = start.x - di * back, pz = start.z - dj * back;
  return { ...base(g.side), fact: `${g.b} m blocks, a ${them.replace("core:", "")} ${back} m behind`, roads: g.roads, start, goal: { x: start.x, z: start.z }, cars: [car(kind, "getaway", start.x, start.z, yaw), car(them, "chase", px, pz, yaw, "pursuer")], others: [] };
}

/** A spot between parked cars, parallel at a kerb or a bay among bays, taken forwards or backing as the spot says. */
function park(rng: Rng, kind: string): Laid {
  const me = specOf(kind), len = 2 * me.halfLength, others: IntentOther[] = [];
  // A parked car of a kind drawn, set down by its nearer end: its half length.
  const parked = (x: number, z: number, yaw: number, end = 0) => {
    const species = pick(rng, KINDS), hl = specOf(species).halfLength;
    others.push({ kind: "parked", species, x, z: z + end * hl, yaw });
    return hl;
  };
  if (rng.int(2)) {
    const w = pick(rng, [11, 12]), l = 160, u = w / 2 - 1.2, extra = rng.range(1.5, 4), gap = len + extra, at = rng.range(10, 50);
    const back = extra < 2.5 || rng.int(2) === 1;
    // The row: two to four cars either side of the gap, a metre or two apart.
    for (const way of [-1, 1]) {
      let v = at + (way * gap) / 2;
      for (let k = 1 + rng.int(3); k >= 0; k--) v += way * (2 * parked(u, v, UP, way) + rng.range(1, 2));
    }
    const from = at - rng.range(35, 70), start = { x: u - 3.2, z: from, yaw: UP };
    const spot: Spot = { x: u, z: at, yaw: UP, back };
    return { ...base(5 * CHUNK_SIZE), fact: `parallel, ${extra.toFixed(1)} m spare, ${back ? "backing" : "forwards"}`, roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12, { two: true })], start, goal: { x: spot.x, z: spot.z }, cars: [car(kind, "park", start.x, start.z, start.yaw)], others, spot };
  }
  const w = 8, aisle = 7, depth = 5.5, bay = pick(rng, [2.6, 2.8, 3]), count = 6 + rng.int(6), mine = 1 + rng.int(count - 2);
  const lot0 = w / 2, far = lot0 + WALK + aisle + depth, vb = rng.range(-10, 30) - (count * bay) / 2, back = rng.int(2) === 1;
  for (let k = 0; k < count; k++) {
    if (k === mine) continue;
    const z = vb + (k + 0.5) * bay;
    if (rng.float() < 0.85) parked(far - depth / 2, z, rng.int(2) ? RIGHT : LEFT);
  }
  const spot: Spot = { x: far - depth / 2, z: vb + (mine + 0.5) * bay, yaw: back ? LEFT : RIGHT, back };
  const start = { x: w / 4, z: vb - rng.range(30, 60), yaw: UP };
  return { ...base(5 * CHUNK_SIZE), fact: `a ${bay} m bay of ${count}, ${back ? "backing" : "forwards"}`, roads: [R(-w / 2, -100, w / 2, 100, { two: true })],
    lots: [{ ...R(lot0, vb - 12, far, vb + count * bay + 12), ground: GROUND_CLASS.ASPHALT }], start, goal: { x: spot.x, z: spot.z }, cars: [car(kind, "park", start.x, start.z, start.yaw)], others, spot };
}

/** Through people standing and walking (a market street, a plaza), or a tight place: bollards or a gate a little wider than the car. */
function creep(rng: Rng, kind: string): Laid {
  const me = specOf(kind), hw = me.halfWidth, shape = pick(rng, ["market", "plaza", "bollards", "gate"] as const), others: IntentOther[] = [];
  const person = (x: number, z: number) => others.push({ kind: "person", species: "core:civilian", x, z, yaw: rng.range(-Math.PI, Math.PI) });
  if (shape === "market" || shape === "plaza") {
    const plaza = shape === "plaza", w = plaza ? 8 : pick(rng, [6, 7, 8]), l = Math.round(rng.range(70, 110));
    const pw = plaza ? Math.round(rng.range(28, 40)) : w, pl = plaza ? Math.round(rng.range(30, 44)) : l, jog = plaza ? Math.round(rng.range(-8, 8)) : 0;
    const bare = !plaza && rng.int(2) === 1, edge = bare ? w / 2 - 0.5 : w / 2 + 1.5;
    const roads = plaza ? [R(-w / 2, -pl / 2 - 50, w / 2, -pl / 2), R(jog - w / 2, pl / 2, jog + w / 2, pl / 2 + 50)] : [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12, { bare })];
    const lots = plaza ? [{ ...R(-pw / 2, -pl / 2, pw / 2, pl / 2), ground: GROUND_CLASS.PAVING }] : [];
    const v0 = plaza ? -pl / 2 - 40 : -l / 2, v1 = plaza ? pl / 2 + 40 : l / 2;
    // A way through: a line the people keep off, bending a little, a car's width and more each side.
    const wob = plaza ? 0 : rng.range(-1, 1) * Math.max(0, w / 2 - hw - 1.2), wayU = (v: number) => (plaza ? (jog * (v + pl / 2)) / pl : wob * Math.sin((v - v0) / 25));
    const free = hw + 1.1 + 0.35, wanted = 6 + rng.int(11);
    let standing = 0;
    for (let tries = 0; standing < wanted && tries < 400; tries++) {
      const v = plaza ? rng.range(-pl / 2 + 2, pl / 2 - 2) : rng.range(v0 + 15, v1 - 8), u = plaza ? rng.range(-pw / 2 + 1, pw / 2 - 1) : rng.range(-edge, edge);
      if (Math.abs(u - wayU(Math.max(-pl / 2, Math.min(pl / 2, v)))) < free || others.some((o) => Math.hypot(o.x - u, o.z - v) < 1.2)) continue;
      person(u, v);
      standing++;
    }
    const walking = 2 + rng.int(4);
    for (let k = 0; k < walking; k++) {
      const v = plaza ? rng.range(-pl / 2 + 4, pl / 2 - 4) : rng.range(v0 + 20, v1 - 10), from = rng.int(2) ? 1 : -1, span = plaza ? pw / 2 - 1 : edge;
      others.push({ kind: "person", species: "core:civilian", x: from * span, z: v, yaw: from > 0 ? LEFT : RIGHT, path: line([-from * span, v]), speed: 1.4, trigger: rng.range(8, 25) });
    }
    const start = { x: plaza ? 0 : wayU(v0), z: v0, yaw: UP }, goal = { x: plaza ? jog : wayU(v1), z: v1 };
    return { ...base(5 * CHUNK_SIZE), fact: `${plaza ? `a plaza ${pw} by ${pl} m` : `a market street ${w} m wide`}, ${standing} standing, ${walking} walking`, roads, lots, start, goal, cars: [car(kind, "creep", start.x, start.z, start.yaw)], others };
  }
  const w = 8, l = Math.round(rng.range(80, 120)), at = rng.range(-20, 20), room = rng.range(0.6, 1.2), gap = 2 * hw + room, off = rng.range(-1, 1) * Math.max(0, w / 2 - gap / 2 - 0.4);
  const props: IntentScene["props"] = [], blocks: Rect[] = [];
  if (shape === "bollards") {
    // A row across the street: one gap a car fits, the others too narrow.
    for (let u = off - gap / 2 - 0.09; u > -w / 2 - WALK; u -= rng.range(1.1, 1.5)) props.push({ kind: BOLLARD, x: u, z: at, yaw: 0 });
    for (let u = off + gap / 2 + 0.09; u < w / 2 + WALK; u += rng.range(1.1, 1.5)) props.push({ kind: BOLLARD, x: u, z: at, yaw: 0 });
  } else {
    blocks.push(R(off - gap / 2 - 16, at, off - gap / 2, at + 4), R(off + gap / 2, at, off + gap / 2 + 16, at + 4));
  }
  const start = { x: w / 4, z: -l / 2, yaw: UP }, goal = { x: w / 4, z: l / 2 };
  return { ...base(5 * CHUNK_SIZE), fact: `${shape === "gate" ? "a gate" : "bollards"} ${room.toFixed(2)} m wider than the car`, roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12)], blocks, props, start, goal, cars: [car(kind, "creep", start.x, start.z, start.yaw)], others };
}

const BOLLARD = "core:zzstreet_bollard";

/** A scene laid in its frame, turned `k` quarters and set down about the map's middle. */
function turned(s: IntentScene, k: number): IntentScene {
  // The frame's +u is a car's right going +v: a car's right is (-cos, sin) of its heading in the world.
  const mid = s.side / 2, p = (u: number, v: number) => [[-u, v], [v, u], [u, -v], [-v, -u]][k]!;
  const at = (u: number, v: number) => {
    const [x, z] = p(u, v);
    return { x: mid + x!, z: mid + z! };
  };
  const rect = <T extends Rect>(r: T): T => {
    const a = at(r.x0, r.z0), b = at(r.x1, r.z1);
    return { ...r, x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z) };
  };
  const yaw = (a: number) => {
    const [x, z] = p(Math.sin(a), Math.cos(a));
    return Math.atan2(x!, z!);
  };
  const pts = (q: { x: number[]; z: number[] }) => {
    const m = q.x.map((x, i) => at(x, q.z[i]!));
    return { x: m.map((c) => c.x), z: m.map((c) => c.z) };
  };
  const [fx, fz] = s.finish ? p(s.finish.dx, s.finish.dz) : [0, 0];
  return {
    ...s,
    roads: s.roads.map(rect),
    lots: s.lots.map(rect),
    blocks: s.blocks.map(rect),
    props: s.props.map((q) => ({ ...q, ...at(q.x, q.z), yaw: yaw(q.yaw) })),
    start: { ...at(s.start.x, s.start.z), yaw: yaw(s.start.yaw) },
    goal: at(s.goal.x, s.goal.z),
    cars: s.cars.map((c) => ({ ...c, ...at(c.x, c.z), yaw: yaw(c.yaw) })),
    others: s.others.map((o) => ({ ...o, ...at(o.x, o.z), yaw: yaw(o.yaw), ...(o.path ? { path: pts(o.path) } : {}), ...(o.points ? { points: pts(o.points) } : {}) })),
    ...(s.spot ? { spot: { ...s.spot, ...at(s.spot.x, s.spot.z), yaw: yaw(s.spot.yaw) } } : {}),
    ...(s.finish ? { finish: { length: s.finish.length, dx: fx!, dz: fz! } } : {}),
  };
}

// --- Building (streetMap's, copied: this one takes a map of any side, and props) -----------------------------------------

const inside = (r: Rect, x: number, z: number, pad = 0) => x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
const overlaps = (r: Rect, x0: number, z0: number, x1: number, z1: number) => x0 < r.x1 - 0.01 && x1 > r.x0 + 0.01 && z0 < r.z1 - 0.01 && z1 > r.z0 + 0.01;
const walksOf = (r: Rect): Rect => (r.bare ? r : { x0: r.x0 - WALK, z0: r.z0 - WALK, x1: r.x1 + WALK, z1: r.z1 + WALK });

let feet: Float32Array | null = null;
function footOf(kind: number): number {
  const reg = coreRegistry();
  feet ??= new StructureStore({ chunksX: 1, chunksZ: 1 }, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts).low;
  return feet[kind]!;
}

/** What is built, as squares: its middle and half its side (a building's 4 m square, a bollard's foot). */
export interface Solid {
  x: number;
  z: number;
  h: number;
}

/** The map of a scene, and what stands on it as squares. */
export function intentMap(s: IntentScene): { map: MapData; solids: Solid[] } {
  const reg = coreRegistry(), n = s.side / TILE + 1, ground = new Uint8Array(n * n);
  const paint = (r: Rect, cls: number) => {
    // Cell k of the ground holds from 4k - 1 m to 4k + 3 m (Heightfield.groundClassAt): those whose middle is in the rect.
    for (let j = Math.max(0, Math.ceil((r.z0 - 1) / TILE)); j <= Math.min(n - 1, Math.floor((r.z1 - 1) / TILE)); j++) for (let i = Math.max(0, Math.ceil((r.x0 - 1) / TILE)); i <= Math.min(n - 1, Math.floor((r.x1 - 1) / TILE)); i++) ground[j * n + i] = cls;
  };
  for (const l of s.lots) paint(l, l.ground);
  for (const r of s.roads) paint(walksOf(r), GROUND_CLASS.PAVING);
  for (const r of s.roads) paint(r, GROUND_CLASS.ASPHALT);
  const statics: MapStatic[] = [], solids: Solid[] = [];
  const put = (kind: string, x: number, z: number, yaw: number, h: number) => {
    const k = reg.index.get(kind);
    if (k === undefined) throw new Error(`no ${kind}`);
    statics.push({ kind, x, y: -footOf(k), z, yaw: Math.round((yaw / (2 * Math.PI)) * 65536) & 0xffff });
    solids.push({ x, z, h });
  };
  const core = ruinKind("zcore", "concrete");
  const open = [...s.roads.map(walksOf), ...s.lots];
  if (s.built) {
    for (let z = TILE / 2; z < s.side; z += TILE) for (let x = TILE / 2; x < s.side; x += TILE) {
      const h = TILE / 2;
      if (open.some((r) => overlaps(r, x - h, z - h, x + h, z + h))) continue;
      if (!s.roads.some((r) => inside(r, x, z, BUILT_M))) continue;
      put(core, x, z, 0, h);
    }
  }
  for (const b of s.blocks) for (let z = b.z0 + TILE / 2; z < b.z1; z += TILE) for (let x = b.x0 + TILE / 2; x < b.x1; x += TILE) put(core, x, z, 0, TILE / 2);
  for (const q of s.props) put(q.kind, q.x, q.z, q.yaw, 0.13);
  return { map: flatMap(s.side / CHUNK_SIZE, { ground, statics }), solids };
}

// --- Geometry ----------------------------------------------------------------------------------------------------------

/** The four corners of a car's box, inflated by `pad`, as [x, z] pairs. */
function box(x: number, z: number, yaw: number, hw: number, hl: number, pad: number): number[] {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw), a = hl + pad, b = hw + pad;
  return [x + fx * a + rx * b, z + fz * a + rz * b, x + fx * a - rx * b, z + fz * a - rz * b, x - fx * a - rx * b, z - fz * a - rz * b, x - fx * a + rx * b, z - fz * a + rz * b];
}

const square = (q: Solid): number[] => [q.x - q.h, q.z - q.h, q.x + q.h, q.z - q.h, q.x + q.h, q.z + q.h, q.x - q.h, q.z + q.h];

/** Whether two convex quadrilaterals overlap (separating axes). */
export function quadsMeet(a: number[], b: number[]): boolean {
  for (const q of [a, b]) for (let i = 0; i < 4; i++) {
    const ex = q[((i + 1) % 4) * 2]! - q[i * 2]!, ez = q[((i + 1) % 4) * 2 + 1]! - q[i * 2 + 1]!, nx = -ez, nz = ex;
    let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
    for (let k = 0; k < 4; k++) {
      const pa = a[k * 2]! * nx + a[k * 2 + 1]! * nz, pb = b[k * 2]! * nx + b[k * 2 + 1]! * nz;
      amin = Math.min(amin, pa); amax = Math.max(amax, pa); bmin = Math.min(bmin, pb); bmax = Math.max(bmax, pb);
    }
    if (amax < bmin || bmax < amin) return false;
  }
  return true;
}

function pointSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz, t = l > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l)) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/** The gap between two convex quadrilaterals: 0 where they meet. */
export function quadGap(a: number[], b: number[]): number {
  if (quadsMeet(a, b)) return 0;
  let best = Infinity;
  for (const [p, q] of [[a, b], [b, a]] as const) for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) {
    best = Math.min(best, pointSegment(p[k * 2]!, p[k * 2 + 1]!, q[i * 2]!, q[i * 2 + 1]!, q[((i + 1) % 4) * 2]!, q[((i + 1) % 4) * 2 + 1]!));
  }
  return best;
}

/** The gap between a car's box and a circle at (x, z) of radius `r`: 0 where they meet. */
function circleGap(c: CarState, hw: number, hl: number, x: number, z: number, r: number): number {
  const dx = x - c.x, dz = z - c.z, fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
  const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
  const cx = Math.max(-hl, Math.min(hl, along)), cz = Math.max(-hw, Math.min(hw, across));
  return Math.max(0, Math.hypot(along - cx, across - cz) - r);
}

/** Something that stands still in a scene, for the oracle: a circle, or a car's box where `hl` is given. */
interface Still {
  x: number;
  z: number;
  r: number;
  yaw?: number;
  hw?: number;
  hl?: number;
}

/**
 * The oracle's way (streets.ts oracleWay's, copied): metres of the shortest way on a grid of `cell` metres whose middles
 * have `r` free about them, round what stands still (cars as their boxes), `pad` about start and goal; NaN for none.
 */
export function wayOf(w: CastWorld, from: { x: number; z: number }, to: { x: number; z: number }, still: readonly Still[], cell = 2, r = 1, pad = 60): number {
  const x0 = Math.max(0, Math.min(from.x, to.x) - pad), z0 = Math.max(0, Math.min(from.z, to.z) - pad);
  const cols = Math.ceil((Math.min(w.sizeX, Math.max(from.x, to.x) + pad) - x0) / cell), rows = Math.ceil((Math.min(w.sizeZ, Math.max(from.z, to.z) + pad) - z0) / cell);
  const free = new Uint8Array(cols * rows), probe: CarState = { x: 0, z: 0, yaw: 0, speed: 0 };
  const clear = (x: number, z: number) => still.every((q) => {
    if (q.hl === undefined) return Math.hypot(q.x - x, q.z - z) >= q.r + r;
    probe.x = q.x;
    probe.z = q.z;
    probe.yaw = q.yaw ?? 0;
    return circleGap(probe, q.hw!, q.hl, x, z, 0) >= r;
  });
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const x = x0 + (i + 0.5) * cell, z = z0 + (j + 0.5) * cell;
    free[j * cols + i] = w.ground(x, z) >= 0 && w.water(x, z) <= 0.3 && !w.blocked(x, z, r) && clear(x, z) ? 1 : 0;
  }
  const at = (x: number, z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - z0) / cell))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((x - x0) / cell)));
  const start = at(from.x, from.z), goal = at(to.x, to.z);
  free[start] = free[goal] = 1;
  const dist = new Float64Array(cols * rows).fill(Infinity);
  dist[start] = 0;
  const open = [start];
  while (open.length) {
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (dist[open[k]!]! < dist[open[bi]!]!) bi = k;
    const cur = open[bi]!;
    open[bi] = open[open.length - 1]!;
    open.pop();
    if (cur === goal) break;
    const c = cur % cols, rw = Math.floor(cur / cols);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const nc = c + dx, nr = rw + dz;
      if ((!dx && !dz) || nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const n = nr * cols + nc;
      if (!free[n] || (dx && dz && (!free[rw * cols + nc] || !free[nr * cols + c]))) continue;
      const d = dist[cur]! + (dx && dz ? Math.SQRT2 : 1) * cell;
      if (d >= dist[n]!) continue;
      if (dist[n] === Infinity) open.push(n);
      dist[n] = d;
    }
  }
  return dist[goal] === Infinity ? NaN : dist[goal]!;
}

// --- Playing -----------------------------------------------------------------------------------------------------------

/** Each contact begun: its tick, what with, the car's speed and steer then, and whether it was backing. */
export interface Hit {
  t: number;
  what: "built" | "car" | "body";
  speed: number;
  steer: number;
  back: boolean;
  /** What it met: built, a parked car, a car the lab drives (or the quarry), another Cast car by its role, a body by its species. */
  who: string;
  /** For a car or a body: the closing speed of the two middles, from measured velocities along the line between them. */
  close?: number;
}

/** What one car Cast drove counted. */
export interface Side {
  role: CastCar["role"];
  kind: string;
  intent: Intent;
  /** Contacts begun, inferred by boxes: with something built, with a car, with a body; the speed at the worst. */
  contacts: number;
  walls: number;
  cars: number;
  bodies: number;
  worst: number;
  hits: Hit[];
  /** Measured: its top speed and its mean while played, metres driven, metres off asphalt, seconds stopped and backing. */
  top: number;
  mean: number;
  metres: number;
  offRoad: number;
  stopped: number;
  backing: number;
  routes: number;
  /** Corners, inferred from its own heading (turned more than a radian within 30 m): its speed coming in and the least in it. */
  corners: { entry: number; least: number }[];
  /** Smoothness of the keys as given, a turn to the next: changes of sign, jumps of more than half the range, and the mean change a second (in whole ranges). */
  steerFlips: number;
  throttleFlips: number;
  steerJumps: number;
  throttleJumps: number;
  steerRate: number;
  throttleRate: number;
  turns: number;
  micros: number;
  /** Metres from its own goal at the end. */
  left: number;
  /** What a watcher would mind (streets.ts Minds). */
  minds?: Minds;
}

/** What a play counted: whether it did what its intent is for (`ok`) and when, each car Cast drove, and the intent's own counts. */
export interface IntentDrive {
  family: Intent;
  seed: number;
  layout: number;
  fact: string;
  kind: string;
  /** Placed and seated, and a way there (for the families that have a goal): else nothing below is read. */
  played: boolean;
  /** Metres of the oracle's way where a family has a goal, NaN else. */
  way: number;
  horizon: number;
  ticks: number;
  ok: boolean;
  /** Ticks to `ok`, or -1. */
  at: number;
  sides: Side[];
  /** The intent's own counts; NaN (null once written) where there is nothing to count. */
  own: Record<string, number>;
  hash: number;
}

export interface Played {
  drive: IntentDrive;
  trace: string[];
}

export interface IntentOptions {
  trace?: boolean;
  /** Makes the driver of each car Cast drives (a fresh Driver unless given). */
  driver?: (role: CastCar["role"]) => Driver;
  /** Who decides the steering point `drive.arc`. */
  arc?: "off" | "rule";
  /**
   * A chase's or a getaway's goal moves: where it is more than REGOAL_M from the end of the driver's route, the route is
   * dropped and asked for again, at most once a second, and a getaway's goal is picked by the lab. A driver that reads its
   * quarry (server/cast/pursue.ts) needs neither; the driver before it did.
   */
  regoal?: boolean;
}

/** A chaser catches with its box within CATCH_M of its quarry's for a second; within REACH (middles) it is near; a getaway is away beyond AWAY_M or unseen AWAY_S. */
export const CATCH_M = 1.5, CATCH_S = 1, REACH_M = 15, AWAY_M = 90, AWAY_S = 5;
/** A park is done stopped within these. */
export const PARK_M = 0.5, PARK_DEG = 10;
const REGOAL_M = 8, TOUCH = 0.1;
/** Seconds a chase or a getaway is given; a park's more than its way. */
const CHASE_S = 90, PARK_S = 45;

interface Scripted {
  e: number;
  o: IntentOther;
  path: { x: number[]; z: number[] };
  speed: number;
  next: number;
  going: boolean;
}

interface Runner {
  e: number;
  o: IntentOther;
  k: number;
  last: number;
}

interface Driven {
  c: CastCar;
  e: number;
  body: number;
  driver: Driver;
  style: Style;
  me: CarState;
  side: Side;
  touching: Set<number>;
  hw: number;
  hl: number;
  goal: { x: number; z: number };
  regoalAt: number;
  turn: string;
  prev: { s: number; t: number } | null;
  /** Its path every 2 m driven, for corners: heading and speed. */
  path: { yaw: number; speed: number }[];
  travelled: number;
  corner: { entry: number; least: number } | null;
  watch: Watcher;
}

function carState(w: Lab, e: number, out: CarState): CarState {
  const ents = w.world.ents, v = ents.vrow[e]!;
  out.x = ents.x[e]!;
  out.z = ents.z[e]!;
  out.yaw = ents.vehicleYaw[v]!;
  out.speed = Math.hypot(ents.vx[e]!, ents.vz[e]!);
  out.self = ents.pid[e]!;
  out.along = ents.vx[e]! * Math.sin(out.yaw) + ents.vz[e]! * Math.cos(out.yaw);
  const def = w.world.reg.vehicle[ents.kind[e]!];
  out.size = def && isWheelVehicle(def) ? def.spec : undefined;
  return out;
}

const emptySide = (c: CastCar): Side => ({ role: c.role, kind: c.kind, intent: c.intent, contacts: 0, walls: 0, cars: 0, bodies: 0, worst: 0, hits: [], top: 0, mean: 0, metres: 0, offRoad: 0, stopped: 0, backing: 0, routes: 0, corners: [], steerFlips: 0, throttleFlips: 0, steerJumps: 0, throttleJumps: 0, steerRate: 0, throttleRate: 0, turns: 0, micros: 0, left: NaN });

/** Whether a line between two places is open, sampled every metre against what is built (at a car's height). */
export function inSight(cw: CastWorld, ax: number, az: number, bx: number, bz: number): boolean {
  const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d);
  for (let k = 1; k < n; k++) if (cw.blocked(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, 0.05)) return false;
  return true;
}

/** A getaway's goal: of eight headings, the point about 150 m off that is on asphalt and leads most away from the pursuer. */
export function awayGoal(cw: CastWorld, x: number, z: number, px: number, pz: number): { x: number; z: number } {
  const ax = x - px, az = z - pz, al = Math.hypot(ax, az) || 1;
  let best: { x: number; z: number } | null = null, score = -Infinity;
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4, fx = Math.sin(a), fz = Math.cos(a);
    for (const d of [150, 135, 165, 120, 180, 105]) {
      const gx = x + fx * d, gz = z + fz * d;
      if (gx < 20 || gz < 20 || gx > cw.sizeX - 20 || gz > cw.sizeZ - 20 || cw.ground(gx, gz) !== GROUND_CLASS.ASPHALT || cw.blocked(gx, gz, 1.2)) continue;
      const s = (fx * ax + fz * az) / al;
      if (s > score) [score, best] = [s, { x: gx, z: gz }];
      break;
    }
  }
  return best ?? { x: Math.max(20, Math.min(cw.sizeX - 20, x + (ax / al) * 150)), z: Math.max(20, Math.min(cw.sizeZ - 20, z + (az / al) * 150)) };
}

/** Plays a scene: the cars Cast drives, the lab's scripted cars and bodies; its counts, and a trace if asked for. */
export function playIntent(s: IntentScene, opts: IntentOptions = {}): Played {
  const built = intentMap(s), w = lab(built.map, s.seed), h = w.host, ents = w.world.ents, reg = w.world.reg, mind = h.creatures.mind, cw = h.cast.cast.world;
  const trace: string[] = [], own: Record<string, number> = {};
  const drive: IntentDrive = { family: s.family, seed: s.seed, layout: s.layout, fact: s.fact, kind: s.cars[0]!.kind, played: false, way: NaN, horizon: 0, ticks: 0, ok: false, at: -1, sides: [], own, hash: 0 };
  const done = () => {
    drive.hash = stateHash(w.world);
    h.shutdown();
    return { drive, trace };
  };
  const driven: Driven[] = [], seated: number[] = [];
  let placed = true;
  for (const c of s.cars) {
    const e = h.spawnVehicle(c.kind, c.x, c.z, 0, c.yaw), body = e >= 0 ? seat(w, e) : -1;
    if (e < 0 || body < 0) placed = false;
    seated.push(body);
    const spec = e >= 0 ? reg.vehicle[ents.kind[e]!] : undefined;
    const style = styleOf(c.intent, s.seed * 7 + (c.role === "pursuer" ? 3 : 0));
    driven.push({ c, e, body, driver: opts.driver?.(c.role) ?? new Driver(), style, me: { x: c.x, z: c.z, yaw: c.yaw, speed: 0 }, side: emptySide(c), touching: new Set(), hw: spec && isWheelVehicle(spec) ? spec.spec.halfWidth : 0.9, hl: spec && isWheelVehicle(spec) ? spec.spec.halfLength : 2, goal: { ...s.goal }, regoalAt: -Infinity, turn: "drive", prev: null, path: [], travelled: 0, corner: null, watch: new Watcher(spec && isWheelVehicle(spec) ? spec.spec.halfWidth : 0.9, spec && isWheelVehicle(spec) ? spec.spec.halfLength : 2) });
  }
  drive.sides = driven.map((d) => d.side);
  const test = driven[0]!, pursuer = driven.find((d) => d.c.role === "pursuer");
  const scripted: Scripted[] = [], runners: Runner[] = [], waiting: { e: number; o: IntentOther; gone: boolean }[] = [], still: Still[] = [], people: number[] = [], others: { e: number; car: boolean; o: IntentOther }[] = [];
  let quarry = -1;
  for (const o of s.others) {
    if (o.kind === "parked" || o.kind === "car") {
      const e = h.spawnVehicle(o.species, o.x, o.z, 0, o.yaw);
      if (e < 0) {
        placed = false;
        continue;
      }
      if (o.kind === "car") seated.push(seat(w, e));
      others.push({ e, car: true, o });
      if (o.kind === "parked") {
        const spec = reg.vehicle[ents.kind[e]!]!.spec;
        still.push({ x: o.x, z: o.z, r: 0, yaw: o.yaw, hw: spec.halfWidth, hl: spec.halfLength });
      }
      else scripted.push({ e, o, path: o.path!, speed: o.speed ?? 9, next: 0, going: !o.trigger });
    } else {
      const e = h.spawnCreature(o.species, o.x, o.z, 1);
      if (e < 0) {
        placed = false;
        continue;
      }
      ents.yaw[e] = mind.look[e] = Math.round((o.yaw / (2 * Math.PI)) * 65536) & 0xffff;
      mind.stay(e, 1e9);
      others.push({ e, car: false, o });
      if (o.kind === "person") people.push(e);
      if (o.points) runners.push({ e, o, k: -1, last: -Infinity });
      else if (o.path) waiting.push({ e, o, gone: false });
      else still.push({ x: o.x, z: o.z, r: reg.move[ents.kind[e]!]!.radius });
    }
    if (o.quarry) quarry = others[others.length - 1]!.e;
  }
  const fam = s.family, hasGoal = fam === "cruise" || fam === "hurry" || fam === "park" || fam === "creep";
  // A park's way need only reach the spot; a creep's must fit the car, on a finer grid.
  if (hasGoal) drive.way = fam === "park" ? wayOf(cw, s.start, s.goal, still, 0.5, 0.5, 20) : fam === "creep" ? wayOf(cw, s.start, s.goal, still, 0.5, test.hw, 20) : wayOf(cw, s.start, s.goal, still);
  const top = specOf(s.cars[0]!.kind).maxForward;
  const seconds = fam === "highway" ? Math.ceil(30 + s.finish!.length / 8) : fam === "chase" || fam === "getaway" ? CHASE_S : fam === "park" ? PARK_S + Math.ceil(drive.way / 3) : horizonOf(drive.way, s.spare) * (fam === "creep" ? 3 : 1);
  drive.horizon = seconds * TICK_RATE;
  if (!placed || (hasGoal && Number.isNaN(drive.way))) return done();
  const ready = () => seated.every((e) => e >= 0 && h.urban.seatedNpc(e));
  for (let t = 0; t < 120 && !ready(); t++) w.tick();
  if (!ready()) return done();
  drive.played = true;
  h.decide.set(`drive.arc=${opts.arc ?? "off"}`);
  const regoal = opts.regoal ?? false;
  const them: CarState = { x: 0, z: 0, yaw: 0, speed: 0 };
  // A person chased is the quarry, not someone to stop for.
  const ahead = (c: CarState) => people.some((p) => p !== quarry && inCone(c, ents.x[p]!, ents.z[p]!));
  const t0 = w.world.tick;
  // The intent's own counts, kept as the play goes.
  let leftM = 0, twoM = 0, yieldGap = Infinity, yieldSpeed = NaN, passes = 0, passed = 0, near = 0, close = 0, catchAt = -1, rams = 0, least = Infinity;
  let unseen = 0, awayAt = -1, awayBy = 0, caughtAt = -1, goals = 0, parkAt = -1, doneFor = 0, clearance = Infinity, through = -1;
  const rel = new Map<number, number>();
  const qx = () => ents.x[quarry]!, qz = () => ents.z[quarry]!;
  let qpx = quarry >= 0 ? qx() : 0, qpz = quarry >= 0 ? qz() : 0, qvx = 0, qvz = 0;
  // How far the quarry reaches from its middle: a car's half length, a body's radius.
  const qdef = quarry >= 0 ? reg.vehicle[ents.kind[quarry]!] : undefined, quarryReach = quarry < 0 ? 0 : qdef && isWheelVehicle(qdef) ? qdef.spec.halfLength : reg.move[ents.kind[quarry]!]!.radius;
  if (fam === "getaway") {
    test.goal = awayGoal(cw, test.c.x, test.c.z, pursuer!.c.x, pursuer!.c.z);
    goals = 1;
  }
  let t = 0;
  for (; t < drive.horizon; t++) {
    const tick = w.world.tick;
    if (quarry >= 0) {
      qvx = (qx() - qpx) * TICK_RATE;
      qvz = (qz() - qpz) * TICK_RATE;
      qpx = qx();
      qpz = qz();
    }
    for (const d of driven) {
      carState(w, d.e, d.me);
      if ((ents.pid[d.e]! + tick) % TURN !== 0) continue;
      const dr = d.driver;
      dr.style = d.style;
      // What each intent hands its driver, and the plainest goal today's driver can use.
      let drop = false;
      if (fam === "chase") {
        dr.quarry = { x: qpx, z: qpz, vx: qvx, vz: qvz, reach: quarryReach } satisfies Quarry;
        d.goal = { x: qpx, z: qpz };
      } else if (fam === "getaway") {
        const other = d === test ? pursuer! : test;
        dr.quarry = { x: other.me.x, z: other.me.z, vx: (other.me.along ?? 0) * Math.sin(other.me.yaw), vz: (other.me.along ?? 0) * Math.cos(other.me.yaw), reach: other.hl };
        if (d === test) {
          const mine = Math.hypot(d.goal.x - d.me.x, d.goal.z - d.me.z), theirs = Math.hypot(d.goal.x - other.me.x, d.goal.z - other.me.z);
          if (regoal && (mine < 25 || theirs < mine) && tick - d.regoalAt >= 3 * TICK_RATE && tick >= dr.backUntil) {
            d.goal = awayGoal(cw, d.me.x, d.me.z, other.me.x, other.me.z);
            goals++;
            drop = true;
          }
        } else d.goal = { x: other.me.x, z: other.me.z };
      } else if (fam === "park") dr.spot = s.spot!;
      if (regoal && (fam === "chase" || (fam === "getaway" && d !== test)) && dr.route && tick - d.regoalAt >= TICK_RATE && tick >= dr.backUntil) {
        const r = dr.route, last = r.x.length - 1;
        drop = Math.hypot(r.x[last]! - d.goal.x, r.z[last]! - d.goal.z) > REGOAL_M;
      }
      // A route dropped for a goal that moved keeps the driver's clock of being stuck, which a new route would start again.
      const was = drop && dr.route ? { x: dr.lastX, z: dr.lastZ, t: dr.lastT } : null;
      if (drop) {
        dr.route = null;
        d.regoalAt = tick;
      }
      const from = performance.now();
      d.turn = dr.turn(cw, tick, d.me, d.goal.x, d.goal.z, ahead, d.style.wish);
      if (was && dr.route) [dr.lastX, dr.lastZ, dr.lastT] = [was.x, was.z, was.t];
      d.side.micros += (performance.now() - from) * 1000;
      d.side.turns++;
      if (d.turn !== "none") h.urban.drive(d.e, dr.moveX, dr.moveZ, dr.handbrake ? 1 : 0);
      const sNow = d.turn === "none" ? 0 : dr.moveX / 127, tNow = d.turn === "none" ? 0 : dr.moveZ / 127;
      if (d.prev) {
        const ds = sNow - d.prev.s, dt = tNow - d.prev.t;
        if (sNow * d.prev.s < 0 && Math.abs(sNow) > 0.05 && Math.abs(d.prev.s) > 0.05) d.side.steerFlips++;
        if (tNow * d.prev.t < 0 && Math.abs(tNow) > 0.05 && Math.abs(d.prev.t) > 0.05) d.side.throttleFlips++;
        if (Math.abs(ds) > 1) d.side.steerJumps++;
        if (Math.abs(dt) > 1) d.side.throttleJumps++;
        d.side.steerRate += Math.abs(ds) / 2;
        d.side.throttleRate += Math.abs(dt) / 2;
      }
      d.prev = { s: sNow, t: tNow };
    }
    for (const c of scripted) {
      carState(w, c.e, them);
      if (!c.going && Math.hypot(test.me.x - c.o.x, test.me.z - c.o.z) <= (c.o.trigger ?? 0)) c.going = true;
      const wait = !c.going || (!!c.o.waits && driven.some((d) => inCone(them, d.me.x, d.me.z) || inCone({ ...them, speed: them.speed + 4 }, d.me.x, d.me.z)));
      const k = follow(them, c, wait);
      h.urban.drive(c.e, k.moveX, k.moveZ, k.handbrake ? 1 : 0);
    }
    for (const b of waiting) {
      if (b.gone || Math.hypot(test.me.x - b.o.x, test.me.z - b.o.z) > (b.o.trigger ?? 0)) continue;
      b.gone = true;
      mind.goTo(b.e, b.o.path!.x[0]!, b.o.path!.z[0]!, (b.o.speed ?? 2) > 3 ? GOAL_RUN : GOAL_WALK);
    }
    for (const r of runners) {
      const p = r.o.points!, n = p.x.length;
      if (r.k < 0 || Math.hypot(ents.x[r.e]! - p.x[r.k % n]!, ents.z[r.e]! - p.z[r.k % n]!) < 4) {
        r.k++;
        r.last = -Infinity;
      }
      // Given again every three seconds, in case its mind let go of it.
      if (tick - r.last >= 3 * TICK_RATE) {
        mind.goTo(r.e, p.x[r.k % n]!, p.z[r.k % n]!, GOAL_RUN);
        r.last = tick;
      }
    }
    w.tick();
    for (const d of driven) {
      const me = carState(w, d.e, d.me), sd = d.side, step = me.speed / TICK_RATE;
      sd.top = Math.max(sd.top, me.speed);
      sd.mean += me.speed;
      sd.metres += step;
      if (me.speed < 0.3) sd.stopped++;
      const back = (me.along ?? me.speed) < -0.3;
      if (back) sd.backing++;
      if (cw.ground(me.x, me.z) !== GROUND_CLASS.ASPHALT) sd.offRoad += step;
      // Corners from its own heading, every 2 m driven forward.
      if (!back) {
        d.travelled += step;
        if (d.travelled >= 2) {
          d.travelled = 0;
          d.path.push({ yaw: me.yaw, speed: me.speed });
          if (d.path.length > 16) d.path.shift();
          const turning = d.path.length >= 16 && Math.abs(wrap(me.yaw - d.path[0]!.yaw)) > 1;
          if (turning && !d.corner) d.corner = { entry: d.path[0]!.speed, least: Math.min(...d.path.map((q) => q.speed)) };
          else if (turning) d.corner!.least = Math.min(d.corner!.least, me.speed);
          else if (d.corner) {
            sd.corners.push({ entry: round(d.corner.entry), least: round(d.corner.least) });
            d.corner = null;
          }
        }
      }
      // Contacts: something built along the box's edge, another car's box, a body's circle.
      const now = new Set<number>(), mine = box(me.x, me.z, me.yaw, d.hw, d.hl, TOUCH);
      for (let i = 0; i < 4; i++) {
        const ax = mine[i * 2]!, az = mine[i * 2 + 1]!, bx = mine[((i + 1) % 4) * 2]!, bz = mine[((i + 1) % 4) * 2 + 1]!, n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5);
        for (let k = 0; k < n; k++) if (cw.blocked(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, 0.05)) now.add(-1);
      }
      const cars = [...others.filter((o) => o.car).map((o) => o.e), ...driven.filter((o) => o !== d).map((o) => o.e)];
      for (const e of cars) {
        if (Math.hypot(ents.x[e]! - me.x, ents.z[e]! - me.z) > 12) continue;
        carState(w, e, them);
        const spec = reg.vehicle[ents.kind[e]!]!.spec;
        if (quadsMeet(mine, box(them.x, them.z, them.yaw, spec.halfWidth, spec.halfLength, 0))) now.add(e);
      }
      for (const o of others) if (!o.car && circleGap(me, d.hw, d.hl, ents.x[o.e]!, ents.z[o.e]!, reg.move[ents.kind[o.e]!]!.radius) < TOUCH) now.add(o.e);
      for (const k of now) {
        if (d.touching.has(k)) continue;
        sd.contacts++;
        const what = k === -1 ? "built" : others.some((o) => o.e === k && !o.car) ? "body" : "car";
        if (what === "built") sd.walls++;
        else if (what === "car") sd.cars++;
        else sd.bodies++;
        if (k === quarry && d === test) rams++;
        sd.worst = Math.max(sd.worst, me.speed);
        const o = others.find((q) => q.e === k), who = k === -1 ? "built" : o ? (o.o.quarry ? "quarry" : o.car ? (o.o.kind === "parked" ? "parked" : o.o.trigger ? "merging car" : "car") : o.o.species.replace("core:", "")) : (driven.find((q) => q.e === k)?.c.role === "pursuer" ? "pursuer" : "getaway car");
        const hit: Hit = { t, what, speed: round(me.speed), steer: d.driver.moveX, back, who };
        if (k !== -1) {
          const dx = ents.x[k]! - me.x, dz = ents.z[k]! - me.z, dl = Math.hypot(dx, dz) || 1;
          hit.close = round(((ents.vx[d.e]! - ents.vx[k]!) * dx + (ents.vz[d.e]! - ents.vz[k]!) * dz) / dl);
        }
        sd.hits.push(hit);
      }
      d.touching.clear();
      for (const k of now) d.touching.add(k);
      const seen: Seen[] = [];
      for (const o of others) {
        const kind = ents.kind[o.e]!, spec = o.car ? reg.vehicle[kind]!.spec : null;
        seen.push({ id: o.e, car: o.car, x: ents.x[o.e]!, z: ents.z[o.e]!, yaw: o.car ? ents.vehicleYaw[ents.vrow[o.e]!]! : 0, vx: ents.vx[o.e]!, vz: ents.vz[o.e]!, hw: spec?.halfWidth ?? 0, hl: spec?.halfLength ?? 0, r: spec ? 0 : reg.move[kind]!.radius });
      }
      for (const o of driven) if (o !== d) seen.push({ id: o.e, car: true, x: ents.x[o.e]!, z: ents.z[o.e]!, yaw: ents.vehicleYaw[ents.vrow[o.e]!]!, vx: ents.vx[o.e]!, vz: ents.vz[o.e]!, hw: o.hw, hl: o.hl, r: 0 });
      d.watch.tick(cw, me, ents.vx[d.e]!, ents.vz[d.e]!, Math.hypot(me.x - d.goal.x, me.z - d.goal.z), seen);
    }
    const me = test.me;
    // Each intent's own counts.
    if (fam === "cruise" || fam === "hurry") {
      const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), rx = -Math.cos(me.yaw), rz = Math.sin(me.yaw);
      const on = s.roads.filter((r) => r.two && inside(r, me.x, me.z));
      if (on.length === 1) {
        const r = on[0]!, alongX = r.x1 - r.x0 > r.z1 - r.z0;
        // Along the road only: a car turning at a junction is on no side.
        if (Math.abs(alongX ? fx : fz) > 0.7) {
          // The middle of the asphalt across the road where the car is: the ground's 4 m cells, not the rectangle, are the road it meets.
          const mid = asphaltMiddle(cw, me.x, me.z, !alongX);
          const off = alongX ? (me.z - mid) * rz : (me.x - mid) * rx;
          twoM += me.speed / TICK_RATE;
          if (off < 0) leftM += me.speed / TICK_RATE;
        }
      }
      for (const p of people) {
        const g = circleGap(me, test.hw, test.hl, ents.x[p]!, ents.z[p]!, reg.move[ents.kind[p]!]!.radius);
        if (g < yieldGap) [yieldGap, yieldSpeed] = [g, me.speed];
      }
    } else if (fam === "highway") {
      const f = s.finish!;
      for (const o of others) {
        if (!o.car) continue;
        const r = (ents.x[o.e]! - me.x) * f.dx + (ents.z[o.e]! - me.z) * f.dz, across = Math.abs((ents.x[o.e]! - me.x) * f.dz - (ents.z[o.e]! - me.z) * f.dx);
        const was = rel.get(o.e);
        if (across < 20 && was !== undefined) {
          if (was > 6 && r < -6) passes++;
          if (was < -6 && r > 6) passed++;
        }
        if (was === undefined || Math.abs(r) > 6 || across >= 20) rel.set(o.e, r);
      }
      if (through < 0 && (me.x - s.start.x) * f.dx + (me.z - s.start.z) * f.dz >= f.length) through = w.world.tick - t0;
    } else if (fam === "chase") {
      const d = Math.hypot(qx() - me.x, qz() - me.z), qk = ents.kind[quarry]!, qcar = reg.vehicle[qk];
      least = Math.min(least, d);
      if (d < REACH_M) near++;
      carState(w, quarry, them);
      const gap = qcar && isWheelVehicle(qcar) ? quadGap(box(me.x, me.z, me.yaw, test.hw, test.hl, 0), box(them.x, them.z, them.yaw, qcar.spec.halfWidth, qcar.spec.halfLength, 0)) : circleGap(me, test.hw, test.hl, qx(), qz(), reg.move[qk]!.radius);
      close = gap < CATCH_M ? close + 1 : 0;
      if (catchAt < 0 && close >= CATCH_S * TICK_RATE) catchAt = w.world.tick - t0;
    } else if (fam === "getaway") {
      const p = pursuer!.me, d = Math.hypot(p.x - me.x, p.z - me.z);
      least = Math.min(least, d);
      close = quadGap(box(me.x, me.z, me.yaw, test.hw, test.hl, 0), box(p.x, p.z, p.yaw, pursuer!.hw, pursuer!.hl, 0)) < CATCH_M ? close + 1 : 0;
      if (caughtAt < 0 && close >= CATCH_S * TICK_RATE) caughtAt = w.world.tick - t0;
      if (t % TURN === 0) unseen = inSight(cw, p.x, p.z, me.x, me.z) ? 0 : unseen + TURN;
      if (awayAt < 0 && caughtAt < 0 && (d > AWAY_M || unseen >= AWAY_S * TICK_RATE)) [awayAt, awayBy] = [w.world.tick - t0, d > AWAY_M ? 1 : 2];
    } else if (fam === "park") {
      const sp = s.spot!, err = Math.hypot(me.x - sp.x, me.z - sp.z), head = Math.abs(wrap(me.yaw - sp.yaw)) * (180 / Math.PI);
      if (parkAt < 0 && me.speed < 0.2 && err <= PARK_M && head <= PARK_DEG) parkAt = w.world.tick - t0;
      doneFor = test.turn === "done" && me.speed < 0.2 ? doneFor + 1 : 0;
    } else if (fam === "creep") {
      clearance = Math.min(clearance, clearOf(w, test, others, built.solids));
    }
    if (opts.trace && t % 15 === 0) for (const d of driven) trace.push(`${(t / TICK_RATE).toFixed(1)} s ${d.c.role} at ${d.me.x.toFixed(1)} ${d.me.z.toFixed(1)} facing ${d.me.yaw.toFixed(2)} at ${d.me.speed.toFixed(1)}; ${d.turn} ${d.driver.moveX} ${d.driver.moveZ}${d.driver.handbrake ? " brake" : ""}; route ${d.driver.routes} next ${d.driver.next}/${d.driver.route?.x.length ?? 0}; goal ${d.goal.x.toFixed(0)} ${d.goal.z.toFixed(0)}, ${Math.hypot(d.me.x - d.goal.x, d.me.z - d.goal.z).toFixed(1)} m${quarry >= 0 ? `; quarry ${qx().toFixed(1)} ${qz().toFixed(1)}` : ""}${d.touching.size ? `; touching ${[...d.touching].join(",")}` : ""}${sight.what ? `; saw ${sight.what === BUILT ? "built" : "mover"}` : ""}`);
    // Each family ends when its intent is done.
    if (hasGoal && fam !== "park" && Math.hypot(me.x - s.goal.x, me.z - s.goal.z) < ARRIVE && me.speed < 1) {
      drive.ok = fam !== "creep" || test.side.contacts === 0;
      drive.at = w.world.tick - t0;
      t++;
      break;
    }
    if ((fam === "highway" && through >= 0) || (fam === "chase" && catchAt >= 0) || (fam === "getaway" && (awayAt >= 0 || caughtAt >= 0)) || (fam === "park" && (parkAt >= 0 || doneFor >= 2 * TICK_RATE))) {
      t++;
      break;
    }
  }
  drive.ticks = t;
  for (const d of driven) {
    d.side.mean = d.side.mean / Math.max(1, t);
    d.side.stopped /= TICK_RATE;
    d.side.backing /= TICK_RATE;
    d.side.routes = d.driver.routes;
    d.side.steerRate /= Math.max(1, t) / TICK_RATE;
    d.side.throttleRate /= Math.max(1, t) / TICK_RATE;
    d.side.left = Math.hypot(d.me.x - d.goal.x, d.me.z - d.goal.z);
    for (const k of ["top", "mean", "metres", "offRoad", "worst", "steerRate", "throttleRate", "left"] as const) d.side[k] = round(d.side[k], 100);
    d.side.micros = Math.round(d.side.micros);
    d.side.minds = d.watch.end();
  }
  const secs = (ticks: number) => (ticks >= 0 ? round(ticks / TICK_RATE, 100) : NaN);
  const me = test.me;
  switch (fam) {
    case "cruise": case "hurry":
      Object.assign(own, { leftM: round(leftM), twoM: round(twoM), leftShare: twoM > 0 ? round(leftM / twoM, 1000) : NaN, yieldGap: Number.isFinite(yieldGap) ? round(yieldGap, 100) : NaN, yieldSpeed: round(yieldSpeed) });
      break;
    case "highway": {
      const bound = s.finish!.length / top;
      drive.ok = through >= 0;
      drive.at = through;
      Object.assign(own, { length: s.finish!.length, bound: round(bound), seconds: secs(through), overBound: through >= 0 ? round(through / TICK_RATE / bound, 100) : NaN, mean: test.side.mean, top: test.side.top, passes, passed });
      break;
    }
    case "chase":
      drive.ok = catchAt >= 0;
      drive.at = catchAt;
      Object.assign(own, { catchAt: secs(catchAt), reachShare: round(near / Math.max(1, t), 1000), rams, least: round(least), body: s.others.some((o) => o.quarry && o.kind !== "car") ? 1 : 0 });
      break;
    case "getaway":
      drive.ok = awayAt >= 0;
      drive.at = awayAt;
      Object.assign(own, { awayAt: secs(awayAt), awayBy, caughtAt: secs(caughtAt), caught: caughtAt >= 0 ? 1 : 0, least: round(least), goals, carContacts: test.side.contacts, pursuerContacts: pursuer!.side.contacts });
      break;
    case "park": {
      const sp = s.spot!;
      drive.ok = parkAt >= 0;
      drive.at = parkAt;
      Object.assign(own, { placeErr: round(Math.hypot(me.x - sp.x, me.z - sp.z), 100), headErr: round(Math.abs(wrap(me.yaw - sp.yaw)) * (180 / Math.PI)), parkAt: secs(parkAt), back: sp.back ? 1 : 0 });
      break;
    }
    case "creep":
      Object.assign(own, { clearance: Number.isFinite(clearance) ? round(clearance, 100) : NaN, touched: test.side.contacts });
      break;
  }
  return done();
}

const round = (v: number, k = 10) => Math.round(v * k) / k;

/** Where the asphalt across a road through (x, z) is middled: across x (`acrossX`) or across z, scanned 0.25 m at a time. */
export function asphaltMiddle(cw: CastWorld, x: number, z: number, acrossX: boolean): number {
  const at = (d: number) => cw.ground(acrossX ? x + d : x, acrossX ? z : z + d) === GROUND_CLASS.ASPHALT;
  let lo = 0, hi = 0;
  while (lo > -30 && at(lo - 0.25)) lo -= 0.25;
  while (hi < 30 && at(hi + 0.25)) hi += 0.25;
  return (acrossX ? x : z) + (lo + hi) / 2;
}

/** The least gap from the car under test to anything: a body, another car, something built. */
function clearOf(w: Lab, d: Driven, others: readonly { e: number; car: boolean }[], solids: readonly Solid[]): number {
  const ents = w.world.ents, reg = w.world.reg, me = d.me, mine = box(me.x, me.z, me.yaw, d.hw, d.hl, 0), reach = d.hl + 6;
  let best = Infinity;
  const them: CarState = { x: 0, z: 0, yaw: 0, speed: 0 };
  for (const o of others) {
    const x = ents.x[o.e]!, z = ents.z[o.e]!;
    if (Math.hypot(x - me.x, z - me.z) > reach + 3) continue;
    if (o.car) {
      carState(w, o.e, them);
      const spec = reg.vehicle[ents.kind[o.e]!]!.spec;
      best = Math.min(best, quadGap(mine, box(them.x, them.z, them.yaw, spec.halfWidth, spec.halfLength, 0)));
    } else best = Math.min(best, circleGap(me, d.hw, d.hl, x, z, reg.move[ents.kind[o.e]!]!.radius));
  }
  for (const q of solids) if (Math.abs(q.x - me.x) < reach + q.h && Math.abs(q.z - me.z) < reach + q.h) best = Math.min(best, quadGap(mine, square(q)));
  return best;
}

/** A scripted car's keys: pure pursuit along its way, slowing for its corners, stopping where `wait` holds and at its end. */
function follow(car: CarState, c: Scripted, wait: boolean): { moveX: number; moveZ: number; handbrake: boolean } {
  const p = c.path, last = p.x.length - 1, look = Math.max(8, car.speed * 0.8);
  while (c.next < last && Math.hypot(p.x[c.next]! - car.x, p.z[c.next]! - car.z) < look) c.next++;
  const tx = p.x[c.next]!, tz = p.z[c.next]!, end = Math.hypot(p.x[last]! - car.x, p.z[last]! - car.z);
  const err = wrap(Math.atan2(tx - car.x, tz - car.z) - car.yaw);
  let want = Math.min(c.speed, c.next >= last ? end * 0.6 : c.speed);
  // The next sharp turn along its way: it slows to take it, braking at 4 m/s².
  let along = Math.hypot(tx - car.x, tz - car.z);
  for (let i = c.next; i < last && along < 60; i++) {
    const a = Math.atan2(p.x[i]! - (i > 0 ? p.x[i - 1]! : car.x), p.z[i]! - (i > 0 ? p.z[i - 1]! : car.z)), b = Math.atan2(p.x[i + 1]! - p.x[i]!, p.z[i + 1]! - p.z[i]!), turn = Math.abs(wrap(b - a));
    if (turn > 0.5) want = Math.min(want, (turn > 1.2 ? 6 : 9) + Math.sqrt(2 * 4 * Math.max(0, along - 4)));
    along += Math.hypot(p.x[i + 1]! - p.x[i]!, p.z[i + 1]! - p.z[i]!);
  }
  if (wait || (c.next >= last && end < 4)) want = 0;
  const throttle = Math.max(-1, Math.min(1, (want - car.speed) * 0.35));
  return { moveX: Math.round(-Math.max(-1, Math.min(1, err * 1.8)) * 127), moveZ: Math.round(throttle * 127), handbrake: want === 0 && car.speed < 0.5 };
}
