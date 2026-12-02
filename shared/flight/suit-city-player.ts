// The city player reads a wider area of the map and uses the native player's inputs between observations.
import { YAW_UNITS } from "../coords.ts";
import { readNet, type Layout, type Net } from "../learn/net.ts";
import type { Body } from "../sim/character.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { castWorld, rayHit } from "../world/ray.ts";
import { Tops } from "../world/tops.ts";
import type { BodyKeys, BodyState } from "./body.ts";
import { GATE_CATCH, GATE_FLEE, GATE_LAND, GATE_PASS, GATE_STOP, type Course } from "./course.ts";
import type { Pilot } from "./pilot.ts";
import { NATIVE_INPUTS, NATIVE_LAYOUT, NATIVE_RAY_AHEAD, NATIVE_RAY_REACH, NATIVE_RAY_SIDE, NativePlayer, nativeSurface, observeNative, type NativeGoal } from "./suit-native.ts";

const FORWARD = [-48, -24, -12, 0, 12, 24, 48];
const ACROSS = [-32, -16, 0, 16, 32];
const RAYS = 2 * NATIVE_RAY_AHEAD.length;
const REACH = 48;
const RAY_FORWARD = Float64Array.from({ length: RAYS }, (_, i) => i % 2 ? Math.cos(i * 2 * Math.PI / RAYS) : NATIVE_RAY_AHEAD[i / 2]!);
const RAY_ACROSS = Float64Array.from({ length: RAYS }, (_, i) => i % 2 ? Math.sin(i * 2 * Math.PI / RAYS) : NATIVE_RAY_SIDE[i / 2]!);
const FOOTPRINT = [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]] as const;
const unit = (v: number): number => Math.max(-1, Math.min(1, v));

export const CITY_PLAYER_LAYOUT: Layout = {
  name: "suit-city-player",
  inputs: [...NATIVE_LAYOUT.inputs, ["farDestination", 4], ["fastVelocity", 3],
    ["streetHeights", FORWARD.length * ACROSS.length], ["streetClearance", RAYS],
    ["destinationSurface", FOOTPRINT.length], ["verticalClearance", 2]],
  outputs: NATIVE_LAYOUT.outputs,
};
export const CITY_PLAYER_INPUTS = CITY_PLAYER_LAYOUT.inputs.reduce((sum, group) => sum + group[1], 0);

/**
 * Whether the city player reads surface heights from the cached height map, with trees by their bounds: on since the
 * rung 5 player, which was trained on it. SNARK_CITY_TOPS=0 reads them exactly, as earlier weights want.
 */
export const CITY_TOPS = { on: (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SNARK_CITY_TOPS !== "0" };
const topsOf = new WeakMap<CollisionWorld, Tops>();

/** The uppermost surface at a map sample from the cached height map: built tops by 2 m cell, trees by their bounds. */
export function citySurface(w: CollisionWorld, x: number, z: number): number {
  let t = topsOf.get(w);
  if (!t) topsOf.set(w, (t = new Tops(w)));
  const ground = w.hf.heightAt(x, z), top = t.topAt(x, z), tree = w.nodes ? w.nodes.topIn(x, z, x, z) : -Infinity;
  return top > ground || tree > ground ? Math.max(top, tree) : ground;
}

export function observeCityPlayer(w: CollisionWorld, b: Body, goal: NativeGoal, out: Float32Array, pitch = 0): void {
  const surface = CITY_TOPS.on ? citySurface : nativeSurface;
  observeNative(w, b, goal, out, pitch, surface);
  const yaw = b.yaw * (2 * Math.PI / YAW_UNITS), sx = Math.sin(yaw), cz = Math.cos(yaw);
  const dx = goal.x - b.x, dy = goal.y - b.y, dz = goal.z - b.z;
  let i = NATIVE_INPUTS;
  out[i++] = unit((-cz * dx + sx * dz) / 96);
  out[i++] = unit((sx * dx + cz * dz) / 96);
  out[i++] = unit(dy / 48);
  out[i++] = unit(Math.hypot(dx, dy, dz) / 96);
  out[i++] = unit((-cz * b.vx + sx * b.vz) / 40);
  out[i++] = unit((sx * b.vx + cz * b.vz) / 40);
  out[i++] = unit(b.vy / 30);
  for (const f of FORWARD) for (const a of ACROSS) {
    out[i++] = unit((surface(w, b.x + sx * f - cz * a, b.z + cz * f + sx * a) - b.y) / 32);
  }
  for (let ray = 0; ray < RAYS; ray++) {
    const f = RAY_FORWARD[ray]!, a = RAY_ACROSS[ray]!, rx = sx * f - cz * a, rz = cz * f + sx * a;
    // Half of these rays have already measured the first twenty metres.
    let from = 0;
    if (ray % 2 === 0) {
      const near = out[NATIVE_INPUTS - NATIVE_RAY_AHEAD.length + ray / 2]!;
      if (near < 1) {
        out[i++] = near * NATIVE_RAY_REACH / REACH;
        continue;
      }
      from = NATIVE_RAY_REACH;
    }
    out[i++] = castWorld(w, b.x + from * rx, b.y + 1, b.z + from * rz, rx, 0, rz, REACH - from, true) ? (from + rayHit.t) / REACH : 1;
  }
  for (const [f, a] of FOOTPRINT) {
    out[i++] = unit((surface(w, goal.x + sx * f - cz * a, goal.z + cz * f + sx * a) - goal.y) / 32);
  }
  out[i++] = castWorld(w, b.x, b.y + 0.05, b.z, 0, -1, 0, REACH, true) ? rayHit.t / REACH : 1;
  out[i++] = castWorld(w, b.x, b.y + 1, b.z, 0, 1, 0, REACH, true) ? rayHit.t / REACH : 1;
}

/** What the wide player is told of its gate: its kind, a pass gate's facing and half opening, and the goal after it. */
export const GOAL_POINT = 0, GOAL_PASS = 1, GOAL_LAND = 2, GOAL_HOLD = 3;
export interface CityTold extends NativeGoal {
  kind: number;
  nx: number;
  nz: number;
  hw: number;
  hh: number;
  next: boolean;
  nextX: number;
  nextY: number;
  nextZ: number;
  nextLand: boolean;
  /** Another body to get away from (1) or to catch (-1), 0 for none: its middle and velocity as seen, and the gap wanted. */
  other: number;
  ox: number;
  oy: number;
  oz: number;
  ovx: number;
  ovy: number;
  ovz: number;
  oradius: number;
  /** Which gate of which course this is: a player decides again when it changes, not when a followed body moves. */
  gate?: number;
}

export const newTold = (): CityTold => ({ x: 0, y: 0, z: 0, kind: GOAL_POINT, nx: 0, nz: 1, hw: 0, hh: 0, next: false, nextX: 0, nextY: 0, nextZ: 0, nextLand: false,
  other: 0, ox: 0, oy: 0, oz: 0, ovx: 0, ovy: 0, ovz: 0, oradius: 0 });

/** A point to make for, with nothing more said: what the short practice courses tell. */
export function pointTold(out: CityTold, x: number, y: number, z: number, land: boolean): CityTold {
  out.x = x; out.y = y; out.z = z;
  out.kind = land ? GOAL_LAND : GOAL_POINT;
  out.nx = 0; out.nz = 1; out.hw = out.hh = 0;
  out.next = out.nextLand = false;
  out.nextX = out.nextY = out.nextZ = 0;
  out.other = 0;
  out.gate = undefined;
  return out;
}

export const CITY_WIDE_LAYOUT: Layout = {
  name: CITY_PLAYER_LAYOUT.name,
  inputs: [...CITY_PLAYER_LAYOUT.inputs, ["gate", 8], ["nextGoal", 6], ["reach", 2], ["lastAction", 8], ["other", 8]],
  outputs: CITY_PLAYER_LAYOUT.outputs,
};
export const CITY_WIDE_INPUTS = CITY_WIDE_LAYOUT.inputs.reduce((sum, group) => sum + group[1], 0);

/**
 * The wide inputs: the city player's, then the gate's kind, facing, opening and the body's side of its face, the goal
 * after it, both distances unclipped, the last action held, and room for one other body (zero until it is taught).
 */
export function observeCityWide(w: CollisionWorld, b: Body, told: NativeGoal & Partial<CityTold>, out: Float32Array, pitch: number,
  last: ArrayLike<number>, buttons: number): void {
  observeCityPlayer(w, b, told, out, pitch);
  const yaw = b.yaw * (2 * Math.PI / YAW_UNITS), sx = Math.sin(yaw), cz = Math.cos(yaw);
  const kind = told.kind ?? GOAL_POINT, pass = kind === GOAL_PASS;
  let i = CITY_PLAYER_INPUTS;
  out[i++] = Number(pass);
  out[i++] = Number(kind === GOAL_LAND);
  out[i++] = Number(kind === GOAL_HOLD);
  const nx = pass ? told.nx! : 0, nz = pass ? told.nz! : 0;
  out[i++] = -cz * nx + sx * nz;
  out[i++] = sx * nx + cz * nz;
  out[i++] = pass ? unit(told.hw! / 4) : 0;
  out[i++] = pass ? unit(told.hh! / 4) : 0;
  out[i++] = pass ? unit(((b.x - told.x) * nx + (b.z - told.z) * nz) / 16) : 0;
  const next = told.next === true;
  const ndx = next ? told.nextX! - b.x : 0, ndy = next ? told.nextY! - b.y : 0, ndz = next ? told.nextZ! - b.z : 0;
  out[i++] = Number(next);
  out[i++] = unit((-cz * ndx + sx * ndz) / 96);
  out[i++] = unit((sx * ndx + cz * ndz) / 96);
  out[i++] = unit(ndy / 48);
  out[i++] = Number(next && told.nextLand === true);
  out[i++] = unit(Math.hypot(ndx, ndy, ndz) / 96);
  out[i++] = Math.hypot(told.x - b.x, told.y - b.y, told.z - b.z) / 100;
  out[i++] = next ? Math.hypot(told.nextX! - told.x, told.nextY! - told.y, told.nextZ! - told.z) / 100 : 0;
  for (let k = 0; k < 4; k++) out[i++] = unit(last[k]!);
  for (let k = 0; k < 4; k++) out[i++] = Number(buttons === k);
  const other = told.other ?? 0;
  if (other === 0) {
    for (let k = 0; k < 8; k++) out[i++] = 0;
    return;
  }
  const odx = told.ox! - b.x, ody = told.oy! - b.y - BODY_MIDDLE, odz = told.oz! - b.z, rvx = told.ovx! - b.vx, rvz = told.ovz! - b.vz;
  out[i++] = other;
  out[i++] = unit((-cz * odx + sx * odz) / 50);
  out[i++] = unit((sx * odx + cz * odz) / 50);
  out[i++] = unit(ody / 50);
  out[i++] = unit((-cz * rvx + sx * rvz) / 20);
  out[i++] = unit((sx * rvx + cz * rvz) / 20);
  out[i++] = unit((told.ovy! - b.vy) / 20);
  out[i++] = unit((Math.hypot(odx, ody, odz) - told.oradius!) / 20);
}

/** Metres from the feet to a body's middle, as a course reads it. */
const BODY_MIDDLE = 0.9;

/**
 * Whether the game's city player ramps its view across a decision's held ticks and decides again by gate, as practice
 * does since rung 4. Off until weights trained that way are shipped: the shipped weights were trained without it.
 * SNARK_CITY_STYLE=1 turns it on for a review of such weights.
 */
export const CITY_STYLE = { on: (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SNARK_CITY_STYLE === "1" };

export class CityPlayer extends NativePlayer {
  constructor(net: Net, ramp = CITY_STYLE.on) {
    const self: { p: CityPlayer | null } = { p: null };
    super(net, net.sizes[0] === CITY_WIDE_INPUTS
      ? (w, b, goal, out, pitch = 0) => observeCityWide(w, b, goal, out, pitch, self.p!.cont, self.p!.buttons) : observeCityPlayer, ramp);
    self.p = this;
  }
}

/** A city player's weights of either layout: the wide one first. */
export function readCityNet(file: unknown): Net | string {
  const wide = readNet(file, CITY_WIDE_LAYOUT);
  return typeof wide === "string" ? readNet(file, CITY_PLAYER_LAYOUT) : wide;
}

/** Ways to tell the player a gate: in front of a pass gate it was not lined up for, and 2 m higher (review only). */
export const PLAYER_FRONT = 1, PLAYER_RAISE = 2;
/** Metres before a pass gate's face the player is sent to when it is past the face or off to the side of the opening. */
const FRONT = 4;

/**
 * What the player is told for gate `i`: the point to make for, as its feet. A pass gate gives the body's middle in the
 * opening, or a point in front of it when the body is beside or past its face. Returns whether it is to land there.
 */
/**
 * All the wide player is told for gate `i` of `course`: the goal as `playerGoal` gives it, and its kind, facing,
 * opening and the goal after it. Past the last gate it holds: down where the last landing was, or on the surface a
 * little beyond the last opening. Returns whether it is to land.
 */
export function playerTold(w: CollisionWorld, course: Course, i: number, b: Body, out: CityTold, how = 0): boolean {
  out.gate = course.version * 64 + Math.min(i, 63);
  out.hw = out.hh = 0;
  out.nx = 0; out.nz = 1;
  out.other = 0;
  const kind = course.kind[i];
  if (!course.done(i) && (kind === GATE_FLEE || kind === GATE_CATCH)) {
    // A body to get away from or catch, where it was seen a reaction ago (the gate is its middle): away from it level,
    // as far as the gap wanted, or at it.
    const flee = kind === GATE_FLEE, r = course.radius[i]!, mid = course.h / 2;
    out.other = flee ? 1 : -1;
    out.ox = course.gx[i]!; out.oy = course.gy[i]!; out.oz = course.gz[i]!;
    out.ovx = course.vx[i]!; out.ovy = course.vy[i]!; out.ovz = course.vz[i]!;
    out.oradius = r;
    out.kind = GOAL_POINT;
    out.next = false;
    if (flee) {
      const dx = b.x - out.ox, dz = b.z - out.oz, l = Math.hypot(dx, dz) || 1;
      out.x = b.x + dx / l * r;
      out.z = b.z + dz / l * r;
      out.y = b.y;
    } else {
      out.x = out.ox; out.y = out.oy - mid; out.z = out.oz;
    }
    return false;
  }
  if (course.done(i)) {
    const k = course.n - 1;
    out.next = false;
    if (playerGoal(course, k, b, out, 0)) out.kind = GOAL_LAND;
    else {
      out.x = course.gx[k]! + course.nx[k]! * 8;
      out.z = course.gz[k]! + course.nz[k]! * 8;
      out.y = nativeSurface(w, out.x, out.z);
      out.kind = GOAL_HOLD;
    }
    return true;
  }
  const landing = playerGoal(course, i, b, out, how);
  out.kind = landing ? GOAL_LAND : kind === GATE_PASS ? GOAL_PASS : GOAL_POINT;
  if (kind === GATE_PASS) {
    out.nx = course.nx[i]!; out.nz = course.nz[i]!;
    out.hw = course.hw[i]!; out.hh = course.hh[i]!;
  }
  out.next = i + 1 < course.n;
  if (out.next) {
    const j = i + 1, land = course.kind[j] === GATE_LAND;
    out.nextX = course.gx[j]!; out.nextZ = course.gz[j]!;
    out.nextY = course.gy[j]! - (land ? 0 : course.h / 2);
    out.nextLand = land;
  }
  return landing;
}

export function playerGoal(course: Course, i: number, b: Body, out: NativeGoal, how = 0): boolean {
  const kind = course.kind[i]!, gx = course.gx[i]!, gz = course.gz[i]!;
  out.x = gx;
  out.z = gz;
  out.y = course.gy[i]! - (kind === GATE_LAND ? 0 : course.h / 2);
  if (kind === GATE_PASS && (how & PLAYER_FRONT) !== 0) {
    const nx = course.nx[i]!, nz = course.nz[i]!;
    const front = (b.x - gx) * nx + (b.z - gz) * nz, side = Math.abs((b.x - gx) * -nz + (b.z - gz) * nx);
    if (front > -0.25 && (side > course.hw[i]! - course.r * 0.5 || front > 0.5)) {
      out.x = gx - nx * FRONT;
      out.z = gz - nz * FRONT;
    }
  }
  if ((how & PLAYER_RAISE) !== 0 && kind !== GATE_LAND) out.y += 2;
  return kind === GATE_LAND;
}

/** Metres from a body chased where the city player hands its keys to the hand pilot to punch, and takes them back. */
export const STRIKE_NEAR = 3, STRIKE_LEAVE = 6;

/**
 * Whether the hand pilot flies gate `i` of `course` for the city player at `b`: a hover, which it never learned, or a
 * body chased (`chasing`) near enough to punch, nearer to start than to stop. `hold.striking` remembers which.
 */
export function cityHandBack(course: Course, i: number, b: Body, chasing: boolean, hold: { striking: boolean }): boolean {
  if (course.n > 0 && course.kind[Math.min(i, course.n - 1)] === GATE_STOP) return true;
  if (!chasing || course.done(i) || course.kind[i] !== GATE_CATCH) return (hold.striking = false);
  const d = Math.hypot(course.gx[i]! - b.x, course.gy[i]! - b.y, course.gz[i]! - b.z);
  return (hold.striking = d < (hold.striking ? STRIKE_LEAVE : STRIKE_NEAR));
}

/**
 * The city player `player` as `pilot`'s keys (Pilot.directKeys): told each gate by `playerTold`, holding where the last
 * gate was once past it, its view turned no faster than the pilot's fairness allows. `heard` is told each tick flown and
 * the decisions it took. With no player it lets go of every key.
 */
export function cityKeys(player: CityPlayer | null, pilot: Pilot<BodyState, BodyKeys>, heard?: (decisions: number) => void): NonNullable<Pilot<BodyState, BodyKeys>["directKeys"]> {
  const goal = newTold();
  return (w, s, course, gate, tick, keys) => {
    if (!player || course.n === 0) {
      keys.moveX = keys.moveZ = keys.buttons = 0;
      keys.yaw = s.body.yaw;
      keys.pitch = s.pitch;
      return;
    }
    const landing = playerTold(w, course, gate, s.body, goal, 0);
    s.landing = landing && Math.hypot(goal.x - s.body.x, goal.z - s.body.z) <= (course.done(gate) ? 3 : course.radius[gate]!);
    const before = player.decisions;
    Object.assign(keys, player.keys(w, s.body, goal, s.pitch, tick, pilot.fair.turn));
    s.pitch = keys.pitch;
    heard?.(player.decisions - before);
  };
}
