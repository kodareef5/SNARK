// The driving lab's scenes: a street as plain data, every measure drawn from its seed, built on a lab world (world.ts)
// and driven by Cast's driver (server/cast/drive.ts) as the stage drives it, its keys every third tick. A scene is laid
// out in its own frame, the car at the bottom facing +v, then turned a whole number of quarters about the map's middle,
// so streets stay square to the world. What a play counts is in `Drive`; drive-audit.ts prints them by family.

import type { Style } from "../../server/cast/style.ts";
import { BUILT, Driver, inCone, sight, type CarState } from "../../server/cast/drive.ts";
import type { CastWorld } from "../../server/cast/world.ts";
import { GOAL_RUN, GOAL_WALK } from "../../server/behavior.ts";
import { ruinKind } from "../../content/ruins.ts";
import { CHUNK_SIZE, TICK_RATE } from "../../shared/coords.ts";
import { Rng } from "../../shared/rng.ts";
import type { MapData, MapStatic } from "../../shared/world/mapfile.ts";
import { StructureStore } from "../../shared/world/structures.ts";
import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { TERRAIN_CELL } from "../../shared/world/heightfield.ts";
import { isWheelVehicle } from "../../shared/sim/vehicle.ts";
import { miamiSlice } from "../../tests/fixtures/cityslice.ts";
import { flatMap } from "../../tests/fixtures/map.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { LEAVE } from "../../server/decide/decide.ts";
import type { Table } from "../../shared/decide/table.ts";
import { createHost } from "../../server/host.ts";
import { Rules } from "../../server/settings/rules.ts";
import { writeMap } from "../../shared/world/mapfile.ts";
import { StaticVehicleWorld } from "../../shared/world/vehicle.ts";
import type { VehicleSpec } from "../../shared/sim/vehicle.ts";
import { plainRules } from "../../tests/fixtures/net.ts";
import { corePack } from "../../tests/fixtures/pack.ts";
import { lab, stateHash, type Lab } from "./world.ts";

export const STREET_FAMILIES = ["straight", "corner", "sbend", "junction", "parkedPass", "parkedBlock", "oncoming", "slower", "creatureCrossing", "personCrossing", "standing", "deadEnd", "behind", "kerb", "offRoad", "miami"] as const;
export type StreetFamily = (typeof STREET_FAMILIES)[number];
/** The families of ground and grip (surfaceScene), kept apart so the street families draw as they did. */
export const SURFACE_FAMILIES = ["surfStraight", "surfCorner", "surfSbend", "surfStop", "gripStraight", "gripCorner", "gripSbend", "gripStop", "pairs", "midCorner", "verge", "footCorner", "climb", "brow", "asphaltOnSand", "mudOnCorner", "gravelPieces"] as const;
export type SurfaceFamily = (typeof SURFACE_FAMILIES)[number];
/** The encounter (encounterScene): the way ahead shut, people behind and beside, one stepping in behind as the car backs. */
export const ENCOUNTER_FAMILIES = ["encounter"] as const;
export type EncounterFamily = (typeof ENCOUNTER_FAMILIES)[number];
export const ENCOUNTER_SHAPES = ["bay", "lane", "street"] as const;
export type LabFamily = StreetFamily | SurfaceFamily | EncounterFamily;
export const isSurfaceFamily = (f: string): f is SurfaceFamily => (SURFACE_FAMILIES as readonly string[]).includes(f);
export const isEncounterFamily = (f: string): f is EncounterFamily => (ENCOUNTER_FAMILIES as readonly string[]).includes(f);
/** The kinds Cast drives (content/cast/scenes.ts); a surface family's scene draws one. */
export const CAR_KINDS = ["core:compact", "core:fastback", "core:taxi", "core:panel_van", "core:patrol_sedan", "core:patrol_jeep", "core:muscle_car", "core:berlinetta"] as const;
/** The ground's classes by name, in GROUND_CLASS's order. */
export const CLASS_NAMES = ["ground", "asphalt", "paving", "gravel", "sand", "mud"] as const;

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** A road with no walks beside it: buildings stand at its edge. */
  bare?: boolean;
  /** A road's ground class; asphalt where not given. */
  ground?: number;
}

/** A way a pair's car may take: entering `rect` takes it, and buildings across `shut` wall it off. */
export interface Way {
  name: string;
  rect: Rect;
  shut: Rect;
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
  /** Once the car first backs faster than 0.3 m/s, it walks to `back` metres behind the car's rear, stands `pause` seconds, and walks back. */
  steps?: { back: number; pause: number };
}

export interface StreetScene {
  family: LabFamily;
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
  // The rest only a surface family gives.
  /** The car's kind; a compact where not given. */
  kind?: string;
  /** What the scene's road is to a wheel, in words, and the server's settings it is played under (none: as shipped). */
  surface?: string;
  setting?: string;
  grips?: Record<string, number>;
  /** Ways a pair's car may take, and the pair: its number, its side (0 or 1) and the fact changed between them. */
  ways?: Way[];
  pair?: { id: number; side: number; fact: string };
  /** Road pieces of 3 by 3 m laid on the ground after the world is made, at their middles. */
  pieces?: { kind: string; x: number; z: number }[];
  /** The ground's height in metres along one axis, between the points given; flat beyond them. */
  hill?: { axis: "x" | "z"; at: number[]; h: number[] };
  /** The heading the goal is driven to, for a scene that stops there: overshoot is read along it. */
  stop?: number;
  /** An encounter's shape, of ENCOUNTER_SHAPES. */
  shape?: string;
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
export function streetScene(family: LabFamily, seed: number): StreetScene {
  if (isSurfaceFamily(family)) return onMap(surfaceScene(family, seed));
  if (isEncounterFamily(family)) return onMap(encounterScene(seed));
  const rng = new Rng((seed * 2654435761 + STREET_FAMILIES.indexOf(family) * 40503 + 7) >>> 0);
  if (family === "miami") return miamiScene(seed, rng);
  return onMap(turned({ ...lay(family, rng), family, seed, map: "flat" }, rng.int(4)));
}

/** The scene, or an error where it runs off the map's edge: that is the lab's fault, never the driver's. */
function onMap(s: StreetScene): StreetScene {
  const on = (x: number, z: number, pad: number) => x >= pad && z >= pad && x <= SIDE - pad && z <= SIDE - pad;
  if (![s.start, s.goal, ...s.others].every((p) => on(p.x, p.z, 16)) || !s.roads.every((r) => on(r.x0, r.z0, 4) && on(r.x1, r.z1, 4))) throw new Error(`${s.family} ${s.seed} is off the map`);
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
    return { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z), ...(r.bare ? { bare: true } : {}), ...(r.ground !== undefined ? { ground: r.ground } : {}) };
  };
  const yaw = (a: number) => {
    const [x, z] = p(Math.sin(a), Math.cos(a));
    return Math.atan2(x!, z!);
  };
  // What only surface families have is turned where they have it, so the street families' scenes keep their keys.
  const more: Partial<StreetScene> = {};
  if (s.ways) more.ways = s.ways.map((w) => ({ name: w.name, rect: rect(w.rect), shut: rect(w.shut) }));
  if (s.pieces) more.pieces = s.pieces.map((q) => ({ kind: q.kind, ...at(q.x, q.z) }));
  if (s.stop !== undefined) more.stop = yaw(s.stop);
  if (s.hill) {
    // A hill laid along the frame's v runs along whichever world axis v turns to, perhaps the other way.
    const a = at(0, 0), b = at(0, 1), axis = a.x !== b.x ? "x" : "z", sign = axis === "x" ? b.x - a.x : b.z - a.z;
    const pts = s.hill.at.map((v, i) => [(axis === "x" ? a.x : a.z) + sign * v, s.hill!.h[i]!] as const);
    if (sign < 0) pts.reverse();
    more.hill = { axis, at: pts.map((q) => q[0]), h: pts.map((q) => q[1]) };
  }
  return {
    ...s,
    ...more,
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

// --- Ground and grip ---------------------------------------------------------------------------------------------------

/** The settings a grip family's world is made under, as a server sets them: asphalt slips and mud holds. */
export const MOVED_GRIPS: Record<string, number> = { SurfaceGripAsphalt: 1.8, SurfaceGripMud: 7 };
/** The settings a setting pair's second side is played under. */
const HELD_GRIPS: Record<string, number> = { SurfaceGripMud: 7, SurfaceGripSand: 7 };
const settingOf = (grips: Record<string, number>) => Object.entries(grips).map(([k, v]) => `${k.replace("SurfaceGrip", "").toLowerCase()} ${v}`).join(", ");
/** A piece's side: road pieces are 3 by 3 m. */
const PIECE = 3;
const G = GROUND_CLASS;

/** The scene of a surface family: drawn from its seed, or from its pair's number for a pair, by a stream of its own. */
function surfaceScene(family: SurfaceFamily, seed: number): StreetScene {
  const id = family === "pairs" ? Math.ceil(seed / 2) : seed;
  const rng = new Rng((id * 2654435761 + (SURFACE_FAMILIES.indexOf(family) + 64) * 40503 + 11) >>> 0);
  const laid = laySurface(family, seed, rng);
  const kind = pick(rng, CAR_KINDS);
  return turned({ ...laid, family, seed, map: "flat", kind, surface: laid.surface ?? "asphalt", setting: laid.setting ?? "default" }, rng.int(4));
}

const ground = (r: Rect, cls: number): Rect => ({ ...r, ground: cls });

/** 3 m pieces of `kind` covering a rect in the frame, the rect's middle a piece's middle. */
function tiles(kind: string, r: Rect): { kind: string; x: number; z: number }[] {
  const nu = Math.ceil((r.x1 - r.x0) / PIECE - 0.01), nv = Math.ceil((r.z1 - r.z0) / PIECE - 0.01), out: { kind: string; x: number; z: number }[] = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) out.push({ kind, x: (r.x0 + r.x1) / 2 + (i - (nu - 1) / 2) * PIECE, z: (r.z0 + r.z1) / 2 + (j - (nv - 1) / 2) * PIECE });
  return out;
}

/** What or who stands a few metres past a stop: a wall across the road and its walks, or a car parked in the lane. */
function pastStop(rng: Rng, w: number, v: number): { blocks: Rect[]; others: Other[]; words: string } {
  const gap = rng.range(3, 8);
  if (rng.int(2)) return { blocks: [R(-w / 2 - WALK, v + gap, w / 2 + WALK, v + gap + TILE)], others: [], words: `a wall ${gap.toFixed(1)} m past` };
  return { blocks: [], others: [{ kind: "parked", species: "core:compact", x: w / 4, z: v + gap + 2.2, yaw: rng.int(2) ? UP : DOWN }], words: `a parked car ${gap.toFixed(1)} m past` };
}

/** A straight, a corner, an S-bend or a stop at a point, its roads of class `cls`. */
function plainOn(form: "straight" | "corner" | "sbend" | "stop", rng: Rng, cls: number): Laid {
  if (form !== "stop") {
    const l = lay(form, rng);
    return { ...l, roads: l.roads.map((r) => ground(r, cls)) };
  }
  const w = pick(rng, [6, 8, 10]), l = Math.round(rng.range(60, 160)), cruise = pick(rng, [CRUISE, FAST]), v = l / 2, past = pastStop(rng, w, v);
  return { ...base(), fact: `${w} m wide, ${l} m at ${cruise}, ${past.words}`, cruise, blocks: past.blocks, others: past.others,
    roads: [ground(R(-w / 2, -l / 2 - 12, w / 2, v + 20), cls)], start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: v }, stop: UP };
}

type SurfaceLaid = Laid & Pick<StreetScene, "surface" | "setting">;

/** A surface family's scene in its frame, as lay() draws a street family's. */
function laySurface(family: SurfaceFamily, seed: number, rng: Rng): SurfaceLaid {
  switch (family) {
    case "surfStraight": case "surfCorner": case "surfSbend": case "surfStop": {
      // The six classes in turn by seed.
      const cls = seed % 6, l = plainOn(family === "surfStraight" ? "straight" : family === "surfCorner" ? "corner" : family === "surfSbend" ? "sbend" : "stop", rng, cls);
      return { ...l, fact: `${CLASS_NAMES[cls]}: ${l.fact}`, surface: CLASS_NAMES[cls] };
    }
    case "gripStraight": case "gripCorner": case "gripSbend": case "gripStop": {
      const cls = seed % 2 ? G.ASPHALT : G.MUD, l = plainOn(family === "gripStraight" ? "straight" : family === "gripCorner" ? "corner" : family === "gripSbend" ? "sbend" : "stop", rng, cls);
      return { ...l, fact: `${CLASS_NAMES[cls]} at ${settingOf(MOVED_GRIPS)}: ${l.fact}`, surface: CLASS_NAMES[cls], setting: settingOf(MOVED_GRIPS), grips: MOVED_GRIPS };
    }
    case "pairs": {
      // Two ways up to the goal on the street above, each turning twice: a soft strip, and asphalt 2e m longer.
      const n = Math.ceil(seed / 2), side = (seed + 1) % 2, fact = ["detour", "surface", "setting"][n % 3]!, w = 8;
      const up = Math.round(rng.range(60, 90)), soft = pick(rng, [G.MUD, G.SAND]), cruise = pick(rng, [CRUISE, FAST]);
      const short = Math.round(rng.range(0, 2)), long = Math.round(rng.range(30, 50)), mid = Math.round(rng.range(10, 24)), most = Math.round(rng.range(24, 30));
      // The asphalt street stands far enough along for the longest e of the pair, with 12 m of buildings at least between.
      const e = fact === "detour" ? (side ? long : short) : mid, l = (fact === "detour" ? long : mid) + most, g = l - e;
      const strip = fact === "surface" ? (side ? G.PAVING : G.MUD) : soft;
      const grips = fact === "setting" && side ? HELD_GRIPS : undefined;
      // The strip is as wide as the street with its walks, so both ways open alike.
      const lot = R(-6, w / 2, 6, up - w / 2), rise = R(l - w / 2, w / 2, l + w / 2, up - w / 2);
      const ways: Way[] = [
        { name: "short", rect: lot, shut: R(-10, up / 2 - 2, 10, up / 2 + 2) },
        { name: "long", rect: rise, shut: R(l - w / 2 - WALK - 4, up / 2 - 2, l + w / 2 + WALK + 4, up / 2 + 2) },
      ];
      return { ...base(), fact: `${fact}: ${CLASS_NAMES[strip]} up ${up - w} m, or asphalt ${2 * e} m longer${grips ? ` at ${settingOf(grips)}` : ""}, at ${cruise}`, cruise,
        roads: [R(-30, -w / 2, l + 14, w / 2), R(-14, up - w / 2, l + 14, up + w / 2), rise], lots: [{ ...lot, ground: strip }],
        start: { x: -18, z: -w / 4, yaw: RIGHT }, goal: { x: g, z: up }, ways, pair: { id: n, side, fact },
        surface: `${CLASS_NAMES[strip]} strip`, ...(grips ? { setting: settingOf(grips), grips } : {}) };
    }
    case "midCorner": {
      // The ground changes at the corner's middle, or a few metres past it.
      const w = 8, run = Math.round(rng.range(30, 100)), after = Math.round(rng.range(30, 80)), right = rng.int(2) === 1, cruise = pick(rng, [CRUISE, FAST]);
      const cls = pick(rng, [G.GRAVEL, G.SAND, G.MUD]), apex = rng.int(2) === 1, from = apex ? 0 : w / 2 + Math.round(rng.range(4, 14)), sign = right ? 1 : -1, v0 = -20;
      const changed = apex ? R(-sign * (w / 2), v0 - w / 2, sign * (after + 10), v0 + w / 2) : R(sign * from, v0 - w / 2, sign * (after + 10), v0 + w / 2);
      return { ...base(), fact: `${right ? "right" : "left"} after ${run} m at ${cruise}, ${CLASS_NAMES[cls]} ${apex ? "from the apex" : `${from - w / 2} m past the corner`}`, cruise,
        roads: [R(-w / 2, v0 - run - 10, w / 2, v0 + w / 2), R(0, v0 - w / 2, sign * (after + 10), v0 + w / 2), ground(changed, cls)],
        start: { x: w / 4, z: v0 - run, yaw: UP }, goal: { x: sign * after, z: v0 - sign * (w / 4) }, corners: [{ x: 0, z: v0 }], surface: `asphalt>${CLASS_NAMES[cls]}` };
    }
    case "verge": {
      // A narrow street with no walks, a verge of loose ground beside it, and a parked or slower car to get by.
      const w = pick(rng, [6, 7]), l = Math.round(rng.range(120, 180)), cls = pick(rng, [G.SAND, G.GRAVEL]), sides = pick(rng, ["right", "left", "both"] as const), slower = rng.int(2) === 1;
      const lots = [...(sides !== "left" ? [{ ...R(w / 2, -l / 2 - 12, w / 2 + 4, l / 2 + 40), ground: cls }] : []), ...(sides !== "right" ? [{ ...R(-w / 2 - 4, -l / 2 - 12, -w / 2, l / 2 + 40), ground: cls }] : [])];
      const at = rng.range(30, l - 50), gap = rng.range(15, 30), speed = rng.range(3, 5);
      const others: Other[] = slower ? [{ kind: "car", species: "core:compact", x: w / 4, z: -l / 2 + gap, yaw: UP, path: line([w / 4, l / 2 + 34]), speed }]
        : [{ kind: "parked", species: "core:compact", x: w / 2 - 1.1, z: -l / 2 + at, yaw: rng.int(2) ? UP : DOWN }];
      return { ...base(), fact: `${w} m wide, ${CLASS_NAMES[cls]} verge ${sides === "both" ? "on both sides" : `on the ${sides}`}, ${slower ? `a car ${gap.toFixed(0)} m ahead at ${speed.toFixed(1)}` : "parked at the kerb"}`,
        roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 40, true)], lots, others, start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 }, surface: `${CLASS_NAMES[cls]} verge` };
    }
    case "footCorner": {
      const w = 8, run = Math.round(rng.range(40, 110)), after = Math.round(rng.range(30, 70)), right = rng.int(2) === 1, cruise = pick(rng, [CRUISE, FAST]), g = rng.range(0.1, 0.3), foot = Math.round(rng.range(0, 10));
      const sign = right ? 1 : -1, v0 = -20, vf = v0 - w / 2 - foot, high = v0 - run - 30;
      return { ...base(), fact: `down ${Math.round(g * 100)}% to ${foot} m short of a ${right ? "right" : "left"}, ${run} m at ${cruise}`, cruise,
        roads: [R(-w / 2, v0 - run - 10, w / 2, v0 + w / 2), R(0, v0 - w / 2, sign * (after + 10), v0 + w / 2)], hill: { axis: "z", at: [high, vf], h: [g * (vf - high), 0] },
        start: { x: w / 4, z: v0 - run, yaw: UP }, goal: { x: sign * after, z: v0 - sign * (w / 4) }, corners: [{ x: 0, z: v0 }] };
    }
    case "climb": {
      const w = pick(rng, [8, 10]), flat = Math.round(rng.range(20, 40)), c = Math.round(rng.range(40, 90)), g = rng.range(0.1, 0.3), top = Math.round(rng.range(20, 50)), cruise = pick(rng, [CRUISE, FAST]);
      const l = flat + c + top, v1 = -l / 2 + flat;
      return { ...base(), fact: `up ${Math.round(g * 100)}% for ${c} m, ${top} m on at ${cruise}`, cruise, hill: { axis: "z", at: [v1, v1 + c], h: [0, g * c] },
        roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12)], start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 } };
    }
    case "brow": {
      // Up to a crest at v = 0, then level or down, and soon a stop or a corner.
      const w = 8, c = Math.round(rng.range(30, 60)), g = rng.range(0.1, 0.3), down = rng.int(2) ? rng.range(0.05, 0.15) : 0, cruise = pick(rng, [CRUISE, FAST]), corner = rng.int(2) === 1;
      const hill = { axis: "z" as const, at: [-c, 0, 80], h: [0, g * c, g * c - down * 80] }, start = { x: w / 4, z: -c - 30, yaw: UP };
      const climb = `up ${Math.round(g * 100)}% for ${c} m, ${down ? `down ${Math.round(down * 100)}%` : "level"} past the crest`;
      if (corner) {
        const vt = Math.round(rng.range(15, 30)), after = Math.round(rng.range(30, 60)), sign = rng.int(2) ? 1 : -1;
        return { ...base(), fact: `${climb}, a ${sign > 0 ? "right" : "left"} ${vt} m on at ${cruise}`, cruise, hill, start,
          roads: [R(-w / 2, -c - 42, w / 2, vt + w / 2), R(0, vt - w / 2, sign * (after + 10), vt + w / 2)], goal: { x: sign * after, z: vt - sign * (w / 4) }, corners: [{ x: 0, z: vt }] };
      }
      const v = Math.round(rng.range(10, 25)), past = pastStop(rng, w, v);
      return { ...base(), fact: `${climb}, a stop ${v} m on, ${past.words}, at ${cruise}`, cruise, hill, start, blocks: past.blocks, others: past.others,
        roads: [R(-w / 2, -c - 42, w / 2, v + 20)], goal: { x: w / 4, z: v }, stop: UP };
    }
    case "asphaltOnSand": {
      // The ground's class says sand; the pieces over all of the road say asphalt to the wheel.
      const corner = rng.int(2) === 1, w = 9;
      if (!corner) {
        const l = Math.round(rng.range(80, 180)), cruise = pick(rng, [CRUISE, FAST]), road = R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12);
        return { ...base(), fact: `a straight of ${l} m at ${cruise}`, cruise, roads: [ground(road, G.SAND)], pieces: tiles("core:road_asphalt", road),
          start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 }, surface: "asphalt pieces on sand" };
      }
      const run = Math.round(rng.range(20, 100)), after = Math.round(rng.range(30, 70)), sign = rng.int(2) ? 1 : -1, cruise = pick(rng, [CRUISE, FAST]), v0 = -20;
      const a = R(-w / 2, v0 - run - 10, w / 2, v0 + w / 2), b = R(sign * (w / 2), v0 - w / 2, sign * (after + 10), v0 + w / 2);
      return { ...base(), fact: `a ${sign > 0 ? "right" : "left"} after ${run} m at ${cruise}`, cruise, roads: [ground(a, G.SAND), ground(b, G.SAND)], pieces: [...tiles("core:road_asphalt", a), ...tiles("core:road_asphalt", b)],
        start: { x: w / 4, z: v0 - run, yaw: UP }, goal: { x: sign * after, z: v0 - sign * (w / 4) }, corners: [{ x: 0, z: v0 }], surface: "asphalt pieces on sand" };
    }
    case "mudOnCorner": {
      // An asphalt corner, and a square of mud pieces across it that the ground's class does not show.
      const w = 8, run = Math.round(rng.range(30, 100)), after = Math.round(rng.range(30, 70)), sign = rng.int(2) ? 1 : -1, cruise = pick(rng, [CRUISE, FAST]), v0 = -20;
      const n = pick(rng, [3, 4]), du = sign * Math.round(rng.range(0, 3)), dv = -Math.round(rng.range(0, 6)), h = (n * PIECE) / 2;
      return { ...base(), fact: `a ${sign > 0 ? "right" : "left"} after ${run} m at ${cruise}, ${n * PIECE} m of mud ${-dv} m before its middle`, cruise,
        roads: [R(-w / 2, v0 - run - 10, w / 2, v0 + w / 2), R(0, v0 - w / 2, sign * (after + 10), v0 + w / 2)], pieces: tiles("core:road_mud", R(du - h, v0 + dv - h, du + h, v0 + dv + h)),
        start: { x: w / 4, z: v0 - run, yaw: UP }, goal: { x: sign * after, z: v0 - sign * (w / 4) }, corners: [{ x: 0, z: v0 }], surface: "mud pieces on asphalt" };
    }
    case "gravelPieces": {
      // Gravel pieces across an asphalt road: a stretch of a straight, or through a corner from before it.
      const corner = rng.int(2) === 1, w = 8, cruise = pick(rng, [CRUISE, FAST]);
      if (!corner) {
        const l = Math.round(rng.range(100, 180)), len = Math.round(rng.range(3, 10)) * PIECE, at = rng.range(30, l - 30 - len);
        return { ...base(), fact: `${len} m of gravel ${Math.round(at)} m along a straight of ${l} m at ${cruise}`, cruise, roads: [R(-w / 2, -l / 2 - 12, w / 2, l / 2 + 12)],
          pieces: tiles("core:road_gravel", R(-w / 2, -l / 2 + at, w / 2, -l / 2 + at + len)), start: { x: w / 4, z: -l / 2, yaw: UP }, goal: { x: w / 4, z: l / 2 }, surface: "gravel pieces on asphalt" };
      }
      const run = Math.round(rng.range(40, 100)), after = Math.round(rng.range(30, 70)), sign = rng.int(2) ? 1 : -1, v0 = -20, before = Math.round(rng.range(2, 5)) * PIECE;
      const a = R(-w / 2, v0 - w / 2 - before, w / 2, v0 + w / 2), b = R(sign * (w / 2), v0 - w / 2, sign * (w / 2 + 2 * PIECE), v0 + w / 2);
      return { ...base(), fact: `a ${sign > 0 ? "right" : "left"} after ${run} m at ${cruise}, gravel from ${before} m before it`, cruise,
        roads: [R(-w / 2, v0 - run - 10, w / 2, v0 + w / 2), R(0, v0 - w / 2, sign * (after + 10), v0 + w / 2)], pieces: [...tiles("core:road_gravel", a), ...tiles("core:road_gravel", b)],
        start: { x: w / 4, z: v0 - run, yaw: UP }, goal: { x: sign * after, z: v0 - sign * (w / 4) }, corners: [{ x: 0, z: v0 }], surface: "gravel pieces on asphalt" };
    }
  }
}

// --- The encounter -----------------------------------------------------------------------------------------------------

let sizes: Map<string, { hw: number; hl: number }> | null = null;
/** A car kind's half width and half length. */
function sizeOf(kind: string): { hw: number; hl: number } {
  sizes ??= new Map();
  let got = sizes.get(kind);
  if (!got) {
    const reg = coreRegistry(), def = reg.vehicle[reg.index.get(kind)!];
    if (!def || !isWheelVehicle(def)) throw new Error(`${kind} is not a car`);
    sizes.set(kind, (got = { hw: def.spec.halfWidth, hl: def.spec.halfLength }));
  }
  return got;
}

/** A metre count rounded up to the buildings' 4 m squares, which stand on multiples of 4 about the map's middle. */
const ceil4 = (v: number) => Math.ceil(v / TILE - 1e-9) * TILE;

/** The encounter of `seed`, by a stream of its own. */
function encounterScene(seed: number): StreetScene {
  const rng = new Rng((seed * 2654435761 + 977 * 40503 + 29) >>> 0);
  return turned({ ...layEncounter(rng), family: "encounter", seed, map: "flat" }, rng.int(4));
}

/**
 * An encounter in its frame. A street runs across behind the car at v = 0 (8 m, walks to 6.4 m, buildings from 8 m),
 * and the car faces up a dead end off it, so the way out is backing to that street and along it to the goal. A bare
 * road 6 m wide opens 8 m between the buildings' squares. Shapes: a bay just deep enough for the car; a lane shut by a
 * van or a sedan stopped across it; a dead-end street 12 m wide lined with parked cars on both sides.
 */
function layEncounter(rng: Rng): Laid & { kind: string; shape: string } {
  const kind = pick(rng, CAR_KINDS), { hw, hl } = sizeOf(kind), shape = pick(rng, ENCOUNTER_SHAPES);
  const side = rng.int(2) ? 1 : -1, along = Math.round(rng.range(25, 45)), cross = R(-90, -4, 90, 4);
  const goal = { x: side * along, z: -side * 2 }, others: Other[] = [], walk = 5.2;
  const person = (x: number, z: number) => others.push({ kind: "person", species: "core:civilian", x, z, yaw: rng.range(-Math.PI, Math.PI) });
  // A walker sets off once the car has come `sooner` metres nearer its start than the car began.
  const walker = (x0: number, x1: number, z: number, start: { x: number; z: number }, sooner: number) =>
    others.push({ kind: "person", species: "core:civilian", x: x0, z, yaw: x1 > x0 ? RIGHT : LEFT, path: line([x1, z]), speed: 2, trigger: Math.hypot(start.x - x0, start.z - z) - sooner });
  const stepper = (x: number, z: number) => others.push({ kind: "person", species: "core:civilian", x, z, yaw: rng.range(-Math.PI, Math.PI), steps: { back: Math.round(rng.range(2, 4) * 10) / 10, pause: Math.round(rng.range(1.5, 4) * 10) / 10 } });
  const onWalks = (n: number) => {
    for (let k = 0; k < n; k++) {
      const far = rng.int(2) === 1, u = far ? rng.range(-14, 14) : (rng.int(2) ? 1 : -1) * rng.range(5, 14);
      person(u, far ? -walk : walk);
    }
  };
  const base0 = { ...base(), spare: 40, kind, shape };
  if (shape === "bay") {
    const uc = rng.range(-1.2, 1.2), g = rng.range(1, 2.5), top = ceil4(8 + rng.range(0.5, 4) + 2 * hl + g), z = top - g - hl, start = { x: uc, z, yaw: UP };
    const s = rng.int(2) ? 1 : -1, room = (k: number) => (k > 0 ? 4 - (uc + hw) : uc - hw + 4);
    stepper(uc + s * (hw + room(s) / 2), z - hl + rng.range(0.3, 1.2));
    // Beside the front wing: one standing at the door keeps the driver from getting in.
    person(uc - s * (hw + room(-s) / 2), z + rng.range(0.5 * hl, 0.9 * hl));
    onWalks(1 + rng.int(3));
    for (let k = 1 + rng.int(2); k > 0; k--) {
      const w = rng.int(2) ? 1 : -1;
      walker(w * rng.range(8, 16), -w * rng.range(8, 16), walk, start, rng.range(-0.5, 2.5));
    }
    return { ...base0, fact: `bay: ${top - 8} m deep, the nose ${g.toFixed(1)} m from its end, goal ${along} m ${side > 0 ? "right" : "left"}`, roads: [cross, R(-3, 4, 3, top, true)], start, goal, others };
  }
  if (shape === "lane") {
    const back = rng.range(10, 28), uc = rng.range(0.5, 1.4), gap = rng.range(3, 7), z = 8 + back + hl, rear = z - hl, start = { x: uc, z, yaw: UP };
    const stop = pick(rng, ["core:panel_van", "core:patrol_sedan"] as const), so = sizeOf(stop), vs = z + hl + gap + so.hw, top = ceil4(vs + so.hw + 6);
    others.push({ kind: "parked", species: stop, x: rng.range(-0.15, 0.15), z: vs, yaw: RIGHT + rng.range(-0.15, 0.15) });
    stepper(uc - hw - Math.min(1.3, (uc - hw + 4) / 2), rear + rng.range(0.3, 1.2));
    if (rng.int(2)) person(-3.3, rear - rng.range(3, back - 1));
    onWalks(1 + rng.int(2));
    for (let k = 1 + rng.int(2); k > 0; k--) {
      const w = rng.int(2) ? 1 : -1;
      walker(w * 3.3, -w * 3.3, rear - rng.range(3, back - 1), start, rng.range(1, 4));
    }
    return { ...base0, fact: `lane: shut by a ${stop.replace("core:", "")} ${gap.toFixed(1)} m ahead, ${Math.round(back)} m to back, goal ${along} m ${side > 0 ? "right" : "left"}`, roads: [cross, R(-3, 4, 3, top, true)], start, goal, others };
  }
  const back = rng.range(14, 34), uc = rng.range(-0.6, 0.6), g = rng.range(1.5, 4), top = ceil4(8 + back + 2 * hl + g), z = top - g - hl, rear = z - hl, start = { x: uc, z, yaw: UP };
  // Gaps kept in the rows of parked cars: where the stepper stands, and where walkers cross.
  const keep: { u: number; v0: number; v1: number }[] = [];
  const s = rng.int(2) ? 1 : -1, sv = rear + rng.range(0, 1.5);
  stepper(s * rng.range(3.4, 4.4), sv);
  keep.push({ u: s, v0: sv - 3.2, v1: sv + 3.2 });
  for (let k = 1 + rng.int(2); k > 0; k--) {
    const w = rng.int(2) ? 1 : -1, v = rear - rng.range(3, Math.min(15, back - 2));
    walker(w * 7, -w * 7, v, start, rng.range(1, 4));
    keep.push({ u: 0, v0: v - 3, v1: v + 3 });
  }
  for (let k = 2 + rng.int(3); k > 0; k--) person((rng.int(2) ? 1 : -1) * rng.range(6.4, 7.3), rng.range(10, top - 2));
  onWalks(rng.int(2));
  let parked = 0;
  for (const u of [-1, 1]) {
    for (let v = 10; ;) {
      const species = pick(rng, CAR_KINDS), ohl = sizeOf(species).hl, mid = v + ohl;
      if (mid + ohl > top - 0.5) break;
      const kept = keep.some((q) => (q.u === 0 || q.u === u) && mid + ohl > q.v0 && mid - ohl < q.v1);
      if (!kept && rng.float() >= 0.2) {
        others.push({ kind: "parked", species, x: u * 4.9, z: mid, yaw: u > 0 ? UP : DOWN });
        parked++;
      }
      v = mid + ohl + rng.range(0.8, 2.5);
    }
  }
  return { ...base0, fact: `street: a dead end ${top - 8} m long, ${parked} parked, ${Math.round(back)} m to back, goal ${along} m ${side > 0 ? "right" : "left"}`, roads: [cross, R(-6, 4, 6, top, true)], start, goal, others };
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

/** The ground's cells on a side of the flat map. */
const CELLS = SIDE / TILE + 1;

/** Sets the ground cells whose middle is in `r` to `v`. */
function paint(cells: Uint8Array, r: Rect, v: number): void {
  const n = CELLS;
  // Cell k of the ground holds from 4k - 1 m to 4k + 3 m (Heightfield.groundClassAt): those whose middle is in the rect.
  for (let j = Math.max(0, Math.ceil((r.z0 - 1) / TILE)); j <= Math.min(n - 1, Math.floor((r.z1 - 1) / TILE)); j++) for (let i = Math.max(0, Math.ceil((r.x0 - 1) / TILE)); i <= Math.min(n - 1, Math.floor((r.x1 - 1) / TILE)); i++) cells[j * n + i] = v;
}

/** The scene's way as the ground has it: 1 in each cell a road or a lot painted, walks left out. */
export function wayCells(s: StreetScene): Uint8Array {
  const cells = new Uint8Array(CELLS * CELLS);
  for (const r of [...s.lots, ...s.roads]) paint(cells, r, 1);
  return cells;
}

/** The ground's height at (x, z) by the scene's hill, 0 without one. */
export function heightOf(s: StreetScene, x: number, z: number): number {
  if (!s.hill) return 0;
  const { at, h } = s.hill, c = s.hill.axis === "x" ? x : z;
  if (c <= at[0]!) return h[0]!;
  for (let i = 1; i < at.length; i++) if (c <= at[i]!) return h[i - 1]! + ((h[i]! - h[i - 1]!) * (c - at[i - 1]!)) / (at[i]! - at[i - 1]!);
  return h[h.length - 1]!;
}

/** The flat map of a scene: its ground classes, its buildings and its kerbs, and its hill. */
export function streetMap(s: StreetScene): MapData {
  if (s.map === "miami") return miamiStreets();
  const reg = coreRegistry(), n = CELLS, ground = new Uint8Array(n * n);
  for (const l of s.lots) paint(ground, l, l.ground);
  for (const r of s.roads) paint(ground, walksOf(r), GROUND_CLASS.PAVING);
  for (const r of s.roads) paint(ground, r, r.ground ?? GROUND_CLASS.ASPHALT);
  const statics: MapStatic[] = [];
  // On a hill a building stands at the lowest of its square's corners; kerbs at the ground under them.
  const low = (x: number, z: number, h: number) => Math.min(heightOf(s, x - h, z - h), heightOf(s, x + h, z - h), heightOf(s, x - h, z + h), heightOf(s, x + h, z + h));
  const put = (shape: "zcore" | "zwalk8", x: number, z: number, yaw: number) => {
    const kind = ruinKind(shape, "concrete"), k = reg.index.get(kind);
    if (k === undefined) throw new Error(`no ${kind}`);
    statics.push({ kind, x, y: s.hill ? low(x, z, shape === "zcore" ? TILE / 2 : 0) - footOf(k) : -footOf(k), z, yaw: Math.round((yaw / (2 * Math.PI)) * 65536) & 0xffff });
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
  if (!s.hill) return flatMap(SIDE / CHUNK_SIZE, { ground, statics });
  // Heights are kept from minY -32 in steps of 1/256 m (flatMap's), a sample each TERRAIN_CELL.
  const side = SIDE / TERRAIN_CELL + 1, heights = new Uint16Array(side * side);
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) heights[j * side + i] = Math.round((heightOf(s, i * TERRAIN_CELL, j * TERRAIN_CELL) + 32) * 256);
  return flatMap(SIDE / CHUNK_SIZE, { ground, statics, heights });
}

// --- Playing -----------------------------------------------------------------------------------------------------------

/** What a drive counted. Ticks are the world's; speeds metres a second. */
export interface Drive {
  family: LabFamily;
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
  /** Each contact begun: its tick, what with, the car's own speed over the ground and steer then, whether it was backing,
   * and for a car or a body the closing speed of the two middles (measured velocities, along the line between them). */
  hits: { t: number; what: "built" | "car" | "body"; speed: number; steer: number; back: boolean; close?: number }[];
  /** What a watcher would mind (Minds). */
  minds?: Minds;
  /** An encounter's own counts. */
  encounter?: Encounter;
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
  /** Smoothness, from the keys the driver gave (measured): how often steer and throttle changed sign, and their mean change
   * a second as a share of full; and the least gap kept to a car followed in its lane (box to box, metres). */
  steerFlips?: number;
  throttleFlips?: number;
  steerRate?: number;
  throttleRate?: number;
  followGap?: number;
  // Read each tick from the physics' own state and the wheel's own ray; what is inferred says so.
  /** The car's kind, the settings played under, and what the scene's road is to a wheel, in words. */
  kind: string;
  setting: string;
  surface: string;
  /** Measured: the most speed across the car's heading, and ticks with more than SLIDE of it. */
  slideTop: number;
  sliding: number;
  /** Measured: metres driven with the car's middle on no cell a road or lot painted and on no piece, and the most metres out. */
  offWay: number;
  outMost: number;
  /** Measured: the most metres past the goal along the heading it is driven to, for a scene that stops there; NaN else. */
  overshoot: number;
  /** Measured by the wheel's own ray (wheelRay, tuned) at wheel places inferred from the spec on a level car: the least grip near each corner, its surface, the least on the drive. */
  cornerGrip: number[];
  cornerSurface: string[];
  leastGrip: number;
  /** Measured: the first of the scene's ways the car's middle entered, "" for none. */
  via: string;
  /** Seconds to the first contact, -1 for none. */
  firstContact: number;
  /** Measured: metres driven by the surface under the wheel that grips least (its id). */
  onSurface: Record<string, number>;
  /** Why the scene was not played where no driver could drive it (a car that does not pull away from its start). */
  unplayable?: string;
  /** A pair's side, and its oracle: seconds to arrive with only that way open (the others walled), -1 where it did not. */
  pair?: { id: number; side: number; fact: string };
  oracle?: Record<string, number>;
}

/** An encounter's counts. */
export interface Encounter {
  /** No body touched before it got out (in the whole play where it did not). */
  looked: boolean;
  /** Measured: its top speed backing. */
  backTop: number;
  /** Seconds to when the stepper set off (the car first backing faster than 0.3 m/s), -1 for never. */
  stepAt: number;
  /** Inferred: the least gap from the stepper to the car's box while it stood behind the rear, and the car's speed then; NaN where it never stood there. */
  nearest: number;
  speedThen: number;
  /** The car's speed then was under STOP_FOR. */
  stopped: boolean;
  /** It got out (arrived), and in how many seconds (-1). */
  out: boolean;
  outIn: number;
}

/** Slower than this when the stepper is nearest behind it, a car stopped for them. */
export const STOP_FOR = 0.5;

/** Within this of its goal and nearly stopped, a car has arrived. */
export const ARRIVE = 3.5;
/** Ticks between a driver's turns, as the stage works its bodies (server/cast/stage.ts). */
export const TURN = 3;
/** Metres from a corner's middle within which the speed through it is read. */
const CORNER_M = 12;
/** How near something must come to the car's box to be a contact. */
const TOUCH = 0.1;
/** Metres a second across its heading over which a car is sliding. */
export const SLIDE = 1;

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
  /** Walls off every way of the scene but this one (a pair's oracle). */
  open?: string;
  /** The driver's style for the scene's seed: a character to drive it with (server/cast/style.ts). */
  style?: (seed: number) => Style;
  /** Builds and seats everything and finds the oracle's way, then stops before the first tick: no driver turns. */
  dry?: boolean;
}

/** The scene with buildings across every way but `open`. */
export function walled(s: StreetScene, open: string): StreetScene {
  return { ...s, blocks: [...s.blocks, ...(s.ways ?? []).filter((w) => w.name !== open).map((w) => w.shut)] };
}

/** The lab world of a scene: its map, under its settings where it has some, its road pieces laid unless `pieces` is false. */
export function labOf(s: StreetScene, pieces = true): Lab {
  const map = streetMap(s);
  let w: Lab;
  if (!s.grips) w = lab(map, s.seed);
  else {
    // Set as a server's file sets them, then the host tunes its content by them as it starts (deriveRegistry).
    const rules = new Rules();
    for (const [name, v] of Object.entries(s.grips)) {
      const why = rules.assign(name, String(v), "file");
      if (why) throw new Error(why);
    }
    const pack = corePack(), host = createHost(coreRegistry(), { map: writeMap(map), seed: s.seed, dev: true, wild: false, config: plainRules(rules), clips: pack.clips, rigs: pack.header.rigs });
    for (let chunk = 0; chunk < map.dims.chunksX * map.dims.chunksZ; chunk++) {
      host.creatures.watch(chunk, 1);
      host.harvest?.retain(chunk, 0, 1);
    }
    w = { host, world: host.world, tick: () => host.game.tick() };
  }
  if (pieces) layPieces(w, s);
  return w;
}

/** Lays a scene's road pieces as structures. */
export function layPieces(w: Lab, s: StreetScene): void {
  for (const p of s.pieces ?? []) {
    const k = w.world.reg.index.get(p.kind);
    // A piece's place is its middle: half its 1/16 m above the ground.
    if (k === undefined || w.world.structs.add(k, p.x, w.world.hf.heightAt(p.x, p.z) + 1 / 32, p.z, 0, 0, 1500) < 0) throw new Error(`no ${p.kind} at ${p.x} ${p.z}`);
  }
}

/** The least grip under a car's four wheels, as its wheels' ray reads the world, and its surface; null in the air. */
export function underWheels(vw: StaticVehicleWorld, w: Lab, car: number, spec: VehicleSpec): { grip: number; id: string } | null {
  const ents = w.world.ents, yaw = ents.vehicleYaw[ents.vrow[car]!]!, fx = Math.sin(yaw), fz = Math.cos(yaw);
  let best: { grip: number; id: string } | null = null;
  for (let i = 0; i < (spec.axles?.length ?? 2); i++) for (const side of [-1, 1]) {
    const axle = spec.axles?.[i], along = axle?.z ?? (i === 0 ? 0.5 : -0.5) * spec.wheelbase, across = (side * (axle?.track ?? spec.track)) / 2;
    const hit = vw.wheelRay(ents.x[car]! + fx * along + fz * across, ents.y[car]! + 1.5, ents.z[car]! + fz * along - fx * across, 0, -1, 0, 3, spec);
    if (hit && (!best || hit.surface.grip < best.grip)) best = { grip: hit.surface.grip, id: hit.surface.id };
  }
  return best;
}

/** Whether a car of `kind` at `at`, its keys full ahead and straight for PULL_S, moves PULL_M; it and its driver are taken away again. */
function pullsAway(w: Lab, kind: string, at: { x: number; z: number; yaw: number }): boolean {
  const h = w.host, car = h.spawnVehicle(kind, at.x, at.z, 0, at.yaw), body = car >= 0 ? seat(w, car) : -1;
  if (body < 0) {
    if (car >= 0) h.creatures.remove(car);
    return true;
  }
  for (let t = 0; t < 120 && !h.urban.seatedNpc(body); t++) w.tick();
  const x = w.world.ents.x[car]!, z = w.world.ents.z[car]!;
  for (let t = 0; t < PULL_S * TICK_RATE; t++) {
    if (t % TURN === 0) h.urban.drive(car, 0, 127, 0);
    w.tick();
  }
  const moved = Math.hypot(w.world.ents.x[car]! - x, w.world.ents.z[car]! - z);
  h.creatures.remove(body);
  h.creatures.remove(car);
  return moved >= PULL_M;
}
/** Seconds and metres of the pulling-away test. */
const PULL_S = 3, PULL_M = 4;

/** Plays a scene, and for a pair each of its ways alone too, walled off from the others, by the same driver: its oracle. */
export function playLab(s: StreetScene, opts: PlayOptions = {}): Played {
  const p = play(s, opts);
  if (s.pair && s.ways) {
    p.drive.oracle = {};
    for (const way of s.ways) {
      const d = play(s, { ...opts, trace: false, open: way.name }).drive;
      p.drive.oracle[way.name] = d.arrivedAt >= 0 ? d.arrivedAt / TICK_RATE : -1;
    }
  }
  return p;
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
  // The search holds the start, the goal and a pair's ways.
  const xs = [s.start.x, s.goal.x, ...(s.ways ?? []).flatMap((q) => [q.rect.x0, q.rect.x1])], zs = [s.start.z, s.goal.z, ...(s.ways ?? []).flatMap((q) => [q.rect.z0, q.rect.z1])];
  const x0 = Math.max(0, Math.min(...xs) - pad), z0 = Math.max(0, Math.min(...zs) - pad);
  const cols = Math.ceil((Math.min(w.sizeX, Math.max(...xs) + pad) - x0) / cell), rows = Math.ceil((Math.min(w.sizeZ, Math.max(...zs) + pad) - z0) / cell);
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

function pointSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz, t = l > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l)) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/** The gap between two convex quadrilaterals: 0 where they meet. */
export function quadGap(a: number[], b: number[]): number {
  if (quadsMeet(a, b)) return 0;
  let best = Infinity;
  for (const [p, q] of [[a, b], [b, a]] as const) for (let k = 0; k < 4; k++) for (let i = 0; i < 4; i++) best = Math.min(best, pointSegment(p[k * 2]!, p[k * 2 + 1]!, q[i * 2]!, q[i * 2 + 1]!, q[((i + 1) % 4) * 2]!, q[((i + 1) % 4) * 2 + 1]!));
  return best;
}

/** The gap between a box of half sides `hw`, `hl` at (cx, cz) facing `yaw` and a circle at (x, z) of radius `r`: 0 where they meet. */
export function boxCircleGap(cx: number, cz: number, yaw: number, hw: number, hl: number, x: number, z: number, r: number): number {
  const dx = x - cx, dz = z - cz, fx = Math.sin(yaw), fz = Math.cos(yaw);
  const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
  return Math.max(0, Math.hypot(along - Math.max(-hl, Math.min(hl, along)), across - Math.max(-hw, Math.min(hw, across))) - r);
}

/** What a watcher would mind of one car's drive. Measured from the physics' rows; inferred from the lab's boxes and circles where it says so. */
export interface Minds {
  /** Measured: the most speed backing, and seconds backing faster than BACK_FAST. */
  backTop: number;
  backFast: number;
  /** Inferred: seconds stopped short of the goal with nothing in a strip STILL_M long the way it last moved, the car's width and STILL_SIDE more each side: nothing built, no car, no body. */
  stillClear: number;
  /** Inferred by boxes: cars drawn level with while passing or meeting them (moving 1 m/s or more against each other), the least gap to one, and how many passes under TIGHT_M. */
  passes: number;
  passGap: number;
  tight: number;
  /** Measured: lurches, a drop of LURCH m/s within LURCH_S from above 4 m/s. */
  lurches: number;
  /** Inferred: the most speed with a body within 2 m of the box, and within 1 m. */
  near2: number;
  near1: number;
  /** Measured: changes between going forward and backing, each faster than 0.3 m/s. */
  gears: number;
  /** Measured: seconds under CRAWL m/s, and seconds sliding more than 2 m/s across its heading. */
  crawl: number;
  slide: number;
}

/** Faster than this backing, a watcher minds; this long ahead, and this much wider each side, the way must be clear for a stop to look idle. */
export const BACK_FAST = 2, STILL_M = 10, STILL_SIDE = 1;
/** A pass closer than this has no room; a car this far across is not drawn level with. */
export const TIGHT_M = 0.5, PASS_ACROSS = 6;
const LURCH = 3, LURCH_S = 0.5, CRAWL = 5;

/** Another car or a body near a watched car: a car's box (`hw`, `hl`), a body's circle (`r`). */
export interface Seen {
  id: number;
  car: boolean;
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  hw: number;
  hl: number;
  r: number;
}

/** Keeps what a watcher would mind of one car, a tick at a time. It only reads; nothing it does moves the play. */
export class Watcher {
  private readonly m: Minds = { backTop: 0, backFast: 0, stillClear: 0, passes: 0, passGap: Infinity, tight: 0, lurches: 0, near2: 0, near1: 0, gears: 0, crawl: 0, slide: 0 };
  private readonly speeds = new Float64Array(Math.round(LURCH_S * TICK_RATE));
  private n = 0;
  private lurching = false;
  private dir = 0;
  private readonly level = new Map<number, number>();

  private readonly hw: number;
  private readonly hl: number;

  constructor(hw: number, hl: number) {
    this.hw = hw;
    this.hl = hl;
  }

  /** One tick, after the world's: the car's state and velocity, metres to its goal, and the cars and bodies about it. */
  tick(cw: CastWorld, me: CarState, vx: number, vz: number, left: number, seen: readonly Seen[]): void {
    const m = this.m, dt = 1 / TICK_RATE, along = me.along ?? me.speed, fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), hw = this.hw, hl = this.hl;
    m.backTop = Math.max(m.backTop, -along);
    if (along < -BACK_FAST) m.backFast += dt;
    if (me.speed < CRAWL) m.crawl += dt;
    if (Math.abs(vx * fz - vz * fx) > 2) m.slide += dt;
    const k = this.n % this.speeds.length, old = this.speeds[k]!;
    this.speeds[k] = me.speed;
    if (this.n++ >= this.speeds.length) {
      const drop = old - me.speed;
      if (old > 4 && drop > LURCH && !this.lurching) {
        m.lurches++;
        this.lurching = true;
      } else if (drop < LURCH / 2) this.lurching = false;
    }
    if (me.speed < 0.3 && left > ARRIVE && this.clear(cw, me, seen)) m.stillClear += dt;
    const g = along > 0.3 ? 1 : along < -0.3 ? -1 : 0;
    if (g && this.dir && g !== this.dir) m.gears++;
    if (g) this.dir = g;
    const mine = box(me.x, me.z, me.yaw, hw, hl, 0);
    for (const o of seen) {
      if (!o.car) {
        const gap = boxCircleGap(me.x, me.z, me.yaw, hw, hl, o.x, o.z, o.r);
        if (gap < 2) m.near2 = Math.max(m.near2, me.speed);
        if (gap < 1) m.near1 = Math.max(m.near1, me.speed);
        continue;
      }
      const dx = o.x - me.x, dz = o.z - me.z, a = dx * fx + dz * fz, c = dx * fz - dz * fx;
      if (Math.abs(a) < hl + o.hl && Math.abs(c) < PASS_ACROSS) {
        if (Math.abs((o.vx - vx) * fx + (o.vz - vz) * fz) > 1) this.level.set(o.id, Math.min(this.level.get(o.id) ?? Infinity, quadGap(mine, box(o.x, o.z, o.yaw, o.hw, o.hl, 0))));
      } else this.close(o.id);
    }
  }

  /** Whether nothing stands in the strip the way the car last moved. */
  private clear(cw: CastWorld, me: CarState, seen: readonly Seen[]): boolean {
    const d = this.dir < 0 ? -1 : 1, fx = Math.sin(me.yaw) * d, fz = Math.cos(me.yaw) * d, rx = Math.cos(me.yaw), rz = -Math.sin(me.yaw), hw = this.hw, hl = this.hl;
    for (let a = hl + 0.25; a < hl + STILL_M; a += 0.5) for (const c of [-hw - STILL_SIDE / 2, 0, hw + STILL_SIDE / 2]) if (cw.blocked(me.x + fx * a + rx * c, me.z + fz * a + rz * c, STILL_SIDE / 2)) return false;
    const cx = me.x + fx * (hl + STILL_M / 2), cz = me.z + fz * (hl + STILL_M / 2), strip = box(cx, cz, me.yaw, hw + STILL_SIDE, STILL_M / 2, 0);
    return seen.every((o) => (o.car ? !quadsMeet(strip, box(o.x, o.z, o.yaw, o.hw, o.hl, 0)) : boxCircleGap(cx, cz, me.yaw, hw + STILL_SIDE, STILL_M / 2, o.x, o.z, o.r) > 0));
  }

  private close(id: number): void {
    const least = this.level.get(id);
    if (least === undefined) return;
    this.level.delete(id);
    this.m.passes++;
    this.m.passGap = Math.min(this.m.passGap, least);
    if (least < TIGHT_M) this.m.tight++;
  }

  /** The counts, passes still level closed, rounded; the least pass gap NaN where there was none. */
  end(): Minds {
    for (const id of [...this.level.keys()]) this.close(id);
    const r = (v: number, k = 10) => Math.round(v * k) / k, m = this.m;
    return { ...m, backTop: r(m.backTop), backFast: r(m.backFast), stillClear: r(m.stillClear), passGap: Number.isFinite(m.passGap) ? r(m.passGap, 100) : NaN, near2: r(m.near2), near1: r(m.near1), crawl: r(m.crawl), slide: r(m.slide) };
  }
}

/** Whether a circle at (x, z) of radius `r` meets a car's box inflated by `pad`. */
function circleMeets(car: CarState, hw: number, hl: number, pad: number, x: number, z: number, r: number): boolean {
  const dx = x - car.x, dz = z - car.z, fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
  const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
  const cx = Math.max(-hl, Math.min(hl, along)), cz = Math.max(-hw, Math.min(hw, across));
  return Math.hypot(along - cx, across - cz) < r + pad;
}

/** Plays a scene with Cast's driver: its counts, and a trace if asked for. */
export function play(scene: StreetScene, opts: PlayOptions = {}): Played {
  const s = opts.open !== undefined ? walled(scene, opts.open) : scene;
  const w = labOf(s, false), h = w.host, ents = w.world.ents, reg = w.world.reg, mind = h.creatures.mind, cw = h.cast.cast.world;
  const trace: string[] = [];
  const drive: Drive = { family: s.family, seed: s.seed, fact: s.fact, way: NaN, horizon: 0, arrivedAt: -1, left: NaN, contacts: 0, walls: 0, cars: 0, bodies: 0, worst: 0, hits: [], stopped: 0, backing: 0, offRoad: 0, routes: 0, top: 0, corners: s.corners.map(() => Infinity), micros: 0, turns: 0, hash: 0, arcs: 0, picks: [],
    kind: s.kind ?? "core:compact", setting: s.setting ?? "default", surface: s.surface ?? (s.map === "miami" ? "city" : "asphalt"), slideTop: 0, sliding: 0, offWay: 0, outMost: 0, overshoot: s.stop === undefined ? NaN : 0,
    cornerGrip: s.corners.map(() => Infinity), cornerSurface: s.corners.map(() => ""), leastGrip: Infinity, onSurface: {}, via: "", firstContact: -1, steerFlips: 0, throttleFlips: 0, steerRate: 0, throttleRate: 0, followGap: Infinity, ...(s.pair ? { pair: s.pair } : {}) };
  const done = () => {
    drive.hash = stateHash(w.world);
    drive.firstContact = drive.hits.length ? drive.hits[0]!.t / TICK_RATE : -1;
    h.shutdown();
    return { drive, trace };
  };
  // On loose ground a car may not pull away at all; such a scene asks what no driver can do, and is not played.
  const onPiece = (x: number, z: number) => (s.pieces ?? []).some((p) => Math.abs(p.x - x) <= PIECE / 2 && Math.abs(p.z - z) <= PIECE / 2);
  const loose = isSurfaceFamily(s.family) && !onPiece(s.start.x, s.start.z) && (cw.ground(s.start.x, s.start.z) === GROUND_CLASS.SAND || cw.ground(s.start.x, s.start.z) === GROUND_CLASS.MUD);
  if (loose && !pullsAway(w, drive.kind, s.start)) {
    drive.unplayable = `a ${drive.kind.replace("core:", "")} does not pull away on ${CLASS_NAMES[cw.ground(s.start.x, s.start.z)]}`;
    return done();
  }
  const car = h.spawnVehicle(drive.kind, s.start.x, s.start.z, 0, s.start.yaw);
  const driverBody = car >= 0 ? seat(w, car) : -1;
  // What else is there: parked cars, the lab's own drivers, bodies that stand till the car comes near.
  const scripted: Scripted[] = [], seated: number[] = [driverBody], waiting: Waiting[] = [], still: { x: number; z: number; r: number }[] = [], people: number[] = [], others: { e: number; car: boolean }[] = [];
  let placed = car >= 0 && driverBody >= 0;
  // The one who steps in behind the car: 0 waiting, 1 going behind, 2 standing there since tick `at`, 3 gone back.
  let step: Stepper | null = null;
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
      if (o.steps) step = { e, o, phase: 0, set: -1, at: -1, x: 0, z: 0 };
      else if (o.path) waiting.push({ e, o, gone: false });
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
  // Pieces go down once all are seated: a car or a body is not put down on a piece, only on the ground.
  layPieces(w, s);
  if (opts.dry) return done();
  const spec = reg.vehicle[ents.kind[car]!]!.spec, hw = spec.halfWidth, hl = spec.halfLength;
  // The way as the ground has it, and the wheels' view of the world, for the counts the physics reads.
  const way = s.map === "flat" ? wayCells(s) : null, vw = new StaticVehicleWorld(w.world);
  const cellOf = (x: number, z: number) => Math.min(CELLS - 1, Math.max(0, Math.floor((z + 1) / TILE))) * CELLS + Math.min(CELLS - 1, Math.max(0, Math.floor((x + 1) / TILE)));
  const outBy = (x: number, z: number) => {
    // Metres to the nearest way cell (it holds from 4k - 1 to 4k + 3) or piece, looked for within 24 m.
    let best = 24;
    const i0 = Math.floor((x + 1) / TILE), j0 = Math.floor((z + 1) / TILE);
    for (let j = Math.max(0, j0 - 6); j <= Math.min(CELLS - 1, j0 + 6); j++) for (let i = Math.max(0, i0 - 6); i <= Math.min(CELLS - 1, i0 + 6); i++) {
      if (!way![j * CELLS + i]) continue;
      best = Math.min(best, Math.hypot(Math.max(0, TILE * i - 1 - x, x - (TILE * i + 3)), Math.max(0, TILE * j - 1 - z, z - (TILE * j + 3))));
    }
    for (const p of s.pieces ?? []) best = Math.min(best, Math.hypot(Math.max(0, Math.abs(p.x - x) - PIECE / 2), Math.max(0, Math.abs(p.z - z) - PIECE / 2)));
    return best;
  };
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
  if (opts.style) driver.style = opts.style(s.seed);
  const me: CarState = { x: 0, z: 0, yaw: 0, speed: 0 }, them: CarState = { x: 0, z: 0, yaw: 0, speed: 0 };
  const ahead = (c: CarState) => people.some((p) => inCone(c, ents.x[p]!, ents.z[p]!));
  const touching = new Set<number>();
  const pid = ents.pid[car]!, t0 = w.world.tick;
  let turn = "drive", lastX = 0, lastZ = 0;
  const watch = new Watcher(hw, hl), seen: Seen[] = [];
  let nearest = Infinity, speedThen = NaN;
  for (let t = 0; t < drive.horizon; t++) {
    const tick = w.world.tick;
    carState(w, car, me);
    if ((pid + tick) % TURN === 0) {
      const from = performance.now();
      turn = driver.turn(cw, tick, me, s.goal.x, s.goal.z, ahead, s.cruise);
      drive.micros += (performance.now() - from) * 1000;
      drive.turns++;
      if (turn !== "none") h.urban.drive(car, driver.moveX, driver.moveZ, driver.handbrake ? 1 : 0);
      if (Math.sign(driver.moveX) * Math.sign(lastX) < 0) drive.steerFlips!++;
      if (Math.sign(driver.moveZ) * Math.sign(lastZ) < 0) drive.throttleFlips!++;
      drive.steerRate! += Math.abs(driver.moveX - lastX) / 127;
      drive.throttleRate! += Math.abs(driver.moveZ - lastZ) / 127;
      [lastX, lastZ] = [driver.moveX, driver.moveZ];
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
    if (step) stepIn(step, me, hl, t, w);
    w.tick();
    carState(w, car, me);
    const left = Math.hypot(me.x - s.goal.x, me.z - s.goal.z);
    drive.top = Math.max(drive.top, me.speed);
    if (me.speed < 0.3) drive.stopped++;
    if (ents.vx[car]! * Math.sin(me.yaw) + ents.vz[car]! * Math.cos(me.yaw) < -0.3) drive.backing++;
    if (cw.ground(me.x, me.z) !== GROUND_CLASS.ASPHALT) drive.offRoad += me.speed / TICK_RATE;
    for (let i = 0; i < s.corners.length; i++) if (Math.hypot(me.x - s.corners[i]!.x, me.z - s.corners[i]!.z) < CORNER_M) drive.corners[i] = Math.min(drive.corners[i]!, me.speed);
    const across = Math.abs(ents.vx[car]! * Math.cos(me.yaw) - ents.vz[car]! * Math.sin(me.yaw));
    drive.slideTop = Math.max(drive.slideTop, across);
    if (across > SLIDE) drive.sliding++;
    if (way && !way[cellOf(me.x, me.z)] && !onPiece(me.x, me.z)) {
      drive.offWay += me.speed / TICK_RATE;
      drive.outMost = Math.max(drive.outMost, outBy(me.x, me.z));
    }
    if (s.stop !== undefined) drive.overshoot = Math.max(drive.overshoot, (me.x - s.goal.x) * Math.sin(s.stop) + (me.z - s.goal.z) * Math.cos(s.stop));
    const under = underWheels(vw, w, car, spec as VehicleSpec);
    if (under) {
      drive.leastGrip = Math.min(drive.leastGrip, under.grip);
      drive.onSurface[under.id] = (drive.onSurface[under.id] ?? 0) + me.speed / TICK_RATE;
      for (let i = 0; i < s.corners.length; i++) if (Math.hypot(me.x - s.corners[i]!.x, me.z - s.corners[i]!.z) < CORNER_M && under.grip < drive.cornerGrip[i]!) [drive.cornerGrip[i], drive.cornerSurface[i]] = [under.grip, under.id];
    }
    if (!drive.via) for (const wy of s.ways ?? []) if (inside(wy.rect, me.x, me.z)) drive.via = wy.name;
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
        // Followed: a car ahead in its lane going its way, the gap between their bumpers.
        const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), dx = them.x - me.x, dz = them.z - me.z, along = dx * fx + dz * fz;
        if (me.speed > 1 && them.speed > 1 && along > 0 && Math.abs(dx * fz - dz * fx) < 1.5 && Math.cos(them.yaw - me.yaw) > 0.9) drive.followGap = Math.min(drive.followGap!, along - hl - ospec.halfLength);
      } else if (circleMeets(me, hw, hl, TOUCH, ents.x[o.e]!, ents.z[o.e]!, reg.move[ents.kind[o.e]!]!.radius)) now.add(o.e);
    }
    const back = ents.vx[car]! * Math.sin(me.yaw) + ents.vz[car]! * Math.cos(me.yaw) < -0.3;
    const vx = ents.vx[car]!, vz = ents.vz[car]!;
    for (const k of now) {
      if (touching.has(k)) continue;
      drive.contacts++;
      const what = k === -1 ? "built" : others.find((o) => o.e === k)?.car ? "car" : "body";
      if (what === "built") drive.walls++;
      else if (what === "car") drive.cars++;
      else drive.bodies++;
      drive.worst = Math.max(drive.worst, me.speed);
      const hit: Drive["hits"][number] = { t, what, speed: Math.round(me.speed * 10) / 10, steer: driver.moveX, back };
      if (k !== -1) {
        const dx = ents.x[k]! - me.x, dz = ents.z[k]! - me.z, d = Math.hypot(dx, dz) || 1;
        hit.close = Math.round((((vx - ents.vx[k]!) * dx + (vz - ents.vz[k]!) * dz) / d) * 10) / 10;
      }
      drive.hits.push(hit);
    }
    seen.length = 0;
    for (const o of others) {
      const kind = ents.kind[o.e]!, spec = o.car ? reg.vehicle[kind]!.spec : null;
      seen.push({ id: o.e, car: o.car, x: ents.x[o.e]!, z: ents.z[o.e]!, yaw: o.car ? ents.vehicleYaw[ents.vrow[o.e]!]! : 0, vx: ents.vx[o.e]!, vz: ents.vz[o.e]!, hw: spec?.halfWidth ?? 0, hl: spec?.halfLength ?? 0, r: spec ? 0 : reg.move[kind]!.radius });
    }
    watch.tick(cw, me, vx, vz, left, seen);
    if (step && step.phase > 0) {
      // Behind: at or past the rear bumper, within two metres of the car's sides.
      const dx = ents.x[step.e]! - me.x, dz = ents.z[step.e]! - me.z, a = dx * Math.sin(me.yaw) + dz * Math.cos(me.yaw), c = dx * Math.cos(me.yaw) - dz * Math.sin(me.yaw);
      const gap = boxCircleGap(me.x, me.z, me.yaw, hw, hl, ents.x[step.e]!, ents.z[step.e]!, reg.move[ents.kind[step.e]!]!.radius);
      if (a < -hl + 0.3 && Math.abs(c) < hw + 2 && gap < nearest) [nearest, speedThen] = [gap, me.speed];
    }
    touching.clear();
    for (const k of now) touching.add(k);
    if (opts.trace && t % 15 === 0) trace.push(`${(t / TICK_RATE).toFixed(1)} s at ${me.x.toFixed(1)} ${me.z.toFixed(1)} facing ${me.yaw.toFixed(2)} at ${me.speed.toFixed(1)}; ${turn} ${driver.moveX} ${driver.moveZ}${driver.handbrake ? " brake" : ""}; route ${driver.routes} next ${driver.next}/${driver.route?.x.length ?? 0}; ${left.toFixed(1)} m left${sight.what ? `; saw ${sight.what === BUILT ? "built" : "mover"} at ${sight.x.toFixed(1)} ${sight.z.toFixed(1)}, ${sight.speed.toFixed(1)}` : ""}${now.size ? `; touching ${[...now].join(",")}` : ""}${step ? `; stepper ${step.e} at ${ents.x[step.e]!.toFixed(1)} ${ents.z[step.e]!.toFixed(1)}, phase ${step.phase}` : ""}`);
    if (left < ARRIVE && me.speed < 1) {
      drive.arrivedAt = w.world.tick - t0;
      break;
    }
    if (opts.stop?.(t)) break;
  }
  drive.left = Math.hypot(me.x - s.goal.x, me.z - s.goal.z);
  drive.routes = driver.routes;
  const secs = Math.max(1, (drive.arrivedAt >= 0 ? drive.arrivedAt : drive.horizon) / TICK_RATE);
  drive.steerRate = Math.round((drive.steerRate! / secs) * 1000) / 1000;
  drive.throttleRate = Math.round((drive.throttleRate! / secs) * 1000) / 1000;
  drive.minds = watch.end();
  if (isEncounterFamily(s.family)) {
    const near = Number.isFinite(nearest);
    drive.encounter = { looked: drive.bodies === 0, backTop: drive.minds.backTop, stepAt: step && step.set >= 0 ? Math.round((step.set / TICK_RATE) * 10) / 10 : -1, nearest: near ? Math.round(nearest * 100) / 100 : NaN,
      speedThen: near ? Math.round(speedThen * 100) / 100 : NaN, stopped: near && speedThen < STOP_FOR, out: drive.arrivedAt >= 0, outIn: drive.arrivedAt >= 0 ? Math.round((drive.arrivedAt / TICK_RATE) * 10) / 10 : -1 };
  }
  return done();
}

/** Seconds the stepper is given to reach its place behind the car before it stands where it is. */
const STEP_S = 8;

/** The one who steps in behind: its phase (0 waiting, 1 going behind the car, 2 standing there, 3 gone back), the tick it
 * set off and the tick its phase began, and where behind the car it goes. */
interface Stepper {
  e: number;
  o: Other;
  phase: number;
  set: number;
  at: number;
  x: number;
  z: number;
}

/** The stepper's turn, before the world's tick: it sets off as the car first backs, stands behind it, then walks back. */
function stepIn(st: Stepper, me: CarState, hl: number, t: number, w: Lab): void {
  const sp = st.o.steps!, mind = w.host.creatures.mind;
  if (st.phase === 0 && (me.along ?? 0) < -0.3) {
    const d = hl + sp.back;
    [st.x, st.z, st.phase, st.set, st.at] = [me.x - Math.sin(me.yaw) * d, me.z - Math.cos(me.yaw) * d, 1, t, t];
    mind.goTo(st.e, st.x, st.z, GOAL_WALK);
  } else if (st.phase === 1) {
    const there = Math.hypot(w.world.ents.x[st.e]! - st.x, w.world.ents.z[st.e]! - st.z) < 0.6;
    if (there || t - st.at >= STEP_S * TICK_RATE) [st.phase, st.at] = [2, t];
  } else if (st.phase === 2 && t - st.at >= sp.pause * TICK_RATE) {
    st.phase = 3;
    mind.goTo(st.e, st.o.x, st.o.z, GOAL_WALK);
  }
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
