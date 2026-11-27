// The driving lab's scenes: a street as plain data, every measure drawn from its seed, built on a lab world (world.ts)
// and driven by Cast's driver (server/cast/drive.ts) as the stage drives it, its keys every third tick. A scene is laid
// out in its own frame, the car at the bottom facing +v, then turned a whole number of quarters about the map's middle,
// so streets stay square to the world. What a play counts is in `Drive`; drive-audit.ts prints them by family.

import { BUILT, Driver, inCone, sight, type CarState } from "../../server/cast/drive.ts";
import type { CastWorld } from "../../server/cast/world.ts";
import { GOAL_RUN, GOAL_WALK } from "../../server/behavior.ts";
import { ruinKind } from "../../content/ruins.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { Rng } from "../../shared/rng.ts";
import type { MapData, MapStatic } from "../../shared/world/mapfile.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { isWheelVehicle } from "../../shared/sim/vehicle.ts";
import { miamiSlice } from "../../tests/fixtures/cityslice.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { LEAVE } from "../../server/decide/decide.ts";
import type { Table } from "../../shared/decide/table.ts";
import { lab, stateHash, type Lab } from "./world.ts";

export const STREET_FAMILIES = ["straight", "corner", "sbend", "junction", "parkedPass", "parkedBlock", "oncoming", "slower", "creatureCrossing", "personCrossing", "standing", "deadEnd", "behind", "kerb", "offRoad", "miami"] as const;
export type StreetFamily = (typeof STREET_FAMILIES)[number];

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** A road with no walks beside it: buildings stand at its edge. */
  bare?: boolean;
}

/** Something in the way: a parked car, a car driven by the lab's own script, a creature or a person. */
export interface Other {
  kind: "parked" | "car" | "creature" | "person";
  /** Its species: a car's kind, a creature's or a person's. */
  species: string;
  x: number;
  z: number;
  yaw: number;
  /** A scripted car's way, or where a body walks to; none stands still. */
  path?: { x: number[]; z: number[] };
  /** A scripted car's metres a second; a body's pace is GOAL_RUN above 3, else GOAL_WALK. */
  speed?: number;
  /** It sets off once the car under test is this near (x, z); 0 at the start. */
  trigger?: number;
}

export interface StreetScene {
  family: StreetFamily;
  seed: number;
  map: "flat" | "miami";
  /** What differs between the scenes of a family, in words. */
  fact: string;
  /** Asphalt; paving (each road's walks are added); other ground: a lot of paving, gravel or bare ground. */
  roads: Rect[];
  lots: (Rect & { ground: number })[];
  /** Buildings fill every 4 m square near a road that touches no road, walk or lot; `blocks` are more, anywhere. */
  built: boolean;
  blocks: Rect[];
  /** Kerbs along each road's edge: walk pieces 15 cm high. */
  kerbs: boolean;
  start: { x: number; z: number; yaw: number };
  goal: { x: number; z: number };
  /** The car's cruising speed, metres a second (Cast's 9, or a police call's 14.4). */
  cruise: number;
  others: Other[];
  /** Corners the way turns at, to read the speed through each. */
  corners: { x: number; z: number }[];
  /** Seconds more than the oracle's way gives, for a scene that needs backing and turning. */
  spare: number;
}

/** The flat map's side, and the frame's middle on it. */
export const SIDE = 5 * CHUNK_SIZE;
const MID = SIDE / 2;
/** A walk's width beside a road; a building's square. */
const WALK = 2.4, TILE = 4;
/** Buildings stand this far from a road at most. */
const BUILT_M = 24;
/** Cast's cruising speed and a police call's. */
const CRUISE = 9, FAST = 14.4;

/** The scene of `family` and `seed`. */
export function streetScene(family: StreetFamily, seed: number): StreetScene {
  const rng = new Rng((seed * 2654435761 + STREET_FAMILIES.indexOf(family) * 40503 + 7) >>> 0);
  if (family === "miami") return miamiScene(seed, rng);
  const s = turned({ ...lay(family, rng), family, seed, map: "flat" }, rng.int(4));
  // A scene off the map's edge is the lab's fault, never the driver's.
  const on = (x: number, z: number, pad: number) => x >= pad && z >= pad && x <= SIDE - pad && z <= SIDE - pad;
  if (![s.start, s.goal, ...s.others].every((p) => on(p.x, p.z, 16)) || !s.roads.every((r) => on(r.x0, r.z0, 4) && on(r.x1, r.z1, 4))) throw new Error(`${family} ${seed} is off the map`);
  return s;
}

type Laid = Omit<StreetScene, "family" | "seed" | "map">;

const R = (u0: number, v0: number, u1: number, v1: number, bare = false): Rect => ({ x0: Math.min(u0, u1), z0: Math.min(v0, v1), x1: Math.max(u0, u1), z1: Math.max(v0, v1), ...(bare ? { bare } : {}) });
const pick = <T>(rng: Rng, list: readonly T[]): T => list[rng.int(list.length)]!;
const base = (): Omit<Laid, "fact" | "roads" | "start" | "goal"> => ({ lots: [], built: true, blocks: [], kerbs: false, cruise: CRUISE, others: [], corners: [], spare: 0 });
/** A heading in the frame: along +v is 0, along +u a quarter turn. */
const UP = 0, RIGHT = Math.PI / 2, DOWN = Math.PI, LEFT = -Math.PI / 2;
const line = (...p: [number, number][]) => ({ x: p.map((q) => q[0]), z: p.map((q) => q[1]) });

/** A family's scene in its frame: the car near the bottom facing +v; its lane is the right of the road (+u going +v). */
function lay(family: Exclude<StreetFamily, "miami">, rng: Rng): Laid {
  switch (family) {
    case "straight": {
      const w = pick(rng, [6, 8, 10, 12]), l = Math.round(rng.range(80, 200)), cruise = pick(rng, [CRUISE, FAST]);
      return { ...base(), fact: `${w} m wide, ${l} m, at ${cruise}`, cruise, roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12)], start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 } };
    }
    case "corner": case "kerb": {
      const kerb = family === "kerb", w = kerb ? pick(rng, [6, 7]) : 8, run = Math.round(rng.range(20, 120)), after = Math.round(rng.range(30, 80)), right = rng.int(2) === 1, cruise = pick(rng, [CRUISE, FAST]);
      const sign = right ? 1 : -1, v0 = -20;
      return { ...base(), kerbs: kerb, fact: `${right ? "right" : "left"} after ${run} m at ${cruise}${kerb ? `, ${w} m between kerbs` : ""}`, cruise,
        roads: [R(-w / 2, v0 - run - 10, w / 2, v0 + w / 2), R(0, v0 - w / 2, sign * (after + 10), v0 + w / 2)],
        start: { x: w / 4, z: v0 - run, yaw: UP }, goal: { x: sign * after, z: v0 - sign * (w / 4) }, corners: [{ x: 0, z: v0 }] };
    }
    case "sbend": {
      const w = pick(rng, [8, 10]), run = Math.round(rng.range(30, 90)), jog = Math.round(rng.range(12, 40)) * (rng.int(2) ? 1 : -1), after = Math.round(rng.range(30, 70)), cruise = pick(rng, [CRUISE, FAST]);
      const v0 = -40;
      return { ...base(), fact: `a jog of ${jog} m after ${run} m at ${cruise}`, cruise,
        roads: [R(-w / 2, v0 - run - 10, w / 2, v0 + w / 2), R(-w / 2 * Math.sign(jog), v0 - w / 2, jog + (w / 2) * Math.sign(jog), v0 + w / 2), R(jog - w / 2, v0 - w / 2, jog + w / 2, v0 + after + 10)],
        start: { x: w / 4, z: v0 - run, yaw: UP }, goal: { x: jog + w / 4, z: v0 + after }, corners: [{ x: 0, z: v0 }, { x: jog, z: v0 }] };
    }
    case "junction": {
      // A left turn across the far lane, with a car coming straight on through it half the time.
      const w = 8, run = Math.round(rng.range(30, 90)), after = Math.round(rng.range(30, 60)), traffic = rng.int(2) === 1, v0 = -20;
      const others: Other[] = [];
      if (traffic) {
        const speed = rng.range(6, 9), far = (run * speed) / CRUISE + rng.range(-8, 8);
        others.push({ kind: "car", species: "core:compact", x: -w / 4, z: v0 + Math.max(15, far), yaw: DOWN, path: line([-w / 4, v0 - run - 20]), speed });
      }
      return { ...base(), fact: traffic ? "a car coming through" : "clear", others,
        roads: [R(-w / 2, v0 - run - 30, w / 2, v0 + 100), R(-after - 10, v0 - w / 2, after + 10, v0 + w / 2)],
        start: { x: w / 4, z: v0 - run, yaw: UP }, goal: { x: -after, z: v0 + w / 4 }, corners: [{ x: 0, z: v0 }] };
    }
    case "parkedPass": {
      const w = pick(rng, [10, 12, 14]), l = Math.round(rng.range(100, 180)), at = rng.range(20, l - 40), kerbside = rng.int(2) === 1;
      const u = kerbside ? w / 2 - 1.2 : w / 4;
      return { ...base(), fact: `${w} m wide, parked ${kerbside ? "at the kerb" : "in the lane"}`,
        roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12)], start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 },
        others: [{ kind: "parked", species: "core:compact", x: u, z: -l / 2 + at, yaw: rng.int(2) ? UP : DOWN }] };
    }
    case "parkedBlock": {
      // A narrow street shut by a parked car, and a way round by the next street over.
      const w = 6, l = Math.round(rng.range(110, 160)), b = pick(rng, [40, 48, 56]) * (rng.int(2) ? 1 : -1), cut = rng.range(25, 45), shut = cut + rng.range(15, 35);
      const v0 = -l / 2;
      return { ...base(), fact: `shut ${Math.round(shut - cut)} m past the turn, ${Math.abs(b)} m round`,
        roads: [R(-w / 2, v0 - 12, w / 2, -v0 + 12, true), R(b - 4, v0 - 12, b + 4, -v0 + 12), R(0, v0 + cut - 4, b, v0 + cut + 4), R(0, -v0 - 14, b, -v0 - 6)],
        start: { x: w / 4, z: v0, yaw: UP }, goal: { x: w / 4, z: -v0 },
        others: [{ kind: "parked", species: "core:compact", x: 0.3, z: v0 + shut, yaw: RIGHT + rng.range(-0.3, 0.3) }] };
    }
    case "oncoming": {
      const w = pick(rng, [6.5, 7.5, 9]), l = Math.round(rng.range(100, 160)), speed = rng.range(6, 9);
      return { ...base(), fact: `${w} m wide, it comes at ${speed.toFixed(1)}`,
        roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12, true)], start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 },
        others: [{ kind: "car", species: "core:compact", x: -w / 4, z: l / 2 + 8, yaw: DOWN, path: line([-w / 4, -l / 2 - 8]), speed }] };
    }
    case "slower": {
      const w = 8, l = Math.round(rng.range(120, 200)), gap = rng.range(12, 30), speed = rng.range(3, 6);
      return { ...base(), fact: `a car ${gap.toFixed(0)} m ahead at ${speed.toFixed(1)}`,
        roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 40)], start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 },
        others: [{ kind: "car", species: "core:compact", x: w / 4, z: -l / 2 + gap, yaw: UP, path: line([w / 4, l / 2 + 34]), speed }] };
    }
    case "creatureCrossing": case "personCrossing": {
      const w = pick(rng, [8, 10]), l = 140, at = rng.range(40, 90), near = rng.range(15, 40), run = rng.int(2) === 1, from = rng.int(2) ? 1 : -1;
      const species = family === "personCrossing" ? "core:civilian" : pick(rng, ["core:dodo", "core:raptor", "core:parasaur", "core:trike"]);
      const v = -l / 2 + at;
      return { ...base(), fact: `${species.replace("core:", "")} ${run ? "runs" : "walks"} across at ${near.toFixed(0)} m`,
        roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12)], lots: [{ ...R(-w / 2 - 14, v - 6, w / 2 + 14, v + 6), ground: GROUND_CLASS.PAVING }],
        start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 },
        others: [{ kind: family === "personCrossing" ? "person" : "creature", species, x: from * (w / 2 + 6), z: v, yaw: from > 0 ? LEFT : RIGHT, path: line([-from * (w / 2 + 8), v]), speed: run ? 5 : 2, trigger: near }] };
    }
    case "standing": {
      const w = pick(rng, [8, 10, 12]), l = 140, at = rng.range(40, 100), species = pick(rng, ["core:trike", "core:stego", "core:parasaur", "core:dodo"]);
      return { ...base(), fact: `a ${species.replace("core:", "")} in the lane of a ${w} m street`,
        roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12)], start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 },
        others: [{ kind: "creature", species, x: w / 4, z: -l / 2 + at, yaw: rng.range(-Math.PI, Math.PI) }] };
    }
    case "deadEnd": {
      // In an alley facing its closed end; the way is back out onto the street and along it.
      const a = pick(rng, [5, 6, 8]), depth = Math.round(rng.range(16, 36)), w = 10, along = Math.round(rng.range(30, 60)) * (rng.int(2) ? 1 : -1), v0 = -40;
      return { ...base(), spare: 30, fact: `an alley ${a} m wide, ${depth} m deep`,
        roads: [R(-a / 2, v0, a / 2, v0 + depth, true), R(-80, v0 - w, 80, v0)],
        start: { x: 0, z: v0 + depth - rng.range(4, 8), yaw: UP }, goal: { x: along, z: v0 - w / 2 + (along > 0 ? -w / 4 : w / 4) }, corners: [{ x: 0, z: v0 - w / 2 }] };
    }
    case "behind": {
      const w = pick(rng, [6, 8, 12, 16]), back = Math.round(rng.range(20, 60));
      return { ...base(), spare: 20, fact: `${w} m wide, the goal ${back} m behind`,
        roads: [R(-w / 2, -back - 40, w / 2, 50, true)], start: { x: w / 4, z: 0, yaw: UP }, goal: { x: -w / 4, z: -back } };
    }
    case "offRoad": {
      const w = 8, l = 120, at = rng.range(30, 80), deep = rng.range(8, 16), ground = pick(rng, [GROUND_CLASS.PAVING, GROUND_CLASS.GRAVEL, GROUND_CLASS.GROUND]), side = rng.int(2) ? 1 : -1;
      const v = -l / 2 + at;
      return { ...base(), fact: `${deep.toFixed(0)} m into a lot of ${["ground", "asphalt", "paving", "gravel"][ground]}`,
        roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12)], lots: [{ ...R(side * (w / 2), v - 12, side * (w / 2 + WALK + 22), v + 12), ground }],
        start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: side * (w / 2 + WALK + deep), z: v } };
    }
  }
}

/** A scene laid in its frame, turned `k` quarters and set down about the map's middle. */
function turned(s: StreetScene, k: number): StreetScene {
  // The frame's +u is a car's right going +v: a car's right is (-cos, sin) of its heading in the world.
  const p = (u: number, v: number) => [[-u, v], [v, u], [u, -v], [-v, -u]][k]!;
  const at = (u: number, v: number) => {
    const [x, z] = p(u, v);
    return { x: MID + x!, z: MID + z! };
  };
  const rect = (r: Rect): Rect => {
    const a = at(r.x0, r.z0), b = at(r.x1, r.z1);
    return { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z), ...(r.bare ? { bare: true } : {}) };
  };
  const yaw = (a: number) => {
    const [x, z] = p(Math.sin(a), Math.cos(a));
    return Math.atan2(x!, z!);
  };
  return {
    ...s,
    roads: s.roads.map(rect),
    lots: s.lots.map((l) => ({ ...rect(l), ground: l.ground })),
    blocks: s.blocks.map(rect),
    start: { ...at(s.start.x, s.start.z), yaw: yaw(s.start.yaw) },
    goal: at(s.goal.x, s.goal.z),
    others: s.others.map((o) => {
      const path = o.path ? o.path.x.map((x, i) => at(x, o.path!.z[i]!)) : undefined;
      return { ...o, ...at(o.x, o.z), yaw: yaw(o.yaw), ...(path ? { path: { x: path.map((q) => q.x), z: path.map((q) => q.z) } } : {}) };
    }),
    corners: s.corners.map((c) => at(c.x, c.z)),
  };
}

// --- The Miami slice ---------------------------------------------------------------------------------------------------

/** The slice's colours that are asphalt (a street, a highway, a crossing, a lot) and paving (a walk, a plaza, a deck) (tools/mapworld/tint.ts). */
const ASPHALT_TINTS = new Set([84, 85, 86]), PAVING_TINTS = new Set([1, 231, 88, 89]);

let miamiMap: MapData | null = null;
/** The slice with ground classes read from its colours: it keeps only heights, colours and statics, and the map's own classes go by the same surfaces. */
export function miamiStreets(): MapData {
  if (miamiMap) return miamiMap;
  const m = miamiSlice().map, nx = m.dims.chunksX * (CHUNK_SIZE / 2) + 1, n = (nx - 1) / 2 + 1, ground = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const t = m.tint[Math.min(nx - 1, 2 * j) * nx + Math.min(nx - 1, 2 * i)]!;
    ground[j * n + i] = ASPHALT_TINTS.has(t) ? GROUND_CLASS.ASPHALT : PAVING_TINTS.has(t) ? GROUND_CLASS.PAVING : GROUND_CLASS.GROUND;
  }
  return (miamiMap = { ...m, ground });
}

let miamiWorld: Lab | null = null;
/** A lab world of the slice, kept for drawing its scenes' starts and goals. */
function miamiLab(): Lab {
  return (miamiWorld ??= lab(miamiStreets(), 1));
}

/** A drive across the slice: a start on asphalt facing along its road, a goal on asphalt 80 to 250 m off with a way to it. */
function miamiScene(seed: number, rng: Rng): StreetScene {
  const w = miamiLab().host.cast.cast.world, side = miamiSlice().map.dims.chunksX * CHUNK_SIZE;
  const road = (x: number, z: number) => w.ground(x, z) === GROUND_CLASS.ASPHALT && !w.blocked(x, z, 1.4);
  for (let tries = 0; tries < 200; tries++) {
    const x = rng.range(40, side - 40), z = rng.range(40, side - 40);
    if (!road(x, z)) continue;
    // Along the road: the heading with the longest run of asphalt, of sixteen.
    let yaw = 0, best = -1;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * 2 * Math.PI;
      let d = 0;
      while (d < 40 && road(x + Math.sin(a) * (d + 2), z + Math.cos(a) * (d + 2))) d += 2;
      if (d > best + 0.01 || (d === best && rng.int(2) === 0)) [best, yaw] = [d, a];
    }
    if (best < 10 || !fits(miamiLab(), x, z, yaw)) continue;
    const far = rng.range(80, 250), turn = rng.float() * 2 * Math.PI;
    const gx = x + Math.sin(turn) * far, gz = z + Math.cos(turn) * far;
    if (gx < 30 || gz < 30 || gx > side - 30 || gz > side - 30 || !road(gx, gz)) continue;
    return { family: "miami", seed, map: "miami", fact: `${Math.round(far)} m as the crow flies`, roads: [], lots: [], built: false, blocks: [], kerbs: false, start: { x, z, yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)) }, goal: { x: gx, z: gz }, cruise: CRUISE, others: [], corners: [], spare: 0 };
  }
  throw new Error(`no Miami scene for seed ${seed}`);
}

/** Whether a car stands at (x, z) facing `yaw` and a driver gets in at its door, on `w`; both are taken away again. */
function fits(w: Lab, x: number, z: number, yaw: number): boolean {
  const car = w.host.spawnVehicle("core:compact", x, z, 0, yaw);
  if (car < 0) return false;
  const body = seat(w, car);
  if (body >= 0) w.host.creatures.remove(body);
  w.host.creatures.remove(car);
  return body >= 0;
}

// --- Building ----------------------------------------------------------------------------------------------------------

const inside = (r: Rect, x: number, z: number, pad = 0) => x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
const overlaps = (r: Rect, x0: number, z0: number, x1: number, z1: number) => x0 < r.x1 - 0.01 && x1 > r.x0 + 0.01 && z0 < r.z1 - 0.01 && z1 > r.z0 + 0.01;
const walksOf = (r: Rect): Rect => (r.bare ? r : { x0: r.x0 - WALK, z0: r.z0 - WALK, x1: r.x1 + WALK, z1: r.z1 + WALK });

let feet: Float32Array | null = null;
/** How far under its place each kind's foot is, from a bare store. */
function footOf(kind: number): number {
  const reg = coreRegistry();
  feet ??= new StructureStore({ chunksX: 1, chunksZ: 1 }, reg.halfX, reg.halfY, reg.halfZ, null, reg.parts).low;
  return feet[kind]!;
}

/** The flat map of a scene: its ground classes, its buildings and its kerbs. */
export function streetMap(s: StreetScene): MapData {
  if (s.map === "miami") return miamiStreets();
  const reg = coreRegistry(), n = SIDE / TILE + 1, ground = new Uint8Array(n * n);
  const paint = (r: Rect, cls: number) => {
    // Cell k of the ground holds from 4k - 1 m to 4k + 3 m (Heightfield.groundClassAt): those whose middle is in the rect.
    for (let j = Math.max(0, Math.ceil((r.z0 - 1) / TILE)); j <= Math.min(n - 1, Math.floor((r.z1 - 1) / TILE)); j++) for (let i = Math.max(0, Math.ceil((r.x0 - 1) / TILE)); i <= Math.min(n - 1, Math.floor((r.x1 - 1) / TILE)); i++) ground[j * n + i] = cls;
  };
  for (const l of s.lots) paint(l, l.ground);
  for (const r of s.roads) paint(walksOf(r), GROUND_CLASS.PAVING);
  for (const r of s.roads) paint(r, GROUND_CLASS.ASPHALT);
  const statics: MapStatic[] = [];
  const put = (shape: "zcore" | "zwalk8", x: number, z: number, yaw: number) => {
    const kind = ruinKind(shape, "concrete"), k = reg.index.get(kind);
    if (k === undefined) throw new Error(`no ${kind}`);
    statics.push({ kind, x, y: -footOf(k), z, yaw: Math.round((yaw / (2 * Math.PI)) * 65536) & 0xffff });
  };
  const open = [...s.roads.map(walksOf), ...s.lots];
  if (s.built) {
    for (let z = TILE / 2; z < SIDE; z += TILE) for (let x = TILE / 2; x < SIDE; x += TILE) {
      const h = TILE / 2;
      if (open.some((r) => overlaps(r, x - h, z - h, x + h, z + h))) continue;
      if (!s.roads.some((r) => inside(r, x, z, BUILT_M))) continue;
      put("zcore", x, z, 0);
    }
  }
  for (const b of s.blocks) for (let z = b.z0 + TILE / 2; z < b.z1; z += TILE) for (let x = b.x0 + TILE / 2; x < b.x1; x += TILE) put("zcore", x, z, 0);
  if (s.kerbs) {
    // Each road's four edges, a walk piece every 8 m facing the road, where no other road is.
    for (const r of s.roads) {
      const edges: [number, number, number, number, number][] = [[r.x0, r.z0, r.x0, r.z1, -Math.PI / 2], [r.x1, r.z0, r.x1, r.z1, Math.PI / 2], [r.x0, r.z0, r.x1, r.z0, Math.PI], [r.x0, r.z1, r.x1, r.z1, 0]];
      for (const [ax, az, bx, bz, out] of edges) {
        const len = Math.hypot(bx - ax, bz - az);
        for (let d = 4; d <= len - 4 + 0.01; d += 8) {
          const x = ax + ((bx - ax) * d) / len, z = az + ((bz - az) * d) / len;
          // A walk piece's place is its middle, half its width from the kerb's face.
          const cx = x + Math.sin(out) * (WALK / 2), cz = z + Math.cos(out) * (WALK / 2);
          if (s.roads.some((o) => o !== r && inside(o, cx, cz, 0.2))) continue;
          put("zwalk8", cx, cz, out);
        }
      }
    }
  }
  return flatMap(SIDE / CHUNK_SIZE, { ground, statics });
}

// --- Playing -----------------------------------------------------------------------------------------------------------

/** What a drive counted. Ticks are the world's; speeds metres a second. */
export interface Drive {
  family: StreetFamily;
  seed: number;
  fact: string;
  /** Metres of the oracle's way, NaN where it found none (the scene is not played); the horizon in ticks. */
  way: number;
  horizon: number;
  /** Ticks to arrive (stopped within ARRIVE of the goal), or -1. */
  arrivedAt: number;
  /** Metres from the goal at the end. */
  left: number;
  /** Contacts begun: with something built, with a car, with a body; the speed at the worst. */
  contacts: number;
  walls: number;
  cars: number;
  bodies: number;
  worst: number;
  /** Each contact begun: its tick, what with, the car's speed and steer then, and whether it was backing. */
  hits: { t: number; what: "built" | "car" | "body"; speed: number; steer: number; back: boolean }[];
  /** Ticks at a standstill short of the goal, and ticks backing. */
  stopped: number;
  backing: number;
  /** Metres driven off asphalt. */
  offRoad: number;
  /** Routes the driver asked for. */
  routes: number;
  top: number;
  /** The least speed within CORNER_M of each corner; Infinity (null once written) where it never came that near. */
  corners: number[];
  /** The driver's own time: microseconds of its turns, all told, and how many. */
  micros: number;
  turns: number;
  /** Where every body is at the end, as one number: two plays of a scene end the same. */
  hash: number;
  /** Answers of the steering point for the car, and the candidates picked. */
  arcs: number;
  picks: number[];
}

/** Within this of its goal and nearly stopped, a car has arrived. */
export const ARRIVE = 3.5;
/** Ticks between a driver's turns, as the stage works its bodies (server/cast/stage.ts). */
export const TURN = 3;
/** Metres from a corner's middle within which the speed through it is read. */
const CORNER_M = 12;
/** How near something must come to the car's box to be a contact. */
const TOUCH = 0.1;

/** A car the lab drives itself: along its way at its speed, braking for the car under test in front of it. */
interface Scripted {
  e: number;
  path: { x: number[]; z: number[] };
  speed: number;
  next: number;
}

/** A body that sets off when the car comes near. */
interface Waiting {
  e: number;
  o: Other;
  gone: boolean;
}

export interface Played {
  drive: Drive;
  /** Twice a second: time, place, heading, speed, the turn and keys. */
  trace: string[];
}

/** How a play is driven: the lab's hooks for a policy under test. */
export interface PlayOptions {
  /** Keep a trace. */
  trace?: boolean;
  /** Makes the driver for the car (a fresh Driver unless given). */
  driver?: () => Driver;
  /** Who decides the steering point `drive.arc`: off (the plain driver), or its hand rule. */
  arc?: "off" | "rule";
  /** Sees each answer of the steering point for the car (`n` counts them from 0) and its mask, and returns the candidate to act on, or LEAVE. */
  force?: (n: number, pick: number, mask: Uint8Array) => number;
  /** Sees the table of each answer of the steering point for the car, as it was filled. */
  seen?: (n: number, table: Table) => void;
  /** Stops the play once this holds. */
  stop?: (tick: number) => boolean;
  /** Takes the steering point from the world Cast's drivers see, as a server without one. */
  unhook?: boolean;
}

/** The car's state as Cast's driver sees it. */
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

/** A body of `kind` at the driver's door of car `car`, seated at its wheel; the body, or -1. */
export function seat(w: Lab, car: number, kind = "core:civilian"): number {
  const h = w.host, reg = w.world.reg, ents = w.world.ents;
  const def = reg.vehicle[ents.kind[car]!], seatDef = def?.seats.find((q) => q.driver);
  if (!seatDef) return -1;
  const out = [0, 0, 0];
  h.urban.door(car, seatDef, reg.move[reg.index.get(kind)!]!.radius, out);
  // Where a kerb or a wall stands at the door, a little way about it.
  for (const [dx, dz] of [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]] as const) {
    const e = h.spawnCreature(kind, out[0]! + dx, out[2]! + dz, 1);
    if (e < 0) continue;
    if (h.urban.seatNpc(e, car) === 0) return e;
    h.creatures.remove(e);
  }
  return -1;
}

/** The oracle's way: metres of the shortest way a car fits along on a 2 m grid, round what stands still; NaN for none. */
export function oracleWay(w: CastWorld, s: StreetScene, still: readonly { x: number; z: number; r: number }[]): number {
  const cell = 2, pad = 60;
  const x0 = Math.max(0, Math.min(s.start.x, s.goal.x) - pad), z0 = Math.max(0, Math.min(s.start.z, s.goal.z) - pad);
  const cols = Math.ceil((Math.min(w.sizeX, Math.max(s.start.x, s.goal.x) + pad) - x0) / cell), rows = Math.ceil((Math.min(w.sizeZ, Math.max(s.start.z, s.goal.z) + pad) - z0) / cell);
  const free = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = x0 + (c + 0.5) * cell, z = z0 + (r + 0.5) * cell;
    free[r * cols + c] = w.ground(x, z) >= 0 && w.water(x, z) <= 0.3 && !w.blocked(x, z, 1) && !still.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 1) ? 1 : 0;
  }
  const at = (x: number, z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - z0) / cell))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((x - x0) / cell)));
  const start = at(s.start.x, s.start.z), goal = at(s.goal.x, s.goal.z);
  free[start] = free[goal] = 1;
  const dist = new Float64Array(cols * rows).fill(Infinity);
  dist[start] = 0;
  // Dijkstra with a plain scan of a bucketed frontier: the grid is small.
  const open = [start];
  while (open.length) {
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (dist[open[k]!]! < dist[open[bi]!]!) bi = k;
    const cur = open[bi]!;
    open[bi] = open[open.length - 1]!;
    open.pop();
    if (cur === goal) break;
    const c = cur % cols, r = Math.floor(cur / cols);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const nc = c + dx, nr = r + dz;
      if ((!dx && !dz) || nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const n = nr * cols + nc;
      if (!free[n] || (dx && dz && (!free[r * cols + nc] || !free[nr * cols + c]))) continue;
      const d = dist[cur]! + (dx && dz ? Math.SQRT2 : 1) * cell;
      if (d >= dist[n]!) continue;
      if (dist[n] === Infinity) open.push(n);
      dist[n] = d;
    }
  }
  return dist[goal] === Infinity ? NaN : dist[goal]!;
}

/** Seconds a scene is given: three times its way at 7 m/s, ten more, and its spare; never under 30. */
export function horizonOf(way: number, spare: number): number {
  return Math.max(30, Math.ceil(10 + (3 * way) / 7 + spare));
}

/** The four corners of a car's box, inflated by `pad`, as [x, z] pairs. */
function box(x: number, z: number, yaw: number, hw: number, hl: number, pad: number): number[] {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw), a = hl + pad, b = hw + pad;
  return [x + fx * a + rx * b, z + fz * a + rz * b, x + fx * a - rx * b, z + fz * a - rz * b, x - fx * a - rx * b, z - fz * a - rz * b, x - fx * a + rx * b, z - fz * a + rz * b];
}

/** Whether two convex quadrilaterals overlap (separating axes). */
function quadsMeet(a: number[], b: number[]): boolean {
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

/** Whether a circle at (x, z) of radius `r` meets a car's box inflated by `pad`. */
function circleMeets(car: CarState, hw: number, hl: number, pad: number, x: number, z: number, r: number): boolean {
  const dx = x - car.x, dz = z - car.z, fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
  const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
  const cx = Math.max(-hl, Math.min(hl, along)), cz = Math.max(-hw, Math.min(hw, across));
  return Math.hypot(along - cx, across - cz) < r + pad;
}

/** Plays a scene with Cast's driver: its counts, and a trace if asked for. */
export function play(s: StreetScene, opts: PlayOptions = {}): Played {
  const w = lab(streetMap(s), s.seed), h = w.host, ents = w.world.ents, reg = w.world.reg, mind = h.creatures.mind, cw = h.cast.cast.world;
  const trace: string[] = [];
  const drive: Drive = { family: s.family, seed: s.seed, fact: s.fact, way: NaN, horizon: 0, arrivedAt: -1, left: NaN, contacts: 0, walls: 0, cars: 0, bodies: 0, worst: 0, hits: [], stopped: 0, backing: 0, offRoad: 0, routes: 0, top: 0, corners: s.corners.map(() => Infinity), micros: 0, turns: 0, hash: 0, arcs: 0, picks: [] };
  const done = () => {
    drive.hash = stateHash(w.world);
    h.shutdown();
    return { drive, trace };
  };
  const car = h.spawnVehicle("core:compact", s.start.x, s.start.z, 0, s.start.yaw);
  const driverBody = car >= 0 ? seat(w, car) : -1;
  // What else is there: parked cars, the lab's own drivers, bodies that stand till the car comes near.
  const scripted: Scripted[] = [], seated: number[] = [driverBody], waiting: Waiting[] = [], still: { x: number; z: number; r: number }[] = [], people: number[] = [], others: { e: number; car: boolean }[] = [];
  let placed = car >= 0 && driverBody >= 0;
  for (const o of s.others) {
    if (o.kind === "parked" || o.kind === "car") {
      const e = h.spawnVehicle(o.species, o.x, o.z, 0, o.yaw);
      if (e < 0) {
        placed = false;
        continue;
      }
      if (o.kind === "car") seated.push(seat(w, e));
      others.push({ e, car: true });
      if (o.kind === "parked") still.push({ x: o.x, z: o.z, r: 2.2 });
      else scripted.push({ e, path: o.path!, speed: o.speed ?? CRUISE, next: 0 });
    } else {
      const e = h.spawnCreature(o.species, o.x, o.z, 1);
      if (e < 0) {
        placed = false;
        continue;
      }
      ents.yaw[e] = mind.look[e] = Math.round((o.yaw / (2 * Math.PI)) * 65536) & 0xffff;
      mind.stay(e, 1e9);
      others.push({ e, car: false });
      if (o.kind === "person") people.push(e);
      if (o.path) waiting.push({ e, o, gone: false });
      else still.push({ x: o.x, z: o.z, r: reg.move[ents.kind[e]!]!.radius });
    }
  }
  drive.way = oracleWay(cw, s, still);
  drive.horizon = horizonOf(drive.way, s.spare) * TICK_RATE;
  if (!placed || Number.isNaN(drive.way)) {
    drive.way = NaN;
    return done();
  }
  // Everyone in their seats before the clock starts.
  const ready = () => seated.every((e) => e >= 0 && h.urban.seatedNpc(e));
  for (let t = 0; t < 120 && !ready(); t++) w.tick();
  if (!ready()) {
    drive.way = NaN;
    return done();
  }
  const spec = reg.vehicle[ents.kind[car]!]!.spec, hw = spec.halfWidth, hl = spec.halfLength;
  h.decide.set(`drive.arc=${opts.arc ?? "off"}`);
  if (opts.unhook) delete cw.arc;
  const arcPoint = h.decide.points.findIndex((p) => p.name === "drive.arc");
  h.decide.force = (point, e, pick) => {
    if (point !== arcPoint || e !== car) return LEAVE;
    const table = h.decide.points[arcPoint]!.tables[0]!.table, n = drive.arcs++;
    opts.seen?.(n, table);
    const forced = opts.force ? opts.force(n, pick, table.mask) : LEAVE;
    drive.picks.push(forced >= 0 ? forced : pick);
    return forced;
  };
  const driver = opts.driver?.() ?? new Driver();
  const me: CarState = { x: 0, z: 0, yaw: 0, speed: 0 }, them: CarState = { x: 0, z: 0, yaw: 0, speed: 0 };
  const ahead = (c: CarState) => people.some((p) => inCone(c, ents.x[p]!, ents.z[p]!));
  const touching = new Set<number>();
  const pid = ents.pid[car]!, t0 = w.world.tick;
  let turn = "drive";
  for (let t = 0; t < drive.horizon; t++) {
    const tick = w.world.tick;
    carState(w, car, me);
    if ((pid + tick) % TURN === 0) {
      const from = performance.now();
      turn = driver.turn(cw, tick, me, s.goal.x, s.goal.z, ahead, s.cruise);
      drive.micros += (performance.now() - from) * 1000;
      drive.turns++;
      if (turn !== "none") h.urban.drive(car, driver.moveX, driver.moveZ, driver.handbrake ? 1 : 0);
    }
    for (const c of scripted) {
      carState(w, c.e, them);
      const k = follow(them, c, inCone(them, me.x, me.z) || inCone({ ...them, speed: them.speed + 4 }, me.x, me.z));
      h.urban.drive(c.e, k.moveX, k.moveZ, k.handbrake ? 1 : 0);
    }
    for (const b of waiting) {
      if (b.gone || Math.hypot(me.x - b.o.x, me.z - b.o.z) > (b.o.trigger ?? 0)) continue;
      b.gone = true;
      mind.goTo(b.e, b.o.path!.x[0]!, b.o.path!.z[0]!, (b.o.speed ?? 2) > 3 ? GOAL_RUN : GOAL_WALK);
    }
    w.tick();
    carState(w, car, me);
    const left = Math.hypot(me.x - s.goal.x, me.z - s.goal.z);
    drive.top = Math.max(drive.top, me.speed);
    if (me.speed < 0.3) drive.stopped++;
    if (ents.vx[car]! * Math.sin(me.yaw) + ents.vz[car]! * Math.cos(me.yaw) < -0.3) drive.backing++;
    if (cw.ground(me.x, me.z) !== GROUND_CLASS.ASPHALT) drive.offRoad += me.speed / TICK_RATE;
    for (let i = 0; i < s.corners.length; i++) if (Math.hypot(me.x - s.corners[i]!.x, me.z - s.corners[i]!.z) < CORNER_M) drive.corners[i] = Math.min(drive.corners[i]!, me.speed);
    // Contacts: something built along the box's edge, another car's box, a body's circle.
    const now = new Set<number>();
    const mine = box(me.x, me.z, me.yaw, hw, hl, TOUCH);
    for (let i = 0; i < 4; i++) {
      const ax = mine[i * 2]!, az = mine[i * 2 + 1]!, bx = mine[((i + 1) % 4) * 2]!, bz = mine[((i + 1) % 4) * 2 + 1]!, n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5);
      for (let k = 0; k < n; k++) if (cw.blocked(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, 0.05)) now.add(-1);
    }
    for (const o of others) {
      if (o.car) {
        carState(w, o.e, them);
        const ospec = reg.vehicle[ents.kind[o.e]!]!.spec;
        if (quadsMeet(mine, box(them.x, them.z, them.yaw, ospec.halfWidth, ospec.halfLength, 0))) now.add(o.e);
      } else if (circleMeets(me, hw, hl, TOUCH, ents.x[o.e]!, ents.z[o.e]!, reg.move[ents.kind[o.e]!]!.radius)) now.add(o.e);
    }
    const back = ents.vx[car]! * Math.sin(me.yaw) + ents.vz[car]! * Math.cos(me.yaw) < -0.3;
    for (const k of now) {
      if (touching.has(k)) continue;
      drive.contacts++;
      const what = k === -1 ? "built" : others.find((o) => o.e === k)?.car ? "car" : "body";
      if (what === "built") drive.walls++;
      else if (what === "car") drive.cars++;
      else drive.bodies++;
      drive.worst = Math.max(drive.worst, me.speed);
      drive.hits.push({ t, what, speed: Math.round(me.speed * 10) / 10, steer: driver.moveX, back });
    }
    touching.clear();
    for (const k of now) touching.add(k);
    if (opts.trace && t % 15 === 0) trace.push(`${(t / TICK_RATE).toFixed(1)} s at ${me.x.toFixed(1)} ${me.z.toFixed(1)} facing ${me.yaw.toFixed(2)} at ${me.speed.toFixed(1)}; ${turn} ${driver.moveX} ${driver.moveZ}${driver.handbrake ? " brake" : ""}; route ${driver.routes} next ${driver.next}/${driver.route?.x.length ?? 0}; ${left.toFixed(1)} m left${sight.what ? `; saw ${sight.what === BUILT ? "built" : "mover"} at ${sight.x.toFixed(1)} ${sight.z.toFixed(1)}, ${sight.speed.toFixed(1)}` : ""}${now.size ? `; touching ${[...now].join(",")}` : ""}`);
    if (left < ARRIVE && me.speed < 1) {
      drive.arrivedAt = w.world.tick - t0;
      break;
    }
    if (opts.stop?.(t)) break;
  }
  drive.left = Math.hypot(me.x - s.goal.x, me.z - s.goal.z);
  drive.routes = driver.routes;
  return done();
}

/** A scripted car's keys: pure pursuit along its way at its speed, stopping where `wait` holds and at its end. */
function follow(car: CarState, c: Scripted, wait: boolean): { moveX: number; moveZ: number; handbrake: boolean } {
  const last = c.path.x.length - 1;
  while (c.next < last && Math.hypot(c.path.x[c.next]! - car.x, c.path.z[c.next]! - car.z) < 8) c.next++;
  const tx = c.path.x[c.next]!, tz = c.path.z[c.next]!, end = Math.hypot(c.path.x[last]! - car.x, c.path.z[last]! - car.z);
  const err = Math.atan2(Math.sin(Math.atan2(tx - car.x, tz - car.z) - car.yaw), Math.cos(Math.atan2(tx - car.x, tz - car.z) - car.yaw));
  const want = wait || (c.next >= last && end < 4) ? 0 : Math.min(c.speed, c.next >= last ? end * 0.6 : c.speed);
  const throttle = Math.max(-1, Math.min(1, (want - car.speed) * 0.35));
  return { moveX: Math.round(-Math.max(-1, Math.min(1, err * 1.8)) * 127), moveZ: Math.round(throttle * 127), handbrake: want === 0 && car.speed < 0.5 };
}
