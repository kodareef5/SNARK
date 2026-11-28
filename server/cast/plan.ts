// What a route lets a car do along it: the surface under each waypoint as a wheel reads it, and the most the car may go
// there, from what that surface holds through the turn the route makes there (pace.ts), at the share its driver's
// style drives at, braked for back from every later waypoint. Made once a route; a driver's turn only reads it.

import { ASPHALT, GRAVEL, GROUND_CLASS, MUD, OFFROAD, PAVING, SAND } from "../../shared/world/vehicle-surface.ts";
import type { VehicleSpec, VehicleSurface } from "../../shared/sim/vehicle.ts";
import { brakes, gripPace, holds, pushes, top } from "./pace.ts";
import type { Style } from "./style.ts";
import type { CastWorld } from "./world.ts";

/** The ground's surfaces by class, untuned: for a world that cannot say what a wheel meets. */
const BY_CLASS: readonly VehicleSurface[] = [OFFROAD, ASPHALT, PAVING, GRAVEL, SAND, MUD];

/** What a wheel meets at (x, z). */
export function surfaceAt(w: CastWorld, x: number, z: number): VehicleSurface {
  return w.surface ? w.surface(x, z) : BY_CLASS[w.ground(x, z)] ?? OFFROAD;
}


/**
 * Metres a second a car keeps to on a surface in a straight line: its wish, the most it holds there, and the most it
 * stops from within its style's sight at its style's share of its brakes.
 */
export function straightPace(spec: VehicleSpec, s: VehicleSurface, style: Style, wish = style.wish): number {
  return Math.min(wish, top(spec, s), Math.sqrt(2 * brakes(spec, s) * style.brake * style.sight));
}

/** Metres of a route's last leg under which the waypoint before it is not planned as a turn. */
const END_LEG_M = 6;
/** The share of what paving holds below which ground counts as holding less than a street. */
const STREET_SHARE = 0.98;
/** Metres between turns, and the radius of a turn, in a town as a route prices it. */
const LEG_M = 40, TOWN_R = 10;

/**
 * Metres a second a car makes good over a leg of town on a surface: from a turn's pace up at what its tyres push,
 * and down again at its planned braking, never above its straight pace. 0 where it cannot move there.
 */
export function legPace(spec: VehicleSpec, s: VehicleSurface, style: Style): number {
  const v1 = straightPace(spec, s, style), v0 = Math.min(v1, turnPace(spec, s, TOWN_R, style)), a = pushes(spec, s, v0), b = planBrake(spec, s, style);
  if (!(v1 > 0.1) || !(a > 0.05)) return 0;
  let top = v1, da = (v1 * v1 - v0 * v0) / (2 * a), db = (v1 * v1 - v0 * v0) / (2 * b);
  if (da + db > LEG_M) {
    top = Math.sqrt(v0 * v0 + (2 * LEG_M * a * b) / (a + b));
    da = (top * top - v0 * v0) / (2 * a);
    db = LEG_M - da;
  }
  const t = (top - v0) / a + (top - v0) / b + Math.max(0, LEG_M - da - db) / top;
  return t > 0 ? LEG_M / t : v1;
}

/** Metres a second it keeps through a curve of `radius` on a surface, at its style's share of the grip. */
export function turnPace(spec: VehicleSpec, s: VehicleSurface, radius: number, style: Style): number {
  return radius === Infinity ? Infinity : gripPace(spec, s, radius) * Math.sqrt(style.limit);
}

/** m/s² it plans its slowing at on a surface. */
export function planBrake(spec: VehicleSpec, s: VehicleSurface, style: Style): number {
  return brakes(spec, s) * style.brake;
}

/** The radius of the curve a car takes through a waypoint whose legs are `a` and `b` metres and turn by `turn` radians. */
export function radiusAt(a: number, b: number, turn: number, least: number): number {
  if (turn < 1e-3) return Infinity;
  return Math.max(least, Math.min(a, b) / 2 / Math.tan(Math.min(turn, 3) / 2));
}

/** m/s² below which ground holds less than a street does, for a car of this build. */
export function streetHolds(spec: VehicleSpec): number {
  return holds(spec, PAVING) * STREET_SHARE;
}

/** Metres a road is probed across for its edges, and in steps of; the room kept to the right edge; the least lane. */
const ACROSS_M = 10, ACROSS_STEP = 0.5, EDGE_ROOM = 0.6, LANE_ROOM = 0.8;
/** Radians a waypoint may turn by and still be moved over to its lane: at a sharper turn it keeps the road's middle. */
const LANE_TURN = 0.6;

/**
 * Moves a route's waypoints over to the right half of a road two cars wide or more, by `share` of the way: a driver
 * keeps its side. Its first and last waypoints, and those at sharp turns, stay where they are.
 */
export function keepSide(w: CastWorld, x: number[], z: number[], hw: number, share: number): void {
  const n = x.length, two = 2 * (2 * hw + LANE_ROOM);
  for (let i = 1; i < n - 1; i++) {
    const ax = x[i]! - x[i - 1]!, az = z[i]! - z[i - 1]!, bx = x[i + 1]! - x[i]!, bz = z[i + 1]! - z[i]!;
    if (Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz)) > LANE_TURN) continue;
    const dx = x[i + 1]! - x[i - 1]!, dz = z[i + 1]! - z[i - 1]!, d = Math.hypot(dx, dz);
    if (d < 1e-6) continue;
    // A car's right is (-cos, sin) of its heading: (-dz, dx) of the way it goes.
    const rx = -dz / d, rz = dx / d;
    const right = across(w, x[i]!, z[i]!, rx, rz), left = across(w, x[i]!, z[i]!, -rx, -rz), width = right + left;
    if (width < two) continue;
    const off = Math.min((right - left) / 2 + width / 4, right - hw - EDGE_ROOM) * share;
    x[i] = x[i]! + rx * off;
    z[i] = z[i]! + rz * off;
  }
}

/** Metres of asphalt from (x, z) along (dx, dz). */
function across(w: CastWorld, x: number, z: number, dx: number, dz: number): number {
  let d = 0;
  while (d < ACROSS_M && w.ground(x + dx * (d + ACROSS_STEP), z + dz * (d + ACROSS_STEP)) === GROUND_CLASS.ASPHALT) d += ACROSS_STEP;
  return d;
}

/** The radius of the circle through three points; Infinity where they lie on a line. */
export function circleThrough(x0: number, z0: number, x1: number, z1: number, x2: number, z2: number): number {
  const a = Math.hypot(x1 - x0, z1 - z0), b = Math.hypot(x2 - x1, z2 - z1), c = Math.hypot(x2 - x0, z2 - z0);
  const cross = Math.abs((x1 - x0) * (z2 - z0) - (z1 - z0) * (x2 - x0));
  return cross < 1e-6 ? Infinity : (a * b * c) / (2 * cross);
}

/** A route's surfaces and paces, filled for a car and its style. */
export function planRoute(w: CastWorld, x: readonly number[], z: readonly number[], spec: VehicleSpec, style: Style, surf: VehicleSurface[], pace: number[], everyTurn = true): void {
  const n = x.length, least = spec.wheelbase / Math.tan(spec.maxSteer), street = streetHolds(spec);
  surf.length = pace.length = n;
  for (let i = 0; i < n; i++) surf[i] = surfaceAt(w, x[i]!, z[i]!);
  for (let i = 0; i < n; i++) {
    let v = straightPace(spec, surf[i]!, style, Infinity);
    // In town it plans only the turns on ground that holds less than a street does; in a hurry, every turn.
    // A route's first waypoint is the middle of the car's cell, and its last leg may step back from a cell past the goal: neither is a turn.
    const bend = i > 1 && i < n - 1 && !(i === n - 2 && Math.hypot(x[n - 1]! - x[i]!, z[n - 1]! - z[i]!) < END_LEG_M);
    if (bend && (everyTurn || holds(spec, surf[i]!) < street)) {
      const ax = x[i]! - x[i - 1]!, az = z[i]! - z[i - 1]!, bx = x[i + 1]! - x[i]!, bz = z[i + 1]! - z[i]!;
      const turn = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
      let r = radiusAt(Math.hypot(ax, az), Math.hypot(bx, bz), turn, least);
      // A cell route's steps along a road that runs aslant turn at every waypoint: over two waypoints either side they are straight.
      if (i > 1 && i < n - 2) r = Math.max(r, circleThrough(x[i - 2]!, z[i - 2]!, x[i]!, z[i]!, x[i + 2]!, z[i + 2]!));
      v = Math.min(v, turnPace(spec, surf[i]!, r, style));
    }
    pace[i] = v;
  }
  // Braked for back: each waypoint no faster than it stops from, on its own surface, for the next.
  for (let i = n - 2; i >= 0; i--) {
    const d = Math.hypot(x[i + 1]! - x[i]!, z[i + 1]! - z[i]!);
    pace[i] = Math.min(pace[i]!, Math.sqrt(pace[i + 1]! * pace[i + 1]! + 2 * planBrake(spec, surf[i]!, style) * d));
  }
}
