// How Cast's people drive: a route over the ground in 4 m cells (roads first, kept to their middle; paving, gravel and
// open ground dearer; water and buildings never), then a driver's keys each tick to follow it (pure pursuit: steer at a
// point ahead along the route, slow for turns, for what is in the way and for the end, stop on the handbrake there).
// The keys go to the vehicle as a player's would (Urban.drive), so the car's own physics carries it. Good enough where
// players watch; out of sight a trip is timed (server/cast/stage.ts). The roads team's lane data replaces the route's
// guess at the road's middle when it ships.

import { COMPACT } from "../sim/compact.ts";
import type { VehicleSpec, VehicleSurface } from "../sim/vehicle.ts";
import { ASPHALT, GROUND_CLASS, OFFROAD, PAVING } from "../world/vehicle-surface.ts";
import { holds, steerPace } from "./pace.ts";
import { parkTurn } from "./park.ts";
import { keepSide, legPace, planBrake, planRoute, streetHolds, surfaceAt } from "./plan.ts";
import { pursueAim } from "./pursue.ts";
import { BASE, wishAt, type Style } from "./style.ts";
import type { ArcQuestion, DrivingWorld, Mover } from "./world.ts";

/** What a cell beside one a car does not fit in costs more. */
const NEAR_WALL = 2;
/** What a cell of ground a car cannot pull away on costs: crossed only where there is no other way. */
const STUCK_COST = 40;
/** Cells a route may search: a few hundred metres of city. */
const MOST_CELLS = 40_000;
export interface Route {
  x: number[];
  z: number[];
  /** What a wheel meets at each waypoint, and the most the car may go there (plan.ts); where planned. */
  surf?: VehicleSurface[];
  pace?: number[];
  /** Whether every turn was planned (above town pace), not only those on soft ground. */
  every?: boolean;
}

/**
 * A route search that runs in slices. `run(looks)` goes on until it has looked at that many new cells (worked out their
 * cost, the slow part) and returns true once the search is over; `route()` then gives the route, or null if there is
 * none. `cells` is how many cells it has expanded so far, `looks` how many it has looked at.
 */
export interface RouteSearch {
  readonly cells: number;
  readonly looks: number;
  run(looks: number): boolean;
  route(): Route | null;
}

/** A car's full build where its kind gave one, else a compact's. */
export function specOf(size: CarSize | undefined): VehicleSpec {
  return size && "brake" in size ? (size as VehicleSpec) : COMPACT;
}

/** Whether the traveler can take the whole leg from one point to the next. */
export type PassLeg = (x: number, z: number, tx: number, tz: number) => boolean;

/** A place a route keeps out of: something a car was stopped by. */
export interface Avoid {
  x: number;
  z: number;
  r: number;
  /** A long thing (a car) is kept out of `r` about the line `half` either side of (x, z) along `yaw`. */
  yaw?: number;
  half?: number;
}

/** Extra wheel and street geometry available to the trained driver's ordinary routes. */
export interface RoadRouteGrid {
  stepInCell(x: number, z: number, side: number): boolean;
  streetCost(x: number, z: number, walks: number, lawns: number): number;
}

/**
 * A route from (x0, z0) to (x1, z1), waypoints about every 8 m, round the places of `avoid`; null if none is found within
 * the search. A cell costs the seconds this car takes over it at the pace it makes good on its surface, as a share of
 * that on the surface it starts on, more off the road and on walks as its style says.
 */
export function route(w: DrivingWorld, x0: number, z0: number, x1: number, z1: number, avoid: readonly Avoid[] = [], size: CarSize = COMPACT_SIZE, style: Style = BASE.cruise, cruise = style.wish, pass?: PassLeg, grid?: RoadRouteGrid): Route | null {
  const s = routeSearch(w, x0, z0, x1, z1, avoid, size, style, cruise, pass, grid);
  if (!s) return null;
  s.run(Infinity);
  return s.route();
}

/**
 * Starts the search `route` makes, to be run in slices: a route over 400 m of Miami takes 13 ms, and one that finds no
 * way looks at up to 40,000 cells. It stops only between two cells, so it does the same work in the same order as one
 * run whole and finds the same route. Null if the area between the two points is too big to search.
 */
export function routeSearch(w: DrivingWorld, x0: number, z0: number, x1: number, z1: number, avoided0: readonly Avoid[] = [], size: CarSize = COMPACT_SIZE, style: Style = BASE.cruise, cruise = style.wish, pass?: PassLeg, grid?: RoadRouteGrid): RouteSearch | null {
  if (pass && !pass(x1, z1, x1, z1)) return null;
  // The places to keep out of as they were when it began: its driver may clear its list while the search runs.
  const avoid = avoided0.slice();
  const carR = size.halfWidth + style.room, spec = specOf(size), CELL = style.cell;
  const pad = 96;
  const minX = Math.max(0, Math.min(x0, x1) - pad), minZ = Math.max(0, Math.min(z0, z1) - pad);
  const cols = Math.ceil((Math.min(w.sizeX, Math.max(x0, x1) + pad) - minX) / CELL), rows = Math.ceil((Math.min(w.sizeZ, Math.max(z0, z1) + pad) - minZ) / CELL);
  if (cols * rows > MOST_CELLS * 4) return null;
  // A cell's middle, without making an object for it: the search asks for thousands.
  const cx = (c: number) => minX + (c + 0.5) * CELL, cz = (r: number) => minZ + (r + 0.5) * CELL;
  const costs = new Float32Array(cols * rows).fill(-1), walls = new Int8Array(cols * rows).fill(-1);
  const wall = (c: number, r: number): boolean => {
    if (c < 0 || r < 0 || c >= cols || r >= rows) return false;
    const i = r * cols + c;
    if (walls[i] === -1) {
      const x = cx(c), z = cz(r);
      walls[i] = w.blocked(x, z, carR) || grid?.stepInCell(x, z, CELL) ? 1 : 0;
    }
    return walls[i] === 1;
  };
  let looked = 0;
  const cost = (i: number): number => {
    if (costs[i] !== -1) return costs[i]!;
    looked++;
    const c = i % cols, r = Math.floor(i / cols), x = cx(c), z = cz(r);
    const g = w.ground(x, z);
    let k = Infinity;
    if (g >= 0 && !(w.water(x, z) > 0.3) && !wall(c, r)) {
      const s = surfaceAt(w, x, z), pace = paceOf(s);
      // Ground it cannot pull away on is crossed only where there is no other way, on what it carries onto it.
      let terrain = s.id === "asphalt" ? 1 : s.id === "paving" ? walks : s.id === "ground" ? lawns : style.rough;
      if (grid && s.id !== "asphalt") terrain = Math.max(terrain, grid.streetCost(x, z, walks, lawns));
      k = pace > 0 ? (ref / pace) * terrain : STUCK_COST;
      // A road's edge costs more than its middle, so a route keeps off the kerb.
      const A = GROUND_CLASS.ASPHALT;
      if (s.id === "asphalt" && pace > 0 && (w.ground(x + CELL, z) !== A || w.ground(x - CELL, z) !== A || w.ground(x, z + CELL) !== A || w.ground(x, z - CELL) !== A)) k *= 1.6;
    }
    // Beside a wall costs more again, so a route keeps a corner's building at more than a car's width.
    if (k !== Infinity && (wall(c + 1, r) || wall(c - 1, r) || wall(c, r + 1) || wall(c, r - 1))) k += NEAR_WALL;
    costs[i] = k;
    return k;
  };
  // Seconds are counted against untuned asphalt's, so a cell of it costs 1, as a search's step. A walk or a lawn costs its
  // style's price where its grip is as shipped, and as much more or less as its seconds where a setting moved it.
  const ref = Math.max(0.1, legPace(spec, ASPHALT, style)), walks = (style.walks * legPace(spec, PAVING, style)) / ref, lawns = (style.lawns * legPace(spec, OFFROAD, style)) / ref;
  // A route meets few surfaces: each one's pace is worked out once.
  const met: VehicleSurface[] = [], metPace: number[] = [];
  const paceOf = (s: VehicleSurface): number => {
    for (let i = 0; i < met.length; i++) if (met[i] === s) return metPace[i]!;
    met.push(s);
    metPace.push(legPace(spec, s, style));
    return metPace[metPace.length - 1]!;
  };
  const cell = (x: number, z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / CELL))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / CELL)));
  const avoided = (i: number): boolean => {
    const x = cx(i % cols), z = cz(Math.floor(i / cols));
    for (let k = 0; k < avoid.length; k++) {
      const a = avoid[k]!;
      if ((a.half ? axisDistance(x, z, a.x, a.z, a.yaw ?? 0, a.half) : Math.hypot(x - a.x, z - a.z)) < a.r) return true;
    }
    return false;
  };
  const start = cell(x0, z0);
  // A goal by a wall may stand in a cell whose middle a car does not fit: the free cell nearest it, two cells about, ends the search.
  let goal = cell(x1, z1);
  if (cost(goal) === Infinity) {
    let best = Infinity;
    const gc0 = goal % cols, gr0 = Math.floor(goal / cols);
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
      const c = gc0 + dc, r = gr0 + dr;
      if (c < 0 || r < 0 || c >= cols || r >= rows || cost(r * cols + c) === Infinity) continue;
      const d = Math.hypot(cx(c) - x1, cz(r) - z1);
      if (d < best) [best, goal] = [d, r * cols + c];
    }
  }
  const g = new Float32Array(cols * rows).fill(Infinity), from = new Int32Array(cols * rows).fill(-1);
  const open: number[] = [start];
  const f = new Float32Array(cols * rows).fill(Infinity);
  const gc = goal % cols, gr = Math.floor(goal / cols);
  const h = (i: number) => Math.hypot((i % cols) - gc, Math.floor(i / cols) - gr);
  g[start] = 0;
  f[start] = h(start);
  let expanded = 0, over = false;
  const run = (looks: number): boolean => {
    const stop = looked + looks;
    while (!over && looked < stop) {
      if (!(open.length && expanded < MOST_CELLS)) {
        over = true;
        break;
      }
      step();
    }
    return over;
  };
  /** Takes the open cell of least f and looks at the eight about it. */
  const step = (): void => {
    // The open cell of least f; a plain scan is enough for a few hundred metres.
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (f[open[k]!]! < f[open[bi]!]!) bi = k;
    const cur = open[bi]!;
    open[bi] = open[open.length - 1]!;
    open.pop();
    if (cur === goal) {
      over = true;
      return;
    }
    expanded++;
    const c = cur % cols, r = Math.floor(cur / cols);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nc = c + dx, nr = r + dz;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const n = nr * cols + nc, k = cost(n);
      if (k === Infinity || (avoid.length && n !== goal && avoided(n))) continue;
      const far = (dx && dz ? Math.SQRT2 : 1) * k;
      if (g[cur]! + far >= g[n]!) continue;
      if (pass && !pass(cur === start ? x0 : cx(c), cur === start ? z0 : cz(r), cx(nc), cz(nr))) continue;
      if (g[n] === Infinity) open.push(n);
      g[n] = g[cur]! + far;
      f[n] = g[n]! + h(n);
      from[n] = cur;
    }
  };
  let made: Route | null | undefined;
  return {
    get cells() {
      return expanded;
    },
    get looks() {
      return looked;
    },
    run,
    route: () => (over ? (made === undefined ? (made = found()) : made) : null),
  };
  /** The route the finished search found, laid out and planned, once. */
  function found(): Route | null {
    if (from[goal] === -1 && goal !== start) return null;
    const cells: number[] = [];
    for (let i = goal; i !== -1; i = from[i]!) cells.push(i);
    cells.reverse();
    const out: Route = { x: [], z: [] };
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k]!, next = cells[k + 1];
      if (k % 2 === 1) {
        if (!pass) continue;
        const nx = next === undefined ? x1 : cx(next % cols), nz = next === undefined ? z1 : cz(Math.floor(next / cols));
        if (pass(out.x.at(-1)!, out.z.at(-1)!, nx, nz)) continue;
      }
      out.x.push(pass && k === 0 ? x0 : cx(i % cols));
      out.z.push(pass && k === 0 ? z0 : cz(Math.floor(i / cols)));
    }
    // A goal no car fits at (inside a building): the route ends at the free cell nearest it, and its driver walks the rest.
    if (goal !== cell(x1, z1) && w.blocked(x1, z1, size.halfWidth)) {
      if (out.x.at(-1) !== cx(goal % cols) || out.z.at(-1) !== cz(Math.floor(goal / cols))) {
        out.x.push(cx(goal % cols));
        out.z.push(cz(Math.floor(goal / cols)));
      }
    } else {
      if (pass && !pass(out.x.at(-1)!, out.z.at(-1)!, x1, z1)) return null;
      out.x.push(x1);
      out.z.push(z1);
    }
    if (style.side > 0) {
      const x = pass ? out.x.slice() : out.x, z = pass ? out.z.slice() : out.z;
      keepSide(w, x, z, size.halfWidth, style.side);
      if (!pass || x.every((v, k) => k === 0 ? pass(x0, z0, v, z[k]!) : pass(x[k - 1]!, z[k - 1]!, v, z[k]!))) {
        out.x = x;
        out.z = z;
      }
    }
    out.surf = [];
    out.pace = [];
    out.every = cruise > CRUISE;
    planRoute(w, out.x, out.z, spec, style, out.surf, out.pace, out.every);
    return out;
  }
}

/** A car as the driver sees it: where it is, its heading (radians, along (sin, cos)), its speed in metres a second, its
 * pid, which its look about it leaves out, and how much of its speed is forward. */
export interface CarState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  vx?: number;
  vz?: number;
  /** The last reported static impact in world coordinates and server ticks. */
  lastStaticCrash?: Readonly<{ tick: number; x: number; z: number; nx: number; nz: number }>;
  self?: number;
  /** Its speed along its heading, less than 0 rolling backward; its speed where not given. */
  along?: number;
  /** Its size and steering, from its kind's spec; a compact's where not given. */
  size?: CarSize;
}

/** What a driver needs of a car's build: half its width and length, its wheelbase, and its wheels' most turn in radians. */
export interface CarSize {
  readonly halfWidth: number;
  readonly halfLength: number;
  readonly wheelbase: number;
  readonly maxSteer: number;
}

/** A compact's, which most of Cast's cars are. */
export const COMPACT_SIZE: CarSize = { halfWidth: 0.9, halfLength: 2, wheelbase: 2.5, maxSteer: 0.55 };
/** The room a route keeps about a car past half its width. */
const ROUTE_ROOM = 0.5;

/** A driver's keys for one tick: steer and throttle, -127 to 127, the handbrake, where on the route it is, whether it
 * has arrived (stopped at the end), and the speed it wants. */
export interface Keys {
  moveX: number;
  moveZ: number;
  handbrake: boolean;
  next: number;
  done: boolean;
  want: number;
}

/** The point on the route the last keys steered at. */
export const aim = { x: 0, z: 0 };

/**
 * A driver's own hands in place of `keys()` (a trained driver): the keys for `car` along `route` from waypoint `next`,
 * at `tick`, in the world the driver sees, with the waypoint it has come to, whether it is there, and the metres a second
 * it wants. The route, parking, a quarry's aim, getting unstuck and the outcomes stay the driver's.
 */
export type DrivePolicy = (w: DrivingWorld, tick: number, car: CarState, route: Route, next: number) => Keys;

/** Metres a second a driver keeps to in town, and slows to in a turn. */
export const CRUISE = 9, TURNING = 3.5;
/** The vehicle's steer is the negative of moveX (shared/sim/vehicle-body.ts): turning toward a point to the right wants
 * this sign. */
const STEER_SIGN = -1;

/** Radians off its aim beyond which a driver checks its wheels can turn it to the aim, and the pace it slows to if not. */
const ORBIT_ERR = 1.2, ORBIT_PACE = 1.5;
/** Seconds a driver reacts in: its planned braking starts that much sooner. */
const LEAD_S = 0.3;
/** What a compact holds sideways on asphalt, which TURNING was found for. */
const HOLDS_REF = holds(COMPACT, ASPHALT);

/**
 * The keys toward the route's point `look` ahead, at most `cruise` and what the route's plan lets it go, braking ahead
 * of each waypoint's pace; with the world, slowing for what its look along the way finds (`sight`).
 */
export function keys(car: CarState, r: Route, next: number, blocked: boolean, cruise = CRUISE, w?: DrivingWorld, signedSpeed = false, style: Style = BASE.cruise, behind = w): Keys {
  const last = r.x.length - 1;
  // Coming to a turn its plan slows it for, it looks only as far as that pace would, so it rounds the turn, not cuts it.
  const turnPace = r.every && r.pace ? Math.min(r.pace[Math.min(next, last)]!, r.pace[Math.min(next + 1, last)]!) : Infinity;
  const look = Math.max(5, Math.min(14, Math.min(car.speed, turnPace) + 5));
  while (next < last && Math.hypot(r.x[next]! - car.x, r.z[next]! - car.z) < look) next++;
  let tx = r.x[next]!, tz = r.z[next]!;
  // The point steered at is `look` along the route's leg to the next waypoint, not that waypoint, which cuts corners.
  if (next > 0) {
    const ax = r.x[next - 1]! - car.x, az = r.z[next - 1]! - car.z, dx = tx - r.x[next - 1]!, dz = tz - r.z[next - 1]!;
    const a = dx * dx + dz * dz, b = 2 * (ax * dx + az * dz), c = ax * ax + az * az - look * look, disc = b * b - 4 * a * c;
    if (a > 1e-6 && c <= 0 && disc >= 0) {
      const t = Math.min(1, (-b + Math.sqrt(disc)) / (2 * a));
      tx = r.x[next - 1]! + dx * t;
      tz = r.z[next - 1]! + dz * t;
    }
  }
  aim.x = tx;
  aim.z = tz;
  const toEnd = Math.hypot(r.x[last]! - car.x, r.z[last]! - car.z);
  if (next >= last && toEnd < 3 && car.speed < 0.8) return made(0, 0, true, next, true, 0);
  const err = wrap(Math.atan2(tx - car.x, tz - car.z) - car.yaw);
  let steer = Math.max(-1, Math.min(1, err * 1.8));
  const spec = specOf(car.size), here = r.surf?.[Math.max(0, next - 1)] ?? ASPHALT, brake = planBrake(spec, here, style);
  let want = cruise * (1 - Math.min(0.75, Math.abs(err) * 0.9));
  // Turning, it keeps at least the pace a compact turns at on asphalt, as much less as the ground here holds less.
  // The better of the waypoints either side: a route's first may stand on the walk beside its street. Where the ground
  // holds as a street does, it turns as it always has.
  const grip = Math.max(holds(spec, here), holds(spec, r.surf?.[next] ?? here));
  want = Math.max(want, Math.min(TURNING * (grip >= streetHolds(spec) ? 1 : Math.sqrt(Math.min(1, grip / HOLDS_REF))), cruise));
  // Chasing, well off its aim, a point it could reach only turning tighter than its wheels turn at this pace: it slows
  // till they do, or it would circle its quarry for good.
  if ((style.intent === "chase" || style.intent === "getaway") && Math.abs(err) > ORBIT_ERR) {
    const need = Math.hypot(tx - car.x, tz - car.z) / (2 * Math.sin(Math.min(Math.abs(err), Math.PI / 2)));
    want = Math.min(want, Math.max(ORBIT_PACE, steerPace(spec, need, here.grip)));
  }
  let planned = Infinity;
  if (r.pace) {
    // Braking ahead for each waypoint coming whose plan is slower: what is behind the car no longer counts.
    const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
    for (let k = Math.max(0, next - 2); k <= Math.min(last - 1, next + 2); k++) {
      const dx = r.x[k]! - car.x, dz = r.z[k]! - car.z;
      if (dx * fx + dz * fz < 0) continue;
      planned = Math.min(planned, Math.sqrt(r.pace[k]! * r.pace[k]! + 2 * brake * Math.max(0, Math.hypot(dx, dz) - car.speed * LEAD_S)));
    }
    want = Math.min(want, planned);
  }
  if (next >= last) want = Math.min(want, Math.max(0, toEnd - 1) * 0.6, Math.sqrt(2 * brake * Math.max(0, toEnd - 1)));
  if (blocked) want = 0;
  // Behind it, it backs round rather than circling, where there is room behind to back; else it pulls forward first, a
  // turn in the road in as many moves as it takes.
  const backing = Math.abs(err) > 2.2 && toEnd < 25, roomBehind = backing && behind ? backPace(behind, car, -steer, style, brake) : Math.min(style.back, 1);
  const reverse = backing && roomBehind >= BACK_STILL;
  sight.what = NOTHING;
  if (w && !reverse) {
    let clear = lookAhead(w, car, steer, 0, brake, style.follow);
    // Something in the way that moves, or a car: it passes by as much as the two need, right of one coming this way and
    // of anything else on its left, left of what is on its right, or the other side where its look finds more room.
    if (sight.what === MOVER) {
      const rx = -Math.cos(car.yaw), rz = Math.sin(car.yaw), side = (sight.x - car.x) * rx + (sight.z - car.z) * rz, need = (car.size ?? COMPACT_SIZE).halfWidth + sight.r + 0.4;
      const first = sight.toward || side < 0 ? 1 : -1;
      let best = steer, most = clear, moved = 0;
      // The least move-over that is enough, and a little more for the way over.
      for (const way of [first, -first]) for (const more of [0, 0.5, 1]) {
        const shift = way > 0 ? Math.max(0, side + need) + more : Math.min(0, side - need) - more;
        if (Math.abs(shift) > style.over) continue;
        const passing = Math.max(-1, Math.min(1, wrap(Math.atan2(tx + rx * shift - car.x, tz + rz * shift - car.z) - car.yaw) * 1.8));
        const other = lookAhead(w, car, 0, shift, brake, style.follow);
        if (other > most + 0.5) [best, most, moved] = [passing, other, shift];
        if (other === Infinity) break;
      }
      steer = best;
      clear = lookAhead(w, car, moved === 0 ? steer : 0, moved, brake, style.follow);
    }
    want = Math.min(want, clear);
  }
  // Backing round, it backs no faster than it can see behind to stop; going forward it never presses back on a roll
  // backward, which would back it on blind.
  const along = car.along ?? car.speed;
  let throttle = Math.max(-1, Math.min(1, (want - (signedSpeed ? along : car.speed)) * 0.35));
  if (!reverse && along < -0.5) throttle = Math.max(throttle, Math.min(1, -along * 0.35));
  if (reverse) throttle = backThrottle(roomBehind, along);
  return made(Math.round(STEER_SIGN * (reverse ? -steer : steer) * 127), Math.round(throttle * 127), want === 0 && car.speed < 0.5, next, false, want);
}

/** The keys `keys` returns, one object filled again each call: read them before the next. */
const KEYS: Keys = { moveX: 0, moveZ: 0, handbrake: false, next: 0, done: false, want: 0 };

function made(moveX: number, moveZ: number, handbrake: boolean, next: number, done: boolean, want: number): Keys {
  KEYS.moveX = moveX;
  KEYS.moveZ = moveZ;
  KEYS.handbrake = handbrake;
  KEYS.next = next;
  KEYS.done = done;
  KEYS.want = want;
  return KEYS;
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Something a driver chases or runs from, as it last saw it: where, and its velocity. */
export interface Quarry {
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Metres from its middle to its front or back: a car's half length, a body's radius; a car's where not known. */
  reach?: number;
}

/** A place to park: where the car's middle stops, the way it faces there (radians), and whether it backs in. */
export interface Spot {
  x: number;
  z: number;
  yaw: number;
  back: boolean;
}

/** Seconds a driver waits to ask for a route again after one found none, and the most it waits. */
const RETRY_S = 2, RETRY_MOST_S = 16;

/** What a driver did with its turn: found no route, backed off, drove on, or stopped at the end. */
export type Turn = "none" | "back" | "drive" | "done";

/**
 * A driver's memory between turns: its route and where on it it is, where the car was a moment ago (to know when it is
 * stuck), and until when it backs off. A car barely moved for two seconds backs off a moment and finds its way again.
 */
export class Driver {
  protected routeGrid?: RoadRouteGrid;
  /** Its hands, where they are not `keys()`'s: null for the hand driver. */
  policy: DrivePolicy | null = null;
  route: Route | null = null;
  next = 0;
  lastX = 0;
  lastZ = 0;
  lastT = 0;
  backUntil = 0;
  /** The last tick its backing had room to go on: from it, how long it has waited for someone behind. */
  backWait = 0;
  /** The arc the decider chose last: its steer and pace, and the tick it holds to; since when what it saw has held it up; its question, made once. */
  arcSteer = 0;
  arcPace = 0;
  arcShift = 0;
  /** Where the car was and how it faced when told to pass: the line it moves over to is drawn from there. */
  arcX = 0;
  arcZ = 0;
  arcYaw = 0;
  arcUntil = -1;
  arcHeld = 0;
  private lastAsked = 0;
  private readonly question: ArcQuestion = {
    car: { x: 0, z: 0, yaw: 0, speed: 0 }, aimX: 0, aimZ: 0, want: 0, steer: 0, cruise: CRUISE, style: BASE.cruise, brake: BRAKING, stuck: false, held: 0, ahead: false,
    seen: { x: 0, z: 0, r: 0, yaw: 0, half: 0, along: 0 },
    answer: (steer, pace, shift) => {
      this.arcSteer = steer;
      this.arcPace = pace;
      this.arcShift = shift;
      // Backing is kept to as a stuck car's backing off is: till there is no room behind, or it has backed far enough; a
      // pass till it is past.
      this.arcUntil = this.lastAsked + (pace < 0 ? Math.round(BACK_S * TICK_HZ) : shift !== 0 ? PASS_HOLD : ARC_HOLD);
      this.arcX = this.question.car.x;
      this.arcZ = this.question.car.z;
      this.arcYaw = this.question.car.yaw;
      this.stuckX = this.question.car.x;
      this.stuckZ = this.question.car.z;
    },
  };
  /** Whether it looks along its way (lookAhead) and slows and passes for what it finds; and the tick since which what it saw has held it up, or now. */
  sees = false;
  heldSince = 0;
  /** Where it was stopped since it set off, which its routes keep out of. */
  readonly avoid: Avoid[] = [];
  /** Its route search still running, the goal it is for, and whether it keeps out of nowhere. */
  private seek: RouteSearch | null = null;
  private seekX = 0;
  private seekZ = 0;
  private seekFree = true;
  /** The steer it backs off with, -1 to 1, chosen for the room behind it; where it was stuck. */
  backSteer = 0;
  stuckX = 0;
  stuckZ = 0;
  /** Routes asked for, all told; and, where the last found none, the tick before which it asks no more and the seconds it waits after the next that finds none. */
  routes = 0;
  retryAt = 0;
  wait = RETRY_S;
  /** The keys of the last turn: steer and throttle, -127 to 127, and the handbrake. */
  moveX = 0;
  moveZ = 0;
  handbrake = false;
  /** How it drives: its intent and its character (style.ts). */
  style: Style = BASE.cruise;
  /** What it chases (intent chase) or runs from (getaway), set each turn by whoever gave it the intent. */
  quarry: Quarry | null = null;
  /** Where it parks (intent park). */
  spot: Spot | null = null;
  /** The route constraint for this traveler, including retries after a temporary obstacle clears. */
  pass?: PassLeg | undefined;
  /** The most it goes this turn whatever its style wishes: a chaser's, closing on its quarry. */
  cap = Infinity;
  /** Metres it has driven, and where it was last turn, for its pace's wander. */
  metres = 0;
  private odoX = NaN;
  private odoZ = NaN;

  /** Starts again: the next turn asks for a route. */
  reset(): void {
    this.route = null;
    this.seek = null;
    this.avoid.length = 0;
    this.retryAt = 0;
    this.wait = RETRY_S;
    this.arcUntil = -1;
    this.cap = Infinity;
  }

  /** One turn toward (tx, tz) at `tick`; `ahead` says whether something is in front of the car. The keys are left in `moveX`, `moveZ` and `handbrake`. */
  turn(w: DrivingWorld, tick: number, car: CarState, tx: number, tz: number, ahead: (car: CarState) => boolean, cruise?: number): Turn {
    // Parking near its spot, it drives itself in (park.ts); chasing or getting away, its quarry sets its goal (pursue.ts).
    const intent = this.style.intent;
    if (!((intent === "chase" || intent === "getaway") && this.quarry)) this.cap = Infinity;
    if (intent === "park" && this.spot) {
      const parked = parkTurn(this, w, tick, car);
      if (parked !== null) return parked;
      tx = this.spot.x;
      tz = this.spot.z;
    } else if ((intent === "chase" || intent === "getaway") && this.quarry) {
      pursueAim(this, w, tick, car, tx, tz, GOAL);
      tx = GOAL.x;
      tz = GOAL.z;
    }
    if (!this.route) {
      if (tick < this.retryAt) return "none";
      // Routes are the dearest thing a driver does. A search runs in slices: a world has so many new cells a tick for
      // all its drivers, a driver so many a turn, and one whose search is not over coasts.
      let budget = budgets.get(w);
      if (!budget) budgets.set(w, (budget = { tick: -1, left: 0 }));
      if (tick !== budget.tick) [budget.tick, budget.left] = [tick, LOOKS_A_TICK];
      // A goal that moved off (a quarry's, a walker picked up) is searched for anew.
      if (this.seek && Math.hypot(this.seekX - tx, this.seekZ - tz) > SEEK_SAME_M) this.seek = null;
      const price = this.pass ? 8 : 1;
      if (budget.left < price) return this.press(0, 0, this.pass !== undefined || car.speed < 0.5, "drive");
      if (!this.seek) {
        this.seekFree = this.avoid.length === 0;
        this.seek = routeSearch(w, car.x, car.z, tx, tz, this.avoid, car.size, this.style, cruise ?? this.style.wish, this.pass, this.routeGrid);
        [this.seekX, this.seekZ] = [tx, tz];
        this.routes++;
      }
      let found: Route | null = null;
      if (this.seek) {
        const before = this.seek.looks, over = this.seek.run(Math.floor(Math.min(LOOKS_A_TURN, budget.left) / price));
        budget.left -= price * Math.max(1, this.seek.looks - before);
        if (!over) return this.press(0, 0, this.pass !== undefined || car.speed < 0.5, "drive");
        found = this.seek.route();
        this.seek = null;
      }
      // Kept out of every way there is: what stopped it may have moved, so it tries the way through again.
      if (!found && !this.seekFree) {
        this.avoid.length = 0;
        return this.press(0, 0, car.speed < 0.5, "drive");
      }
      this.route = found;
      this.next = 0;
      this.lastX = car.x;
      this.lastZ = car.z;
      this.lastT = tick;
      if (!this.route) {
        // None now: it asks again later, waiting twice as long each time.
        this.retryAt = tick + Math.round(this.wait * w.rate);
        this.wait = Math.min(RETRY_MOST_S, this.wait * 2);
        return "none";
      }
      this.wait = RETRY_S;
    }
    const arcs = w.arc?.on() ?? false;
    if (arcs && tick < this.arcUntil && w.arc!.acts()) return this.onArc(w, tick, car, ahead(car));
    if (tick < this.backUntil) {
      // It stops backing once there is no room behind, or it has backed far enough; it backs no faster than it sees
      // behind to stop, and where someone is there it waits, then gives the backing up and finds another way.
      if (arcClear(w, car, this.backSteer, -1, 0.5, 0.25) >= 0.25 && Math.hypot(car.x - this.stuckX, car.z - this.stuckZ) < BACK_M) {
        const pace = backPace(w, car, this.backSteer, this.style, this.brakeNow(car)), along = car.along ?? -car.speed;
        if (pace >= BACK_STILL) this.backWait = tick;
        else if (tick - this.backWait >= BACK_WAIT_S * w.rate) this.backUntil = tick;
        if (tick < this.backUntil) return this.press(Math.round(STEER_SIGN * this.backSteer * 127), Math.round(backThrottle(pace, along) * 127), pace < BACK_STILL && Math.abs(along) < 0.5, "back");
      }
      this.backUntil = tick;
    }
    // Its pace wanders along the road as a person's does, about what its style wishes, unless it is told one.
    if (!Number.isNaN(this.odoX)) this.metres += Math.hypot(car.x - this.odoX, car.z - this.odoZ);
    this.odoX = car.x;
    this.odoZ = car.z;
    const sees = this.sees || this.style.sees;
    const k = this.policy ? this.policy(w, tick, car, this.route, this.next) : keys(car, this.route, this.next, ahead(car), Math.min(this.wish(cruise), this.cap), sees ? w : undefined, false, this.style, w);
    this.next = k.next;
    if (k.done) return this.press(0, 0, true, "done");
    if (arcs) {
      // With something on its way, it asks the decider which arc to take, and drives on till told.
      const steer = (k.moveX / 127) * STEER_SIGN, room = lookAhead(w, car, steer, 0, this.brakeNow(car)), seen = sight.what !== NOTHING;
      if (!(room < k.want - 0.5) || car.speed > 0.5) this.arcHeld = tick;
      // Walls are its route's to keep it from; what moves, and cars, the route knows nothing of.
      if (seen && sight.what === MOVER && room < k.want) {
        this.askArc(w, tick, car, k.want, steer, cruise ?? CRUISE, false, (tick - this.arcHeld) / w.rate, true);
        // Till the answer comes, where the point is acted on, it slows for what it saw.
        if (w.arc!.acts()) {
          k.moveZ = Math.round(Math.max(-1, Math.min(1, (Math.min(room, k.want) - (car.along ?? car.speed)) * 0.35)) * 127);
          k.handbrake = room < 0.5 && car.speed < 0.5;
        }
      }
    }
    // Held up by what it saw: something built, or a body or a car that does not move, is a way shut, as being stuck is.
    // Only where what it sees is acted on: a point only watched leaves the plain driver as it is.
    const held = (sees || (arcs && w.arc!.acts())) && sight.what !== NOTHING && sight.speed < 1 && car.speed < 0.5;
    if (!held) this.heldSince = tick;
    else if (tick - this.heldSince >= (sight.moving ? HELD_MOVING_S : HELD_S) * w.rate) {
      const sz = car.size ?? COMPACT_SIZE;
      this.stuck(w, tick, car, k.next, sight.x, sight.z, sight.r + 2 * sz.halfWidth + ROUTE_ROOM, sight.yaw, sight.half);
      this.heldSince = tick;
    }
    if (tick - this.lastT >= 2 * w.rate) {
      const moved = Math.hypot(car.x - this.lastX, car.z - this.lastZ);
      // Its speed may read high while it is held against something: how far it went says.
      const nose = (car.size ?? COMPACT_SIZE).halfLength + AVOID_R;
      if (moved < 0.6 && k.want > 1 && this.route) this.stuck(w, tick, car, k.next, car.x + Math.sin(car.yaw) * nose, car.z + Math.cos(car.yaw) * nose, AVOID_R);
      this.lastX = car.x;
      this.lastZ = car.z;
      this.lastT = tick;
    }
    return this.press(k.moveX, k.moveZ, k.handbrake, "drive");
  }

  /** Metres a second it wishes now: its style's, wandering along the road; a pace it is told is moved as its style moves its intent's. */
  private wish(cruise: number | undefined): number {
    const own = wishAt(this.style, this.metres);
    return cruise === undefined ? own : cruise * (own / BASE[this.style.intent].wish);
  }

  /** m/s² it plans its slowing at on the ground under it now. */
  private brakeNow(car: CarState): number {
    return planBrake(specOf(car.size), this.route?.surf?.[Math.max(0, this.next - 1)] ?? ASPHALT, this.style);
  }

  /** Puts the question to the decider's steering point. */
  private askArc(w: DrivingWorld, tick: number, car: CarState, want: number, steer: number, cruise: number, stuck: boolean, held: number, ahead: boolean): void {
    const q = this.question;
    this.lastAsked = tick;
    Object.assign(q.car, car);
    q.aimX = aim.x;
    q.aimZ = aim.z;
    q.want = want;
    q.steer = steer;
    q.cruise = cruise;
    q.style = this.style;
    q.brake = this.brakeNow(car);
    q.stuck = stuck;
    q.held = held;
    q.ahead = ahead;
    q.seen.x = sight.x;
    q.seen.z = sight.z;
    q.seen.r = sight.r;
    q.seen.yaw = sight.yaw;
    q.seen.half = sight.half;
    q.seen.along = sight.along;
    w.arc!.ask(q);
  }

  /** On an arc the decider chose: its steer, its pace held by the throttle, stopped with the handbrake; stuck as ever if it goes nowhere. */
  private onArc(w: DrivingWorld, tick: number, car: CarState, person: boolean): Turn {
    const along = car.along ?? (this.arcPace < 0 ? -car.speed : car.speed);
    if (tick - this.lastT >= 2 * w.rate) {
      const moved = Math.hypot(car.x - this.lastX, car.z - this.lastZ);
      this.lastX = car.x;
      this.lastZ = car.z;
      this.lastT = tick;
      // A backing arc chosen because the way ahead was shut: what it backed from is ahead, so that is what is kept out.
      if (moved < 0.6 && Math.abs(this.arcPace) > 1 && this.route) {
        this.arcUntil = tick;
        const nose = (car.size ?? COMPACT_SIZE).halfLength + AVOID_R;
        this.stuck(w, tick, car, this.next, car.x + Math.sin(car.yaw) * nose, car.z + Math.cos(car.yaw) * nose, AVOID_R);
        return this.press(0, 0, false, "back");
      }
    }
    if (this.arcPace < 0 && (arcClear(w, car, this.arcSteer, -1, 0.5, 0.25) < 0.25 || Math.hypot(car.x - this.stuckX, car.z - this.stuckZ) >= BACK_M)) this.arcUntil = tick;
    // Passing: it steers for a point PASS_LOOK ahead on the line `shift` to the right of the way it faced when told.
    let steer = this.arcSteer;
    if (this.arcShift !== 0) {
      const fx = Math.sin(this.arcYaw), fz = Math.cos(this.arcYaw), along = (car.x - this.arcX) * fx + (car.z - this.arcZ) * fz + PASS_LOOK;
      const tx = this.arcX + fx * along - fz * this.arcShift, tz = this.arcZ + fz * along + fx * this.arcShift;
      steer = Math.max(-1, Math.min(1, wrap(Math.atan2(tx - car.x, tz - car.z) - car.yaw) * 1.8));
    }
    // Someone in front of it stops it on an arc too, and the end of its route as the plain driver would.
    let pace = person && this.arcPace > 0 ? 0 : this.arcPace;
    if (pace > 0 && this.route) {
      const last = this.route.x.length - 1, toEnd = Math.hypot(this.route.x[last]! - car.x, this.route.z[last]! - car.z);
      if (toEnd < END_SLOW) pace = Math.min(pace, Math.max(0, toEnd - 1) * 0.6);
      if (toEnd < 3) this.arcUntil = tick;
      // It keeps looking along the way it steers: what comes into it since the answer slows it, and asks again.
      const room = lookAhead(w, car, steer, 0, this.brakeNow(car));
      if (room < pace) {
        pace = room;
        this.arcUntil = tick;
      }
    }
    // A backing arc backs no faster than it sees behind to stop.
    if (pace < 0) pace = -Math.min(-pace, backPace(w, car, steer, this.style, this.brakeNow(car)));
    const throttle = pace < 0 ? backThrottle(-pace, along) : Math.max(-1, Math.min(1, (pace - along) * 0.35));
    return this.press(Math.round(STEER_SIGN * steer * 127), Math.round(throttle * 127), (pace === 0 || (pace < 0 && -pace < BACK_STILL)) && car.speed < 0.5, pace < 0 ? "back" : "drive");
  }

  /** Stuck: it backs off with a steer chosen for the room, and its next route keeps out of (x, z), `r` about. */
  private stuck(w: DrivingWorld, tick: number, car: CarState, next: number, x: number, z: number, r: number, yaw = 0, half = 0): void {
    const rt = this.route!;
    this.backUntil = tick + Math.round(BACK_S * w.rate);
    this.backWait = tick;
    this.backSteer = backSteer(w, car, rt.x[next]!, rt.z[next]!);
    // Stopped again where it was stopped before: what stops it there is wider than it was taken for.
    const again = half ? undefined : this.avoid.find((a) => !a.half && Math.hypot(a.x - x, a.z - z) < a.r + 1);
    if (again) again.r = Math.min(AVOID_MOST_R, again.r + AVOID_GROW);
    else {
      if (this.avoid.length >= AVOID_MOST) this.avoid.shift();
      this.avoid.push({ x, z, r, yaw, half });
    }
    this.stuckX = car.x;
    this.stuckZ = car.z;
    this.route = null;
  }

  /** Leaves its keys for this turn, and says what the turn was. */
  press(moveX: number, moveZ: number, handbrake: boolean, turn: Turn): Turn {
    this.moveX = moveX;
    this.moveZ = moveZ;
    this.handbrake = handbrake;
    return turn;
  }
}

/**
 * New cells all the drivers of a world may look at in one tick, and one driver in one turn, so four searches go on at
 * once; and how many each world has left this tick. A cell is about 2.5 us on an M5: 2.5 ms a tick at most. It was four
 * whole routes a tick, up to 27 ms of one tick on Miami. Counted in cells, not time, so the same seed drives the same.
 */
const LOOKS_A_TICK = 1000, LOOKS_A_TURN = 250;
/** Metres a goal may move and the search for it still stand. */
const SEEK_SAME_M = 12;
const budgets = new WeakMap<DrivingWorld, { tick: number; left: number }>();

/** The goal a pursuing driver's quarry gives it this turn. */
const GOAL = { x: 0, z: 0 };

/** What a driver's look along its way found last: nothing, something built or something that moves; where, how big
 * (a car along its heading, `half` either side), whether it moves and comes this way, and the speed it lets the car go at. */
export const NOTHING = 0, BUILT = 1, MOVER = 2;
export const sight = { what: NOTHING, x: 0, z: 0, r: 0, yaw: 0, half: 0, moving: false, toward: false, along: 0, speed: Infinity };
/** Metres along in which a driver moves over to pass something. */
const SHIFT_M = 6;
/** Metres a look behind reaches at most. */
const BACK_LOOK_M = 20;
/** Metres a look along the way reaches at most, whatever the ground: a server may tune grip near nothing. */
const LOOK_MOST_M = 120;
/** Metres a second squared a driver brakes at for what is ahead, and the metres it stops short of it. */
const BRAKING = 5, GAP = 1.5;

/** The distance from (px, pz) to a vehicle's long axis: at (x, z) along `yaw`, `half` metres either side of its middle. */
function axisDistance(px: number, pz: number, x: number, z: number, yaw: number, half: number): number {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), t = Math.max(-half, Math.min(half, (px - x) * fx + (pz - z) * fz));
  return Math.hypot(px - x - fx * t, pz - z - fz * t);
}

/**
 * The most a car may go now and stop, at BRAKING, short of what lies along the arc it steers on, or along a line
 * `shift` metres to its right: something that moves
 * (where it will be by then), or, within its stopping distance, something built. Its reach grows with speed; what it
 * found is left in `sight`.
 */
export function lookAhead(w: DrivingWorld, car: CarState, steer: number, shift = 0, brake = BRAKING, follow = 1): number {
  const v = car.speed, reach = Math.min(LOOK_MOST_M, Math.max(8, 3 + v + (v * v) / (2 * brake))), built = Math.min(LOOK_MOST_M, 3 + (v * v) / (2 * brake));
  const { halfWidth: hw, halfLength: hl, wheelbase, maxSteer } = car.size ?? COMPACT_SIZE;
  const bend = Math.tan(steer * maxSteer) / wheelbase, all = w.movers?.(car.x, car.z, reach + hl + 6, car.self ?? -1) ?? NO_MOVERS;
  const fx0 = Math.sin(car.yaw), fz0 = Math.cos(car.yaw);
  near.length = 0;
  for (const m of all) if ((m.x - car.x) * fx0 + (m.z - car.z) * fz0 > -hl - m.r - m.halfLength) near.push(m);
  let x = car.x, z = car.z, yaw = car.yaw;
  for (let d = 1; d <= reach; d++) {
    if (shift) {
      // Moving over: straight on, `shift` to the right once SHIFT_M along.
      const over = shift * Math.min(1, d / SHIFT_M);
      x = car.x + fx0 * d - fz0 * over;
      z = car.z + fz0 * d + fx0 * over;
    } else {
      yaw += bend;
      x += Math.sin(yaw);
      z += Math.cos(yaw);
    }
    const nx = x + Math.sin(yaw) * hl, nz = z + Math.cos(yaw) * hl;
    for (const m of near) {
      const t = Math.min(2, d / Math.max(2, v)), mx = m.x + m.vx * t, mz = m.z + m.vz * t;
      const gap = m.car ? axisDistance(nx, nz, mx, mz, m.yaw, Math.max(0, m.halfLength - m.r)) : Math.hypot(nx - mx, nz - mz);
      if (gap >= hw + m.r + 0.3) continue;
      // Going its way, it may be followed at its speed.
      const along = Math.max(0, m.vx * fx0 + m.vz * fz0);
      // Followed a second behind at its speed.
      sight.toward = m.vx * fx0 + m.vz * fz0 < -0.5;
      sight.along = m.vx * fx0 + m.vz * fz0;
      return seen(MOVER, mx, mz, m.r, Math.hypot(m.vx, m.vz) > 0.5, along + Math.sqrt(2 * brake * Math.max(0, d - GAP - along * follow)), m.yaw, Math.max(0, m.halfLength - m.r));
    }
    if (d % 2 === 0 && d <= built && w.blocked(nx, nz, hw)) return seen(BUILT, nx, nz, 0.5, false, Math.sqrt(2 * brake * Math.max(0, d - 1)), 0, 0);
  }
  return Infinity;
}

const near: Mover[] = [];

function seen(what: number, x: number, z: number, r: number, moving: boolean, speed: number, yaw: number, half: number): number {
  sight.yaw = yaw;
  sight.half = half;
  sight.what = what;
  sight.x = x;
  sight.z = z;
  sight.r = r;
  sight.moving = moving;
  sight.speed = speed;
  return speed;
}

/** Ticks a driver keeps to a forward arc the decider chose: past its next answer, so a car is never left between two. */
const ARC_HOLD = 18;
/** Ticks a pass is kept to, and the metres ahead on its line a passing driver steers for. */
const PASS_HOLD = 75, PASS_LOOK = 8;
/** Metres from its route's end within which a car on an arc slows as the plain driver does there. */
const END_SLOW = 12;
/** Ticks a second, for the length of a backing arc, which is set where the world's rate is not at hand. */
const TICK_HZ = 30;

/** A compact's size and steering, which Cast's cars are: half its width and length, its wheelbase and its wheels' most turn. */
const NO_MOVERS: readonly Mover[] = [];
/** The room a probe of `arcClear` asks for about a corner of the car. */
const PROBE = 0.15;
/** Seconds held up by something that does not move, or by something that does, before a driver takes its way as shut. */
const HELD_S = 2, HELD_MOVING_S = 10;
/** The places a driver keeps out of: the last few it was stopped at, and how far about each. */
const AVOID_MOST = 4, AVOID_R = 2;
/** Metres a place stopped at again is kept out of more, up to the most. */
const AVOID_GROW = 1.5, AVOID_MOST_R = 6;
/** Seconds a stuck car backs off at most, and metres. */
const BACK_S = 3, BACK_M = 5;
/** Where an arc of `arcClear` ended, and the car's heading there. */
export const arcEnd = { x: 0, z: 0, yaw: 0 };

/**
 * Metres a car goes along the arc of steer `s` (-1 to 1), forward (`dir` 1) or backing (-1), before the corners of its
 * leading end meet something, up to `most`; where it ends up is left in `arcEnd`.
 */
export function arcClear(w: DrivingWorld, car: CarState, s: number, dir: 1 | -1, most: number, step = 0.5): number {
  let x = car.x, z = car.z, yaw = car.yaw, went = 0;
  const { halfWidth: hw, halfLength: hl, wheelbase, maxSteer } = car.size ?? COMPACT_SIZE;
  const bend = Math.tan(s * maxSteer) / wheelbase;
  for (; went + step <= most + 1e-6; went += step) {
    const ny = yaw + dir * step * bend, nx = x + dir * Math.sin(ny) * step, nz = z + dir * Math.cos(ny) * step;
    const fx = Math.sin(ny), fz = Math.cos(ny), ex = nx + dir * fx * hl, ez = nz + dir * fz * hl;
    if (w.blocked(ex, ez, PROBE) || w.blocked(ex - fz * hw, ez + fx * hw, PROBE) || w.blocked(ex + fz * hw, ez - fx * hw, PROBE)) break;
    [x, z, yaw] = [nx, nz, ny];
  }
  arcEnd.x = x;
  arcEnd.z = z;
  arcEnd.yaw = yaw;
  return went;
}

/** m/s below which a car backing has stopped for what is behind; seconds it waits so before it takes another way;
 * metres it stops short of something behind that moves, and of something built; how hard it presses to keep its backing pace. */
const BACK_STILL = 0.2, BACK_WAIT_S = 3, BACK_GAP = 0.8, BUILT_GAP = 0.25, BACK_GAIN = 0.5;
/** Metres a second it inches back at toward a wall it has a little room from. */
const BACK_INCH = 0.5;

/**
 * Metres a second a car may back at along steer `s`: no faster than its style backs, nor than it stops, at `brake`, short
 * of what its look behind finds: something built along the arc, or a body or a car where it will be when the car gets
 * there. It looks as far as its stopping distance at its pace and a little more.
 */
export function backPace(w: DrivingWorld, car: CarState, s: number, style: Style, brake: number): number {
  const most = style.back, v = Math.max(most, -(car.along ?? 0)), reach = Math.min(BACK_LOOK_M, 1.5 + (v * v) / (2 * Math.max(0.5, brake)) + BACK_GAP);
  const { halfWidth: hw, halfLength: hl, wheelbase, maxSteer } = car.size ?? COMPACT_SIZE;
  // Something built stops it a little short; something that moves, by a gap it could step into.
  const built = arcClear(w, car, s, -1, reach, 0.25);
  let free = built + BACK_GAP - BUILT_GAP, mover = false;
  const all = w.movers?.(car.x, car.z, reach + hl + 6, car.self ?? -1) ?? NO_MOVERS;
  if (all.length) {
    const bend = Math.tan(s * maxSteer) / wheelbase;
    let x = car.x, z = car.z, yaw = car.yaw;
    for (let d = 0.5; d <= built + 1e-6; d += 0.5) {
      yaw -= 0.5 * bend;
      x -= Math.sin(yaw) * 0.5;
      z -= Math.cos(yaw) * 0.5;
      const bx = x - Math.sin(yaw) * hl, bz = z - Math.cos(yaw) * hl, t = Math.min(2, d / Math.max(1, v));
      let hit = false;
      for (const m of all) {
        const mx = m.x + m.vx * t, mz = m.z + m.vz * t;
        const gap = m.car ? axisDistance(bx, bz, mx, mz, m.yaw, Math.max(0, m.halfLength - m.r)) : Math.hypot(bx - mx, bz - mz);
        if (gap < hw + m.r + 0.3) hit = true;
      }
      if (hit) {
        free = Math.min(free, d - 0.5);
        mover = true;
        break;
      }
    }
  }
  const pace = Math.min(most, Math.sqrt(2 * Math.max(0.5, brake) * Math.max(0, free - BACK_GAP)));
  // Only a wall near: it inches back while there is a little room; for one who might step in, it waits.
  return !mover && built >= BUILT_GAP ? Math.max(pace, Math.min(most, BACK_INCH)) : pace;
}

/** The throttle that holds a backing pace: back while slower than it, forward (a brake) while faster. */
function backThrottle(pace: number, along: number): number {
  return Math.max(-0.55, Math.min(1, (-pace - along) * BACK_GAIN));
}

/** The steer a stuck car backs off with: of five, one with room for most of BACK_M behind that leaves it facing (tx, tz) best. */
export function backSteer(w: DrivingWorld, car: CarState, tx: number, tz: number): number {
  let best = 0, score = -Infinity;
  for (const s of [0, -0.5, 0.5, -1, 1]) {
    const room = Math.min(1, arcClear(w, car, s, -1, BACK_M) / (BACK_M - 1));
    const facing = Math.cos(wrap(Math.atan2(tx - arcEnd.x, tz - arcEnd.z) - arcEnd.yaw));
    if (2 * room + facing > score) [best, score] = [s, 2 * room + facing];
  }
  return best;
}

/** Whether (x, z) is in front of the car within its stopping distance: a narrow cone, 4 m and 1.2 s of its speed long. */
export function inCone(car: CarState, x: number, z: number): boolean {
  const reach = 4 + car.speed * 1.2;
  const dx = x - car.x, dz = z - car.z, d = Math.hypot(dx, dz);
  return d > 1 && d < reach && Math.abs(wrap(Math.atan2(dx, dz) - car.yaw)) < 0.45;
}

// --- Boats ------------------------------------------------------------------------------------------------------------

/** Metres a side of a cell of the sea's route, the water a boat needs under it, and the metres from land it keeps to. */
const SEA_CELL = 6, DRAFT = 1.2, SHORE_M = 12;
/** Metres about the ends a sea route may search beyond them: room to go round a headland. */
const SEA_PAD = 240;
/** Metres from a target a boat looks for water it can come to. */
export const DOCK_M = 60;

/** Water deep enough for a boat, clear of anything standing in it. */
export function navigable(w: DrivingWorld, x: number, z: number): boolean {
  return x > 4 && z > 4 && x < w.sizeX - 4 && z < w.sizeZ - 4 && w.water(x, z) >= DRAFT && !w.blocked(x, z, 2);
}

/** Water a boat floats in at rest, alongside a quay: shallower and nearer things than it sails through. */
const afloat = (w: DrivingWorld, x: number, z: number) => w.water(x, z) >= DRAFT * 0.75 && !w.blocked(x, z, 1.2);

/** The water nearest (x, z) a boat can come to and lie in, searched outward to DOCK_M; null for none. */
export function waterNear(w: DrivingWorld, x: number, z: number, most = DOCK_M, pass?: PassLeg): { x: number; z: number } | null {
  if (afloat(w, x, z) && (!pass || pass(x, z, x, z))) return { x, z };
  for (let r = 1.5; r <= most; r += 1.5) {
    const n = Math.max(8, Math.round((r * Math.PI * 2) / 3));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      if (afloat(w, px, pz) && (!pass || pass(px, pz, x, z))) return { x: px, z: pz };
    }
  }
  return null;
}

/**
 * A boat's route over the water from (x0, z0) to the water nearest (x1, z1): A* over 6 m cells deep enough to float it,
 * dearer within SHORE_M of land so it keeps off the shore, waypoints every cell. Its own cell may be shallow (alongside a
 * quay). Null where no water reaches, or none within the search.
 */
export function seaRoute(w: DrivingWorld, x0: number, z0: number, x1: number, z1: number, pass?: PassLeg): Route | null {
  const s = seaSearch(w, x0, z0, x1, z1, pass);
  if (!s) return null;
  s.run(Infinity);
  return s.route();
}

/** Starts a boat route search (see seaRoute). Null if no water is near the target or the area is too big to search. */
export function seaSearch(w: DrivingWorld, x0: number, z0: number, x1: number, z1: number, pass?: PassLeg): RouteSearch | null {
  if (pass && !pass(x1, z1, x1, z1)) return null;
  const last = waterNear(w, x1, z1, DOCK_M, pass);
  if (!last) return null;
  // Bound for land (a quay), it comes in along the shore, its side to it, from a point down the shore on its own side.
  let via: { x: number; z: number } | null = null;
  const off = Math.hypot(last.x - x1, last.z - z1);
  if (off > 0.5) {
    const nx = (last.x - x1) / off, nz = (last.z - z1) / off;
    for (const s of [1, -1]) {
      const px = last.x + s * nz * 18 + nx * 2, pz = last.z - s * nx * 18 + nz * 2;
      if (navigable(w, px, pz) && (!pass || pass(px, pz, last.x, last.z)) && (!via || Math.hypot(px - x0, pz - z0) < Math.hypot(via.x - x0, via.z - z0))) via = { x: px, z: pz };
    }
  }
  const end = via ?? last;
  const minX = Math.max(0, Math.min(x0, end.x) - SEA_PAD), minZ = Math.max(0, Math.min(z0, end.z) - SEA_PAD);
  const cols = Math.ceil((Math.min(w.sizeX, Math.max(x0, end.x) + SEA_PAD) - minX) / SEA_CELL), rows = Math.ceil((Math.min(w.sizeZ, Math.max(z0, end.z) + SEA_PAD) - minZ) / SEA_CELL);
  if (cols * rows > MOST_CELLS * 4) return null;
  const at = (i: number) => ({ x: minX + ((i % cols) + 0.5) * SEA_CELL, z: minZ + (Math.floor(i / cols) + 0.5) * SEA_CELL });
  const cell = (x: number, z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / SEA_CELL))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / SEA_CELL)));
  const start = cell(x0, z0), goal = cell(end.x, end.z);
  const cost = (i: number): number => {
    const p = at(i);
    // About its own cell, shallower water will do: it may lie alongside a quay.
    const near = Math.max(Math.abs((i % cols) - (start % cols)), Math.abs(Math.floor(i / cols) - Math.floor(start / cols))) <= 2;
    let k = i === start || i === goal || navigable(w, p.x, p.z) || (near && w.water(p.x, p.z) >= DRAFT * 0.5) ? 1 : Infinity;
    // Near land it costs more, the nearer the dearer: a boat stands off the shore, and comes in only at its ends.
    if (k === 1) {
      for (const d of [SHORE_M, SHORE_M / 2]) if ([[d, 0], [-d, 0], [0, d], [0, -d]].some(([dx, dz]) => w.water(p.x + dx!, p.z + dz!) < DRAFT * 0.5)) k += 1.5;
    }
    return k;
  };
  // A diagonal may not cut a corner of land.
  const edge = (i: number, j: number): boolean => {
    const a = i === start ? { x: x0, z: z0 } : at(i), b = at(j);
    return pass!(a.x, a.z, b.x, b.z);
  };
  const search = new GridSearch(cols, rows, start, goal, cost, true, pass ? edge : undefined);
  return {
    get cells() {
      return search.expanded;
    },
    get looks() {
      return search.looked;
    },
    run: (looks) => search.run(looks),
    route: () => {
      const cells = search.path();
      if (!cells) return null;
      const out: Route = { x: [], z: [] };
      for (let k = 1; k < cells.length; k++) {
        const p = at(cells[k]!);
        out.x.push(p.x);
        out.z.push(p.z);
      }
      for (const p of via ? [via, last] : [last]) {
        if (pass && !pass(out.x.at(-1) ?? x0, out.z.at(-1) ?? z0, p.x, p.z)) return null;
        out.x.push(p.x);
        out.z.push(p.z);
      }
      return out;
    },
  };
}

/**
 * A* over a grid, eight ways, by a cost per cell (Infinity where nothing can go), worked out once per cell and kept. The
 * open list is a binary heap ordered by f, then by the cell further along (larger g), so equal cells come out in the same
 * order on every run. It stops after MOST_CELLS cells. `corners` forbids a diagonal step past a blocked cell.
 */
export class GridSearch {
  /** Cells expanded, and cells whose cost was worked out. */
  expanded = 0;
  looked = 0;
  private readonly costs: Float32Array;
  private readonly g: Float32Array;
  private readonly f: Float32Array;
  private readonly from: Int32Array;
  /** The heap of open cells, and each cell's place in it: -1 not yet open, -2 already expanded. */
  private readonly heap: Int32Array;
  private readonly pos: Int32Array;
  private size = 0;
  private over = false;
  private readonly gc: number;
  private readonly gr: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly start: number;
  private readonly goal: number;
  private readonly price: (i: number) => number;
  private readonly corners: boolean;
  private readonly passEdge: ((from: number, to: number) => boolean) | undefined;

  constructor(cols: number, rows: number, start: number, goal: number, price: (i: number) => number, corners: boolean, passEdge?: (from: number, to: number) => boolean) {
    this.passEdge = passEdge;
    this.cols = cols;
    this.rows = rows;
    this.start = start;
    this.goal = goal;
    this.price = price;
    this.corners = corners;
    const n = cols * rows;
    this.costs = new Float32Array(n).fill(-1);
    this.g = new Float32Array(n).fill(Infinity);
    this.f = new Float32Array(n).fill(Infinity);
    this.from = new Int32Array(n).fill(-1);
    this.heap = new Int32Array(n);
    this.pos = new Int32Array(n).fill(-1);
    this.gc = goal % cols;
    this.gr = Math.floor(goal / cols);
    this.g[start] = 0;
    this.f[start] = this.h(start);
    this.push(start);
  }

  private h(i: number): number {
    return Math.hypot((i % this.cols) - this.gc, Math.floor(i / this.cols) - this.gr);
  }

  private cost(i: number): number {
    const kept = this.costs[i]!;
    if (kept !== -1) return kept;
    this.looked++;
    return (this.costs[i] = this.price(i));
  }

  /** Whether heap cell a comes out before b. */
  private before(a: number, b: number): boolean {
    const fa = this.f[a]!, fb = this.f[b]!;
    return fa < fb || (fa === fb && (this.g[a]! > this.g[b]! || (this.g[a] === this.g[b] && a < b)));
  }

  private push(i: number): void {
    this.heap[this.size] = i;
    this.pos[i] = this.size;
    this.up(this.size++);
  }

  private up(k: number): void {
    const heap = this.heap, pos = this.pos, i = heap[k]!;
    while (k > 0) {
      const parent = (k - 1) >> 1, p = heap[parent]!;
      if (!this.before(i, p)) break;
      heap[k] = p;
      pos[p] = k;
      k = parent;
    }
    heap[k] = i;
    pos[i] = k;
  }

  private pop(): number {
    const heap = this.heap, pos = this.pos, top = heap[0]!, last = heap[--this.size]!;
    pos[top] = -2;
    if (this.size === 0) return top;
    let k = 0;
    for (;;) {
      let child = 2 * k + 1;
      if (child >= this.size) break;
      if (child + 1 < this.size && this.before(heap[child + 1]!, heap[child]!)) child++;
      const c = heap[child]!;
      if (!this.before(c, last)) break;
      heap[k] = c;
      pos[c] = k;
      k = child;
    }
    heap[k] = last;
    pos[last] = k;
    return top;
  }

  /**
   * Goes on until it has looked at `looks` more cells, or expanded eight times that many. True once the search is over:
   * the goal reached, nothing left to expand, or MOST_CELLS expanded.
   */
  run(looks: number): boolean {
    const { cols, rows, g, f, from, pos } = this;
    const lookEnd = this.looked + looks, expandEnd = this.expanded + looks * 8;
    while (!this.over && this.looked < lookEnd && this.expanded < expandEnd) {
      if (this.size === 0 || this.expanded >= MOST_CELLS) {
        this.over = true;
        break;
      }
      const cur = this.pop();
      if (cur === this.goal) {
        this.over = true;
        break;
      }
      this.expanded++;
      const c = cur % cols, r = Math.floor(cur / cols);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nc = c + dx, nr = r + dz;
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const n = nr * cols + nc;
        if (pos[n] === -2) continue;
        const k = this.cost(n);
        if (k === Infinity) continue;
        if (this.corners && dx && dz && (this.cost(r * cols + nc) === Infinity || this.cost(nr * cols + c) === Infinity)) continue;
        const step = (dx && dz ? Math.SQRT2 : 1) * k;
        if (g[cur]! + step >= g[n]! || (this.passEdge && !this.passEdge(cur, n))) continue;
        g[n] = g[cur]! + step;
        f[n] = g[n]! + this.h(n);
        from[n] = cur;
        if (pos[n]! >= 0) this.up(pos[n]!);
        else this.push(n);
      }
    }
    return this.over;
  }

  /** The cells from start to goal, once the search is over; null if the goal was not reached. */
  path(): number[] | null {
    if (!this.over || (this.from[this.goal] === -1 && this.goal !== this.start)) return null;
    const cells: number[] = [];
    for (let i = this.goal; i !== -1; i = this.from[i]!) cells.push(i);
    return cells.reverse();
  }
}

/** Metres a second a boat keeps to, slows to in a turn, and comes in at. */
export const SEA_CRUISE = 11, SEA_TURNING = 4, SEA_IN = 2.5;

/**
 * A helm's keys for one tick along a sea route: as a driver's, but a boat never backs round. It turns where it is,
 * slow, and comes in to the end at walking pace, its throttle astern to stop; at rest there it is in neutral.
 */
export function seaKeys(boat: CarState, r: Route, next: number, blocked: boolean, cruise = SEA_CRUISE): Keys {
  const last = r.x.length - 1;
  const look = Math.max(8, Math.min(24, boat.speed * 1.5 + 8));
  while (next < last && Math.hypot(r.x[next]! - boat.x, r.z[next]! - boat.z) < look) next++;
  const tx = r.x[next]!, tz = r.z[next]!;
  const toEnd = Math.hypot(r.x[last]! - boat.x, r.z[last]! - boat.z);
  if (next >= last && toEnd < 3.5 && boat.speed < 1) return { moveX: 0, moveZ: 0, handbrake: true, next, done: true, want: 0 };
  const err = wrap(Math.atan2(tx - boat.x, tz - boat.z) - boat.yaw);
  const steer = Math.max(-1, Math.min(1, err * 1.5));
  let want = cruise * (1 - Math.min(0.8, Math.abs(err) * 0.7));
  want = Math.max(want, Math.min(SEA_TURNING, cruise));
  // In to the end slowly, from well out (a boat stops slowly, astern), and to a stop in its last metres.
  want = Math.min(want, SEA_IN + Math.max(0, toEnd - 8) * 0.15, Math.max(0, toEnd - 1.5) * 0.6);
  if (blocked) want = 0;
  const throttle = Math.max(-1, Math.min(1, (want - boat.speed) * 0.3));
  return { moveX: Math.round(STEER_SIGN * steer * 127), moveZ: Math.round(throttle * 127), handbrake: false, next, done: false, want };
}
