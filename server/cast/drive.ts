// How Cast's people drive: a route over the ground in 4 m cells (roads first, kept to their middle; paving, gravel and
// open ground dearer; water and buildings never), then a driver's keys each tick to follow it (pure pursuit: steer at a
// point ahead along the route, slow for turns, for what is in the way and for the end, stop on the handbrake there).
// The keys go to the vehicle as a player's would (Urban.drive), so the car's own physics carries it. Good enough where
// players watch; out of sight a trip is timed (server/cast/stage.ts). The roads team's lane data replaces the route's
// guess at the road's middle when it ships.

import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import type { CastWorld } from "./world.ts";

const CELL = 4;
/** The room a car needs about a route's cell: half a compact's width and a little. */
const CAR_R = 1.4;
/** Cells a route may search: a few hundred metres of city. */
const MOST_CELLS = 40_000;
/** What a cell costs to drive over, by ground class; missing classes are open ground. */
const COST: Record<number, number> = { [GROUND_CLASS.ASPHALT]: 1, [GROUND_CLASS.GRAVEL]: 2.5, [GROUND_CLASS.PAVING]: 4, [GROUND_CLASS.GROUND]: 5, [GROUND_CLASS.SAND]: 8, [GROUND_CLASS.MUD]: 10 };

export interface Route {
  x: number[];
  z: number[];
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

/** Starts a road route search from (x0, z0) to (x1, z1). Null if the area between them is too big to search. */
export function routeSearch(w: CastWorld, x0: number, z0: number, x1: number, z1: number): RouteSearch | null {
  const pad = 96;
  const minX = Math.max(0, Math.min(x0, x1) - pad), minZ = Math.max(0, Math.min(z0, z1) - pad);
  const cols = Math.ceil((Math.min(w.sizeX, Math.max(x0, x1) + pad) - minX) / CELL), rows = Math.ceil((Math.min(w.sizeZ, Math.max(z0, z1) + pad) - minZ) / CELL);
  if (cols * rows > MOST_CELLS * 4) return null;
  const at = (c: number, r: number) => ({ x: minX + (c + 0.5) * CELL, z: minZ + (r + 0.5) * CELL });
  const cost = (i: number): number => {
    const p = at(i % cols, Math.floor(i / cols));
    const g = w.ground(p.x, p.z);
    let k = g < 0 || w.water(p.x, p.z) > 0.3 || w.blocked(p.x, p.z, CAR_R) ? Infinity : COST[g] ?? COST[GROUND_CLASS.GROUND]!;
    // A road's edge costs more than its middle, so a route keeps off the kerb.
    if (k === 1 && [[CELL, 0], [-CELL, 0], [0, CELL], [0, -CELL]].some(([dx, dz]) => w.ground(p.x + dx!, p.z + dz!) !== GROUND_CLASS.ASPHALT)) k = 1.6;
    return k;
  };
  const cell = (x: number, z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / CELL))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / CELL)));
  const search = new GridSearch(cols, rows, cell(x0, z0), cell(x1, z1), cost, false);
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
      for (let k = 0; k < cells.length; k += 2) {
        const p = at(cells[k]! % cols, Math.floor(cells[k]! / cols));
        out.x.push(p.x);
        out.z.push(p.z);
      }
      out.x.push(x1);
      out.z.push(z1);
      return out;
    },
  };
}

/** A route from (x0, z0) to (x1, z1), waypoints about every 8 m; null if none is found within the search. */
export function route(w: CastWorld, x0: number, z0: number, x1: number, z1: number): Route | null {
  const s = routeSearch(w, x0, z0, x1, z1);
  if (!s) return null;
  s.run(Infinity);
  return s.route();
}

/** A car as the driver sees it: where it is, its heading (radians, along (sin, cos)), its speed in metres a second. */
export interface CarState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
}

/** A driver's keys for one tick: steer and throttle, -127 to 127, the handbrake, where on the route it is, and whether
 * it has arrived (stopped at the end). */
export interface Keys {
  moveX: number;
  moveZ: number;
  handbrake: boolean;
  next: number;
  done: boolean;
}

/** Metres a second a driver keeps to in town, and slows to in a turn. */
export const CRUISE = 9, TURNING = 3.5;
/** The vehicle's steer is the negative of moveX (shared/sim/vehicle-body.ts): turning toward a point to the right wants
 * this sign. */
const STEER_SIGN = -1;

export function keys(car: CarState, r: Route, next: number, blocked: boolean, cruise = CRUISE): Keys {
  const last = r.x.length - 1;
  const look = Math.max(5, Math.min(14, car.speed + 5));
  while (next < last && Math.hypot(r.x[next]! - car.x, r.z[next]! - car.z) < look) next++;
  const tx = r.x[next]!, tz = r.z[next]!;
  const toEnd = Math.hypot(r.x[last]! - car.x, r.z[last]! - car.z);
  if (next >= last && toEnd < 3 && car.speed < 0.8) return { moveX: 0, moveZ: 0, handbrake: true, next, done: true };
  const err = wrap(Math.atan2(tx - car.x, tz - car.z) - car.yaw);
  const steer = Math.max(-1, Math.min(1, err * 1.8));
  let want = cruise * (1 - Math.min(0.75, Math.abs(err) * 0.9));
  want = Math.max(want, Math.min(TURNING, cruise));
  if (next >= last) want = Math.min(want, Math.max(0, toEnd - 1) * 0.6);
  if (blocked) want = 0;
  // Behind it, it backs round rather than circling.
  const reverse = Math.abs(err) > 2.2 && toEnd < 25;
  const throttle = reverse ? -0.5 : Math.max(-1, Math.min(1, (want - car.speed) * 0.35));
  return { moveX: Math.round(STEER_SIGN * (reverse ? -steer : steer) * 127), moveZ: Math.round(throttle * 127), handbrake: want === 0 && car.speed < 0.5, next, done: false };
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// --- Boats ------------------------------------------------------------------------------------------------------------

/** Metres a side of a cell of the sea's route, the water a boat needs under it, and the metres from land it keeps to. */
const SEA_CELL = 6, DRAFT = 1.2, SHORE_M = 12;
/** Metres about the ends a sea route may search beyond them: room to go round a headland. */
const SEA_PAD = 240;
/** Metres from a target a boat looks for water it can come to. */
export const DOCK_M = 60;

/** Water deep enough for a boat, clear of anything standing in it. */
export function navigable(w: CastWorld, x: number, z: number): boolean {
  return x > 4 && z > 4 && x < w.sizeX - 4 && z < w.sizeZ - 4 && w.water(x, z) >= DRAFT && !w.blocked(x, z, 2);
}

/** Water a boat floats in at rest, alongside a quay: shallower and nearer things than it sails through. */
const afloat = (w: CastWorld, x: number, z: number) => w.water(x, z) >= DRAFT * 0.75 && !w.blocked(x, z, 1.2);

/** The water nearest (x, z) a boat can come to and lie in, searched outward to DOCK_M; null for none. */
export function waterNear(w: CastWorld, x: number, z: number, most = DOCK_M): { x: number; z: number } | null {
  if (afloat(w, x, z)) return { x, z };
  for (let r = 1.5; r <= most; r += 1.5) {
    const n = Math.max(8, Math.round((r * Math.PI * 2) / 3));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
      if (afloat(w, px, pz)) return { x: px, z: pz };
    }
  }
  return null;
}

/**
 * A boat's route over the water from (x0, z0) to the water nearest (x1, z1): A* over 6 m cells deep enough to float it,
 * dearer within SHORE_M of land so it keeps off the shore, waypoints every cell. Its own cell may be shallow (alongside a
 * quay). Null where no water reaches, or none within the search.
 */
export function seaRoute(w: CastWorld, x0: number, z0: number, x1: number, z1: number): Route | null {
  const s = seaSearch(w, x0, z0, x1, z1);
  if (!s) return null;
  s.run(Infinity);
  return s.route();
}

/** Starts a boat route search (see seaRoute). Null if no water is near the target or the area is too big to search. */
export function seaSearch(w: CastWorld, x0: number, z0: number, x1: number, z1: number): RouteSearch | null {
  const last = waterNear(w, x1, z1);
  if (!last) return null;
  // Bound for land (a quay), it comes in along the shore, its side to it, from a point down the shore on its own side.
  let via: { x: number; z: number } | null = null;
  const off = Math.hypot(last.x - x1, last.z - z1);
  if (off > 0.5) {
    const nx = (last.x - x1) / off, nz = (last.z - z1) / off;
    for (const s of [1, -1]) {
      const px = last.x + s * nz * 18 + nx * 2, pz = last.z - s * nx * 18 + nz * 2;
      if (navigable(w, px, pz) && (!via || Math.hypot(px - x0, pz - z0) < Math.hypot(via.x - x0, via.z - z0))) via = { x: px, z: pz };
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
  const search = new GridSearch(cols, rows, start, goal, cost, true);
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
class GridSearch {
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

  constructor(cols: number, rows: number, start: number, goal: number, price: (i: number) => number, corners: boolean) {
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
        if (g[cur]! + step >= g[n]!) continue;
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
  if (next >= last && toEnd < 3.5 && boat.speed < 1) return { moveX: 0, moveZ: 0, handbrake: true, next, done: true };
  const err = wrap(Math.atan2(tx - boat.x, tz - boat.z) - boat.yaw);
  const steer = Math.max(-1, Math.min(1, err * 1.5));
  let want = cruise * (1 - Math.min(0.8, Math.abs(err) * 0.7));
  want = Math.max(want, Math.min(SEA_TURNING, cruise));
  // In to the end slowly, from well out (a boat stops slowly, astern), and to a stop in its last metres.
  want = Math.min(want, SEA_IN + Math.max(0, toEnd - 8) * 0.15, Math.max(0, toEnd - 1.5) * 0.6);
  if (blocked) want = 0;
  const throttle = Math.max(-1, Math.min(1, (want - boat.speed) * 0.3));
  return { moveX: Math.round(STEER_SIGN * steer * 127), moveZ: Math.round(throttle * 127), handbrake: false, next, done: false };
}
