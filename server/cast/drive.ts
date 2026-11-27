// How Cast's people drive: a route over the ground in 4 m cells (roads first, kept to their middle; paving, gravel and
// open ground dearer; water and buildings never), then a driver's keys each tick to follow it (pure pursuit: steer at a
// point ahead along the route, slow for turns, for what is in the way and for the end, stop on the handbrake there).
// The keys go to the vehicle as a player's would (Urban.drive), so the car's own physics carries it. Good enough where
// players watch; out of sight a trip is timed (server/cast/stage.ts). The roads team's lane data replaces the route's
// guess at the road's middle when it ships.

import { GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import type { ArcQuestion, CastWorld, Mover } from "./world.ts";

const CELL = 4;
/** The room a car needs about a route's cell: half a compact's width and a little. */
const CAR_R = 1.4;
/** What a cell beside one a car does not fit in costs more. */
const NEAR_WALL = 2;
/** Cells a route may search: a few hundred metres of city. */
const MOST_CELLS = 40_000;
/** What a cell costs to drive over, by ground class; missing classes are open ground. */
const COST: Record<number, number> = { [GROUND_CLASS.ASPHALT]: 1, [GROUND_CLASS.GRAVEL]: 2.5, [GROUND_CLASS.PAVING]: 4, [GROUND_CLASS.GROUND]: 5, [GROUND_CLASS.SAND]: 8, [GROUND_CLASS.MUD]: 10 };

export interface Route {
  x: number[];
  z: number[];
}

/** A place a route keeps out of: something a car was stopped by. */
export interface Avoid {
  x: number;
  z: number;
  r: number;
  /** A long thing (a car) is kept out of `r` about the line `half` either side of (x, z) along `yaw`. */
  yaw?: number;
  half?: number;
}

/** A route from (x0, z0) to (x1, z1), waypoints about every 8 m, round the places of `avoid`; null if none is found within the search. */
export function route(w: CastWorld, x0: number, z0: number, x1: number, z1: number, avoid: readonly Avoid[] = []): Route | null {
  const pad = 96;
  const minX = Math.max(0, Math.min(x0, x1) - pad), minZ = Math.max(0, Math.min(z0, z1) - pad);
  const cols = Math.ceil((Math.min(w.sizeX, Math.max(x0, x1) + pad) - minX) / CELL), rows = Math.ceil((Math.min(w.sizeZ, Math.max(z0, z1) + pad) - minZ) / CELL);
  if (cols * rows > MOST_CELLS * 4) return null;
  const at = (c: number, r: number) => ({ x: minX + (c + 0.5) * CELL, z: minZ + (r + 0.5) * CELL });
  const costs = new Float32Array(cols * rows).fill(-1), walls = new Int8Array(cols * rows).fill(-1);
  const wall = (c: number, r: number): boolean => {
    if (c < 0 || r < 0 || c >= cols || r >= rows) return false;
    const i = r * cols + c;
    if (walls[i] === -1) {
      const p = at(c, r);
      walls[i] = w.blocked(p.x, p.z, CAR_R) ? 1 : 0;
    }
    return walls[i] === 1;
  };
  const cost = (i: number): number => {
    if (costs[i] !== -1) return costs[i]!;
    const c = i % cols, r = Math.floor(i / cols), p = at(c, r);
    const g = w.ground(p.x, p.z);
    let k = g < 0 || w.water(p.x, p.z) > 0.3 || wall(c, r) ? Infinity : COST[g] ?? COST[GROUND_CLASS.GROUND]!;
    // A road's edge costs more than its middle, so a route keeps off the kerb.
    if (k === 1 && [[CELL, 0], [-CELL, 0], [0, CELL], [0, -CELL]].some(([dx, dz]) => w.ground(p.x + dx!, p.z + dz!) !== GROUND_CLASS.ASPHALT)) k = 1.6;
    // Beside a wall costs more again, so a route keeps a corner's building at more than a car's width.
    if (k !== Infinity && (wall(c + 1, r) || wall(c - 1, r) || wall(c, r + 1) || wall(c, r - 1))) k += NEAR_WALL;
    costs[i] = k;
    return k;
  };
  const cell = (x: number, z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / CELL))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / CELL)));
  const avoided = (i: number): boolean => {
    const p = at(i % cols, Math.floor(i / cols));
    return avoid.some((a) => (a.half ? axisDistance(p.x, p.z, a.x, a.z, a.yaw ?? 0, a.half) : Math.hypot(p.x - a.x, p.z - a.z)) < a.r);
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
      const p = at(c, r), d = Math.hypot(p.x - x1, p.z - z1);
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
  let expanded = 0;
  while (open.length && expanded < MOST_CELLS) {
    // The open cell of least f; a plain scan is enough for a few hundred metres.
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (f[open[k]!]! < f[open[bi]!]!) bi = k;
    const cur = open[bi]!;
    open[bi] = open[open.length - 1]!;
    open.pop();
    if (cur === goal) break;
    expanded++;
    const c = cur % cols, r = Math.floor(cur / cols);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nc = c + dx, nr = r + dz;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const n = nr * cols + nc, k = cost(n);
      if (k === Infinity || (avoid.length && n !== goal && avoided(n))) continue;
      const step = (dx && dz ? Math.SQRT2 : 1) * k;
      if (g[cur]! + step >= g[n]!) continue;
      if (g[n] === Infinity) open.push(n);
      g[n] = g[cur]! + step;
      f[n] = g[n]! + h(n);
      from[n] = cur;
    }
  }
  if (from[goal] === -1 && goal !== start) return null;
  const cells: number[] = [];
  for (let i = goal; i !== -1; i = from[i]!) cells.push(i);
  cells.reverse();
  const out: Route = { x: [], z: [] };
  for (let k = 0; k < cells.length; k += 2) {
    const p = at(cells[k]! % cols, Math.floor(cells[k]! / cols));
    out.x.push(p.x);
    out.z.push(p.z);
  }
  out.x.push(x1);
  out.z.push(z1);
  return out;
}

/** A car as the driver sees it: where it is, its heading (radians, along (sin, cos)), its speed in metres a second, its
 * pid, which its look about it leaves out, and how much of its speed is forward. */
export interface CarState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  self?: number;
  /** Its speed along its heading, less than 0 rolling backward; its speed where not given. */
  along?: number;
}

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

/** Metres a second a driver keeps to in town, and slows to in a turn. */
export const CRUISE = 9, TURNING = 3.5;
/** The vehicle's steer is the negative of moveX (shared/sim/vehicle-body.ts): turning toward a point to the right wants
 * this sign. */
const STEER_SIGN = -1;

/** The keys toward the route's point `look` ahead; with the world, slowing for what its look along the way finds (`sight`). */
export function keys(car: CarState, r: Route, next: number, blocked: boolean, cruise = CRUISE, w?: CastWorld, signedSpeed = false): Keys {
  const last = r.x.length - 1;
  const look = Math.max(5, Math.min(14, car.speed + 5));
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
  if (next >= last && toEnd < 3 && car.speed < 0.8) return { moveX: 0, moveZ: 0, handbrake: true, next, done: true, want: 0 };
  const err = wrap(Math.atan2(tx - car.x, tz - car.z) - car.yaw);
  let steer = Math.max(-1, Math.min(1, err * 1.8));
  let want = cruise * (1 - Math.min(0.75, Math.abs(err) * 0.9));
  want = Math.max(want, Math.min(TURNING, cruise));
  if (next >= last) want = Math.min(want, Math.max(0, toEnd - 1) * 0.6);
  if (blocked) want = 0;
  // Behind it, it backs round rather than circling.
  const reverse = Math.abs(err) > 2.2 && toEnd < 25;
  sight.what = NOTHING;
  if (w && !reverse) {
    let clear = lookAhead(w, car, steer);
    // Something in the way that moves, or a car: it passes by as much as the two need, right of one coming this way and
    // of anything else on its left, left of what is on its right, or the other side where its look finds more room.
    if (sight.what === MOVER) {
      const rx = -Math.cos(car.yaw), rz = Math.sin(car.yaw), side = (sight.x - car.x) * rx + (sight.z - car.z) * rz, need = HALF_W + sight.r + 0.4;
      const first = sight.toward || side < 0 ? 1 : -1;
      let best = steer, most = clear, moved = 0;
      // The least move-over that is enough, and a little more for the way over.
      for (const way of [first, -first]) for (const more of [0, 0.5, 1]) {
        const shift = way > 0 ? Math.max(0, side + need) + more : Math.min(0, side - need) - more;
        if (Math.abs(shift) > PASS_MOST) continue;
        const passing = Math.max(-1, Math.min(1, wrap(Math.atan2(tx + rx * shift - car.x, tz + rz * shift - car.z) - car.yaw) * 1.8));
        const other = lookAhead(w, car, 0, shift);
        if (other > most + 0.5) [best, most, moved] = [passing, other, shift];
        if (other === Infinity) break;
      }
      steer = best;
      clear = lookAhead(w, car, moved === 0 ? steer : 0, moved);
    }
    want = Math.min(want, clear);
  }
  // With its speed's sign, a roll backward is braked by pressing forward; the plain driver presses back, which backs it on.
  const throttle = reverse ? -0.5 : Math.max(-1, Math.min(1, (want - (signedSpeed ? car.along ?? car.speed : car.speed)) * 0.35));
  return { moveX: Math.round(STEER_SIGN * (reverse ? -steer : steer) * 127), moveZ: Math.round(throttle * 127), handbrake: want === 0 && car.speed < 0.5, next, done: false, want };
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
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
  route: Route | null = null;
  next = 0;
  lastX = 0;
  lastZ = 0;
  lastT = 0;
  backUntil = 0;
  /** The arc the decider chose last: its steer and pace, and the tick it holds to; since when what it saw has held it up; its question, made once. */
  arcSteer = 0;
  arcPace = 0;
  arcUntil = -1;
  arcHeld = 0;
  private lastAsked = 0;
  private readonly question: ArcQuestion = {
    car: { x: 0, z: 0, yaw: 0, speed: 0 }, aimX: 0, aimZ: 0, want: 0, steer: 0, cruise: CRUISE, stuck: false, held: 0, ahead: false,
    answer: (steer, pace) => {
      this.arcSteer = steer;
      this.arcPace = pace;
      // Backing is kept to as a stuck car's backing off is: till there is no room behind, or it has backed far enough.
      this.arcUntil = this.lastAsked + (pace < 0 ? Math.round(BACK_S * TICK_HZ) : ARC_HOLD);
      this.stuckX = this.question.car.x;
      this.stuckZ = this.question.car.z;
    },
  };
  /** Whether it looks along its way (lookAhead) and slows and passes for what it finds; and the tick since which what it saw has held it up, or now. */
  sees = false;
  heldSince = 0;
  /** Where it was stopped since it set off, which its routes keep out of. */
  readonly avoid: Avoid[] = [];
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

  /** Starts again: the next turn asks for a route. */
  reset(): void {
    this.route = null;
    this.avoid.length = 0;
    this.retryAt = 0;
    this.wait = RETRY_S;
    this.arcUntil = -1;
  }

  /** One turn toward (tx, tz) at `tick`; `ahead` says whether something is in front of the car. The keys are left in `moveX`, `moveZ` and `handbrake`. */
  turn(w: CastWorld, tick: number, car: CarState, tx: number, tz: number, ahead: (car: CarState) => boolean, cruise?: number): Turn {
    if (!this.route) {
      if (tick < this.retryAt) return "none";
      this.route = route(w, car.x, car.z, tx, tz, this.avoid);
      // Kept out of every way there is: what stopped it may have moved, so it tries the way through again.
      if (!this.route && this.avoid.length) {
        this.avoid.length = 0;
        this.route = route(w, car.x, car.z, tx, tz);
        this.routes++;
      }
      this.routes++;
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
      // It stops backing once there is no room behind, or it has backed far enough.
      if (arcClear(w, car, this.backSteer, -1, 0.5, 0.25) >= 0.25 && Math.hypot(car.x - this.stuckX, car.z - this.stuckZ) < BACK_M) return this.set(Math.round(STEER_SIGN * this.backSteer * 127), -70, false, "back");
      this.backUntil = tick;
    }
    const k = keys(car, this.route, this.next, ahead(car), cruise, this.sees ? w : undefined);
    this.next = k.next;
    if (k.done) return this.set(0, 0, true, "done");
    if (arcs) {
      // With something on its way, it asks the decider which arc to take, and drives on till told.
      const steer = (k.moveX / 127) * STEER_SIGN, room = lookAhead(w, car, steer), seen = sight.what !== NOTHING;
      if (!(room < k.want - 0.5) || car.speed > 0.5) this.arcHeld = tick;
      // Walls are its route's to keep it from; what moves, and cars, the route knows nothing of.
      if (seen && sight.what === MOVER && room < k.want) this.askArc(w, tick, car, k.want, steer, cruise ?? CRUISE, false, (tick - this.arcHeld) / w.rate, true);
    }
    // Held up by what it saw: something built, or a body or a car that does not move, is a way shut, as being stuck is.
    // Only where what it sees is acted on: a point only watched leaves the plain driver as it is.
    const held = (this.sees || (arcs && w.arc!.acts())) && sight.what !== NOTHING && sight.speed < 1 && car.speed < 0.5;
    if (!held) this.heldSince = tick;
    else if (tick - this.heldSince >= (sight.moving ? HELD_MOVING_S : HELD_S) * w.rate) {
      this.stuck(w, tick, car, k.next, sight.x, sight.z, sight.r + HALF_W + CAR_R, sight.yaw, sight.half);
      this.heldSince = tick;
    }
    if (tick - this.lastT >= 2 * w.rate) {
      const moved = Math.hypot(car.x - this.lastX, car.z - this.lastZ);
      // Its speed may read high while it is held against something: how far it went says.
      if (moved < 0.6 && k.want > 1 && this.route) this.stuck(w, tick, car, k.next, car.x + Math.sin(car.yaw) * (HALF_L + AVOID_R), car.z + Math.cos(car.yaw) * (HALF_L + AVOID_R), AVOID_R);
      this.lastX = car.x;
      this.lastZ = car.z;
      this.lastT = tick;
    }
    return this.set(k.moveX, k.moveZ, k.handbrake, "drive");
  }

  /** Puts the question to the decider's steering point. */
  private askArc(w: CastWorld, tick: number, car: CarState, want: number, steer: number, cruise: number, stuck: boolean, held: number, ahead: boolean): void {
    const q = this.question;
    this.lastAsked = tick;
    Object.assign(q.car, car);
    q.aimX = aim.x;
    q.aimZ = aim.z;
    q.want = want;
    q.steer = steer;
    q.cruise = cruise;
    q.stuck = stuck;
    q.held = held;
    q.ahead = ahead;
    w.arc!.ask(q);
  }

  /** On an arc the decider chose: its steer, its pace held by the throttle, stopped with the handbrake; stuck as ever if it goes nowhere. */
  private onArc(w: CastWorld, tick: number, car: CarState, person: boolean): Turn {
    const along = car.along ?? (this.arcPace < 0 ? -car.speed : car.speed);
    if (tick - this.lastT >= 2 * w.rate) {
      const moved = Math.hypot(car.x - this.lastX, car.z - this.lastZ);
      this.lastX = car.x;
      this.lastZ = car.z;
      this.lastT = tick;
      if (moved < 0.6 && Math.abs(this.arcPace) > 1 && this.route) {
        this.arcUntil = tick;
        this.stuck(w, tick, car, this.next, car.x + Math.sin(car.yaw) * (HALF_L + AVOID_R), car.z + Math.cos(car.yaw) * (HALF_L + AVOID_R), AVOID_R);
        return this.set(0, 0, false, "back");
      }
    }
    if (this.arcPace < 0 && (arcClear(w, car, this.arcSteer, -1, 0.5, 0.25) < 0.25 || Math.hypot(car.x - this.stuckX, car.z - this.stuckZ) >= BACK_M)) this.arcUntil = tick;
    // Someone in front of it stops it on an arc too.
    const pace = person && this.arcPace > 0 ? 0 : this.arcPace, throttle = Math.max(-1, Math.min(1, (pace - along) * 0.35));
    return this.set(Math.round(STEER_SIGN * this.arcSteer * 127), Math.round(throttle * 127), pace === 0 && car.speed < 0.5, pace < 0 ? "back" : "drive");
  }

  /** Stuck: it backs off with a steer chosen for the room, and its next route keeps out of (x, z), `r` about. */
  private stuck(w: CastWorld, tick: number, car: CarState, next: number, x: number, z: number, r: number, yaw = 0, half = 0): void {
    const rt = this.route!;
    this.backUntil = tick + Math.round(BACK_S * w.rate);
    this.backSteer = backSteer(w, car, rt.x[next]!, rt.z[next]!);
    if (this.avoid.length >= AVOID_MOST) this.avoid.shift();
    this.avoid.push({ x, z, r, yaw, half });
    this.stuckX = car.x;
    this.stuckZ = car.z;
    this.route = null;
  }

  private set(moveX: number, moveZ: number, handbrake: boolean, turn: Turn): Turn {
    this.moveX = moveX;
    this.moveZ = moveZ;
    this.handbrake = handbrake;
    return turn;
  }
}

/** What a driver's look along its way found last: nothing, something built or something that moves; where, how big
 * (a car along its heading, `half` either side), whether it moves and comes this way, and the speed it lets the car go at. */
export const NOTHING = 0, BUILT = 1, MOVER = 2;
export const sight = { what: NOTHING, x: 0, z: 0, r: 0, yaw: 0, half: 0, moving: false, toward: false, speed: Infinity };
/** Metres a driver moves over at most to pass something, and the metres along in which it does. */
const PASS_MOST = 2.5, SHIFT_M = 6;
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
export function lookAhead(w: CastWorld, car: CarState, steer: number, shift = 0): number {
  const v = car.speed, reach = Math.max(8, 3 + v + (v * v) / (2 * BRAKING)), built = 3 + (v * v) / (2 * BRAKING);
  const bend = Math.tan(steer * MAX_STEER) / WHEELBASE, all = w.movers?.(car.x, car.z, reach + HALF_L + 6, car.self ?? -1) ?? [];
  const fx0 = Math.sin(car.yaw), fz0 = Math.cos(car.yaw);
  near.length = 0;
  for (const m of all) if ((m.x - car.x) * fx0 + (m.z - car.z) * fz0 > -HALF_L - m.r - m.halfLength) near.push(m);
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
    const nx = x + Math.sin(yaw) * HALF_L, nz = z + Math.cos(yaw) * HALF_L;
    for (const m of near) {
      const t = Math.min(2, d / Math.max(2, v)), mx = m.x + m.vx * t, mz = m.z + m.vz * t;
      const gap = m.car ? axisDistance(nx, nz, mx, mz, m.yaw, Math.max(0, m.halfLength - m.r)) : Math.hypot(nx - mx, nz - mz);
      if (gap >= HALF_W + m.r + 0.3) continue;
      // Going its way, it may be followed at its speed.
      const along = Math.max(0, m.vx * fx0 + m.vz * fz0);
      // Followed a second behind at its speed.
      sight.toward = m.vx * fx0 + m.vz * fz0 < -0.5;
      return seen(MOVER, mx, mz, m.r, Math.hypot(m.vx, m.vz) > 0.5, along + Math.sqrt(2 * BRAKING * Math.max(0, d - GAP - along)), m.yaw, Math.max(0, m.halfLength - m.r));
    }
    if (d % 2 === 0 && d <= built && w.blocked(nx, nz, HALF_W)) return seen(BUILT, nx, nz, 0.5, false, Math.sqrt(2 * BRAKING * Math.max(0, d - 1)), 0, 0);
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
/** Ticks a second, for the length of a backing arc, which is set where the world's rate is not at hand. */
const TICK_HZ = 30;

/** A compact's size and steering, which Cast's cars are: half its width and length, its wheelbase and its wheels' most turn. */
export const HALF_W = 0.9, HALF_L = 2, WHEELBASE = 2.5, MAX_STEER = 0.55;
/** The room a probe of `arcClear` asks for about a corner of the car. */
const PROBE = 0.15;
/** Seconds held up by something that does not move, or by something that does, before a driver takes its way as shut. */
const HELD_S = 2, HELD_MOVING_S = 10;
/** The places a driver keeps out of: the last few it was stopped at, and how far about each. */
const AVOID_MOST = 4, AVOID_R = 2;
/** Seconds a stuck car backs off at most, and metres. */
const BACK_S = 2, BACK_M = 3.5;
/** Where an arc of `arcClear` ended, and the car's heading there. */
export const arcEnd = { x: 0, z: 0, yaw: 0 };

/**
 * Metres a car goes along the arc of steer `s` (-1 to 1), forward (`dir` 1) or backing (-1), before the corners of its
 * leading end meet something, up to `most`; where it ends up is left in `arcEnd`.
 */
export function arcClear(w: CastWorld, car: CarState, s: number, dir: 1 | -1, most: number, step = 0.5): number {
  let x = car.x, z = car.z, yaw = car.yaw, went = 0;
  const bend = Math.tan(s * MAX_STEER) / WHEELBASE;
  for (; went + step <= most + 1e-6; went += step) {
    const ny = yaw + dir * step * bend, nx = x + dir * Math.sin(ny) * step, nz = z + dir * Math.cos(ny) * step;
    const fx = Math.sin(ny), fz = Math.cos(ny), ex = nx + dir * fx * HALF_L, ez = nz + dir * fz * HALF_L;
    if (w.blocked(ex, ez, PROBE) || w.blocked(ex - fz * HALF_W, ez + fx * HALF_W, PROBE) || w.blocked(ex + fz * HALF_W, ez - fx * HALF_W, PROBE)) break;
    [x, z, yaw] = [nx, nz, ny];
  }
  arcEnd.x = x;
  arcEnd.z = z;
  arcEnd.yaw = yaw;
  return went;
}

/** Of the last `arcRoom`, the share of its samples on asphalt. */
export const arcGround = { share: 1 };

/**
 * Metres a car goes along the arc of steer `s`, forward or backing, before its leading end meets something built, up to
 * `most`, sampled every `step`; where it ends up is left in `arcEnd`, and how much of it is on asphalt in `arcGround`.
 */
export function arcRoom(w: CastWorld, car: CarState, s: number, dir: 1 | -1, most: number, step = 1.5): number {
  let x = car.x, z = car.z, yaw = car.yaw, went = 0, on = 0, n = 0;
  const bend = Math.tan(s * MAX_STEER) / WHEELBASE;
  for (; went + step <= most + 1e-6; went += step) {
    const ny = yaw + dir * step * bend, nx = x + dir * Math.sin(ny) * step, nz = z + dir * Math.cos(ny) * step;
    if (w.blocked(nx + dir * Math.sin(ny) * HALF_L, nz + dir * Math.cos(ny) * HALF_L, HALF_W)) break;
    [x, z, yaw] = [nx, nz, ny];
    n++;
    if (w.ground(x, z) === GROUND_CLASS.ASPHALT) on++;
  }
  arcEnd.x = x;
  arcEnd.z = z;
  arcEnd.yaw = yaw;
  arcGround.share = n ? on / n : w.ground(car.x, car.z) === GROUND_CLASS.ASPHALT ? 1 : 0;
  return went;
}

/** The steer a stuck car backs off with: of five, one with room for most of BACK_M behind that leaves it facing (tx, tz) best. */
export function backSteer(w: CastWorld, car: CarState, tx: number, tz: number): number {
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
