// Boards the server rides (shared/flight/skate.ts): one of the world's people on a skateboard, given a course, rides it by
// a pilot that presses a player's keys. This row runs just before the vehicles step: each board's state is loaded, what the
// last tick met is told to its pilot, the pilot looks ahead if a look is due and the tick has room, and the keys it chose
// go to the board as its rider's (Urban.drive), so the board's own step carries it. A rider thrown off by a bail gets back
// on once the board has stopped tumbling. Nothing at all is done where nobody is asked to skate.

import { Aim, Course, GATE_PASS } from "../shared/flight/course.ts";
import { RESULT_OK } from "../shared/net/protocol.ts";
import { Budget, Crowd, Pilot } from "../shared/flight/pilot.ts";
import { traitsOf } from "../shared/flight/traits.ts";
import { SkateCraft, SkateKeys, SkateRide, skateMet } from "../shared/flight/skate.ts";
import { measureSkate, type SkateEnvelope } from "../shared/flight/skate-measure.ts";
import { Body } from "../shared/sim/character.ts";
import { F_ALIVE } from "../shared/sim/entities.ts";
import { BAIL, ROLL } from "../shared/sim/skate-state.ts";
import { isSkateboard, type WheelVehicleDefinition } from "../shared/sim/vehicle.ts";
import { capsuleFree, type CollisionWorld } from "../shared/world/collide.ts";
import { castWorld, HIT_NONE, rayHit } from "../shared/world/ray.ts";
import type { Lane } from "./lane.ts";
import type { ServerWorld } from "./world.ts";

/** What the riding needs of the vehicles (server/urban.ts). */
export interface SkateSeats {
  seatNpc(actor: number, vehicle: number, seat?: string): number;
  seatedNpc(actor: number): boolean;
  boardingNpc(actor: number): boolean;
  drive(vehicle: number, moveX: number, moveZ: number, buttons: number): void;
}

/** Metres round a board it looks for bodies in, and ticks between tries to get back on after a bail. */
const SEEN = 24, REBOARD = 10;
/** Points round a circuit's oval. */
const CIRCUIT_POINTS = 12;
/** Metres to either side of a circuit gate's middle it counts as passed: a trick's air may carry the board wide. */
const CIRCUIT_GATE = 5;
/** Metres kept from a person beside its own size: the look checks the crowd only every third tick of its flight. */
const CROWD_MARGIN = 0.2;

/** A board being ridden: its pilot, its rider, and the board as it was before the last step. */
export class Skater {
  readonly board: number;
  readonly gen: number;
  readonly rider: number;
  readonly riderGen: number;
  readonly pilot: Pilot<SkateRide, SkateKeys>;
  craft: SkateCraft;
  /** The board before the last step, and the move it was in, for what that step met. */
  readonly before = new Body();
  stepped = false;
  /** Keys sent last tick. */
  readonly keys = new SkateKeys();
  /** Bails, and the times it got back on. */
  bails = 0;
  reboards = 0;
  /** The tick of the last bail. */
  bailAt = -1000;
  /** Gates of one lap where its course goes round a circuit (two laps of it held), else 0. */
  lap = 0;
  private tryAt = 0;

  constructor(board: number, gen: number, rider: number, riderGen: number, craft: SkateCraft, pilot: Pilot<SkateRide, SkateKeys>) {
    this.board = board;
    this.gen = gen;
    this.rider = rider;
    this.riderGen = riderGen;
    this.craft = craft;
    this.pilot = pilot;
  }

  get course(): Course {
    return this.pilot.course;
  }

  /** Whether it is time to try getting on again. */
  due(tick: number): boolean {
    if (tick < this.tryAt) return false;
    this.tryAt = tick + REBOARD;
    return true;
  }
}

export interface SkateReport {
  boards: number;
  decisions: number;
  steps: number;
  cutCap: number;
  cutLane: number;
  lastSteps: number;
  mostSteps: number;
  /** Steps the crafts took braking a look's end on near a drop, beside the look's own. */
  brakeSteps: number;
  /** Of the look-ahead's steps, those taken from an earlier manoeuvre's run of the same keys instead of stepping. */
  sharedSteps: number;
  /** Microseconds the riding took last tick and in all. */
  lastMicros: number;
  micros: number;
  list: { board: number; rider: number; craft: string; gate: number; gates: number; hand: string; hits: number; bails: number; decisions: number }[];
}

export class Skating {
  private readonly world: ServerWorld;
  private readonly seats: SkateSeats;
  private readonly steps: () => number;
  private readonly ridden = new Map<number, Skater>();
  /** The boards in the order they are ridden, begun one further along each tick so none always comes last to the cap. */
  private readonly order: Skater[] = [];
  private readonly turn: Skater[] = [];
  /** By board, measured once: its envelope, and its crafts getting there and showing off. */
  private readonly crafts = new Map<WheelVehicleDefinition, SkateCraft[]>();
  private readonly crowd = new Crowd();
  private readonly aim = new Aim();
  readonly budget = new Budget();
  private lastSteps = 0;
  private mostSteps = 0;
  private lastMicros = 0;
  private micros = 0;

  constructor(world: ServerWorld, seats: SkateSeats, lane: Lane | null, steps: () => number) {
    this.world = world;
    this.seats = seats;
    this.steps = steps;
    if (lane) this.budget.may = () => lane.may();
  }

  get count(): number {
    return this.ridden.size;
  }

  /**
   * Rides `board` from now on with `rider` on it (seated now if it is not), showing off or not, with an empty course (it
   * stops where it is); null where the board is no skateboard or the rider cannot get on. Its course is the caller's.
   * `own` rides it by a craft of the caller's (the lab's, measured on another board).
   */
  ride(board: number, rider: number, show = false, own?: SkateCraft): Skater | null {
    const ents = this.world.ents, reg = this.world.reg;
    const def = reg.vehicle[ents.kind[board]!];
    if (!isSkateboard(def) || (ents.flags[rider]! & F_ALIVE) === 0) return null;
    if (!this.seats.seatedNpc(rider) && !this.seats.boardingNpc(rider) && this.seats.seatNpc(rider, board, def.seats[0]!.id) !== RESULT_OK) return null;
    const craft = own ?? this.craftsOf(def)[show ? 1 : 0]!, env = craft.env;
    const course = new Course().fit(env.riderR, env.riderH, craft.cruise, craft.climb, craft.accel);
    const pilot = new Pilot(craft, course, env.riderR, env.riderH);
    pilot.prices = { ...pilot.prices, ...craft.looks };
    // Its rider's character, drawn from who it is, so two riders do not ride alike.
    pilot.traits = traitsOf(ents.pid[rider]!);
    const s = new Skater(board, ents.gen[board]!, rider, ents.gen[rider]!, craft, pilot);
    this.stop(board);
    this.ridden.set(board, s);
    this.order.push(s);
    return s;
  }

  /**
   * Sends `s` round and round an oval circuit about (x, z), `long` by `wide` metres, the long way along `yaw` (radians):
   * its points moved into the open and joined by ways a board can ride; two laps are held, so a trick never lacks room.
   * Returns the metres of a lap, or 0 where no circuit fits there.
   */
  circuit(s: Skater, x: number, z: number, yaw: number, long = 34, wide = 18): number {
    const w = this.world, env = s.craft.env, fx = Math.sin(yaw), fz = Math.cos(yaw);
    const points: { x: number; z: number }[] = [];
    for (let i = 0; i < CIRCUIT_POINTS; i++) {
      const a = (i / CIRCUIT_POINTS) * 2 * Math.PI, f = Math.sin(a) * long * 0.5, l = -Math.cos(a) * wide * 0.5;
      const p = openAt(w, env, x + fx * f + fz * l, z + fz * f - fx * l);
      if (!p) return 0;
      points.push(p);
    }
    const xs: number[] = [], zs: number[] = [];
    let way = 0;
    for (let i = 0; i < CIRCUIT_POINTS; i++) {
      const a = points[i]!, b = points[(i + 1) % CIRCUIT_POINTS]!, r = rideRoute(w, env, a.x, a.z, b.x, b.z);
      if (!r) return 0;
      let px = a.x, pz = a.z;
      for (let k = 0; k <= r.x.length; k++) {
        const qx = k < r.x.length ? r.x[k]! : b.x, qz = k < r.z.length ? r.z[k]! : b.z;
        way += Math.hypot(qx - px, qz - pz);
        xs.push(qx);
        zs.push(qz);
        px = qx;
        pz = qz;
      }
    }
    if (2 * xs.length > 64) return 0;
    const c = s.course.clear();
    for (let lap = 0; lap < 2; lap++) {
      for (let i = 0; i < xs.length; i++) {
        const y = rideAt(w, env, xs[i]!, zs[i]!);
        c.add(GATE_PASS, xs[i]!, (y === y ? y : w.hf.heightAt(xs[i]!, zs[i]!)) + 0.9, zs[i]!, 0, 1, CIRCUIT_GATE, 2.5);
      }
    }
    const ents = w.ents;
    c.faceAlong(ents.x[s.board]!, ents.z[s.board]!);
    s.lap = xs.length;
    return Math.round(way);
  }

  /** Riders keep their course when the registry gives their board new handling. */
  retable(): void {
    this.crafts.clear();
    for (const rider of this.order) {
      const ent = rider.board, ents = this.world.ents;
      if (ents.gen[ent] !== rider.gen || !(ents.flags[ent]! & F_ALIVE)) continue;
      const def = this.world.reg.vehicle[ents.kind[ent]!];
      if (!isSkateboard(def) || def === rider.craft.def) continue;
      const craft = this.craftsOf(def)[rider.craft.show > 0 ? 1 : 0]!, env = craft.env;
      rider.craft = craft;
      rider.course.fit(env.riderR, env.riderH, craft.cruise, craft.climb, craft.accel);
      rider.pilot.recraft(craft, env.riderR, env.riderH);
    }
  }

  /** The board `def` as measured on this world's content, made once. */
  envelope(def: WheelVehicleDefinition): SkateEnvelope {
    return this.craftsOf(def)[0]!.env;
  }

  private craftsOf(def: WheelVehicleDefinition): SkateCraft[] {
    let c = this.crafts.get(def);
    if (!c) {
      const env = measureSkate(def, this.world.reg, this.world.structs.parts);
      this.crafts.set(def, (c = [new SkateCraft(env, this.world, 0), new SkateCraft(env, this.world, 1)]));
    }
    return c;
  }

  stop(board: number): void {
    const s = this.ridden.get(board);
    if (!s) return;
    this.ridden.delete(board);
    this.order.splice(this.order.indexOf(s), 1);
  }

  get(board: number): Skater | undefined {
    const s = this.ridden.get(board);
    return s && s.gen === this.world.ents.gen[board] ? s : undefined;
  }

  step(tick: number): void {
    if (this.ridden.size === 0) return;
    const from = performance.now();
    const ents = this.world.ents, budget = this.budget, seats = this.seats;
    budget.left = budget.full = Math.max(0, this.steps());
    const before = budget.steps;
    const order = this.order, n = order.length, turn = this.turn;
    // In turn from one further along each tick, the look most overdue first: the cap goes where it was waited for.
    turn.length = n;
    for (let k = 0; k < n; k++) {
      const s = order[(tick + k) % n]!;
      let at = k;
      for (; at > 0 && turn[at - 1]!.pilot.next > s.pilot.next; at--) turn[at] = turn[at - 1]!;
      turn[at] = s;
    }
    let gone = false;
    for (let k = 0; k < n; k++) {
      const s = turn[k]!;
      const e = s.board, r = s.rider;
      if (ents.gen[e] !== s.gen || (ents.flags[e]! & F_ALIVE) === 0 || ents.gen[r] !== s.riderGen || (ents.flags[r]! & F_ALIVE) === 0) {
        gone = true;
        continue;
      }
      const pilot = s.pilot, now = pilot.now;
      ents.loadBody(e, now.body);
      if (s.lap > 0) {
        // Round a circuit a gate gone wide of is let go once the board is nearer the next than the gate was; a lap done,
        // the course begins again where the board is.
        const c = s.course, b = now.body;
        for (let g = pilot.gate; g + 1 < c.n; g = pilot.gate) {
          const nx = c.gx[g + 1]!, nz = c.gz[g + 1]!;
          if (Math.hypot(b.x - nx, b.z - nz) >= Math.hypot(c.gx[g]! - nx, c.gz[g]! - nz)) break;
          pilot.gate++;
        }
        if (pilot.gate >= s.lap) c.version++;
      }
      if (s.stepped) {
        pilot.struck(skateMet(s.before, now.body, s.craft.graze));
        if (now.body.skate?.move === BAIL && s.before.skate?.move !== BAIL) {
          s.bails++;
          s.bailAt = tick;
        }
        s.craft.after(now, s.keys, s.before.skate?.move ?? ROLL, 0);
      }
      s.before.copy(now.body);
      s.stepped = false;
      if (!seats.seatedNpc(r)) {
        // Thrown off: back on once the board has tumbled and lies still, as a player steps back onto it.
        const still = Math.hypot(now.body.vx, now.body.vz) < 0.5 && tick - s.bailAt > s.craft.env.tumble;
        if (!seats.boardingNpc(r) && still && s.due(tick) && seats.seatNpc(r, e, s.craft.def.seats[0]!.id) === RESULT_OK) s.reboards++;
        continue;
      }
      this.look(s);
      now.left = pilot.done ? 0 : pilot.course.toGo(this.world, pilot.gate, now.body, 0, this.aim);
      const keys = pilot.tick(this.world, tick, this.crowd, budget);
      s.keys.moveX = keys.moveX;
      s.keys.moveZ = keys.moveZ;
      s.keys.buttons = keys.buttons;
      seats.drive(e, keys.moveX, keys.moveZ, keys.buttons);
      s.stepped = true;
    }
    if (gone) for (let k = order.length - 1; k >= 0; k--) {
      const s = order[k]!;
      if (ents.gen[s.board] !== s.gen || (ents.flags[s.board]! & F_ALIVE) === 0 || ents.gen[s.rider] !== s.riderGen || (ents.flags[s.rider]! & F_ALIVE) === 0) this.stop(s.board);
    }
    this.lastSteps = budget.steps - before;
    if (this.lastSteps > this.mostSteps) this.mostSteps = this.lastSteps;
    this.lastMicros = (performance.now() - from) * 1000;
    this.micros += this.lastMicros;
  }

  /** The nearest bodies within SEEN metres of a board, its rider aside; a vehicle as discs that cover its box. */
  private look(s: Skater): void {
    const crowd = this.crowd, ents = this.world.ents, reg = this.world.reg, dims = this.world.dims;
    crowd.clear();
    const x = ents.x[s.board]!, z = ents.z[s.board]!;
    const size = this.world.hf.sizeX / dims.chunksX;
    const c0x = Math.max(0, Math.floor((x - SEEN) / size)), c1x = Math.min(dims.chunksX - 1, Math.floor((x + SEEN) / size));
    const c0z = Math.max(0, Math.floor((z - SEEN) / size)), c1z = Math.min(dims.chunksZ - 1, Math.floor((z + SEEN) / size));
    for (let cz = c0z; cz <= c1z; cz++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        for (let o = ents.chunkHead[cz * dims.chunksX + cx]!; o >= 0; o = ents.next[o]!) {
          if (o === s.board || o === s.rider || (ents.flags[o]! & F_ALIVE) === 0) continue;
          const dx = ents.x[o]! - x, dz = ents.z[o]! - z;
          if (dx * dx + dz * dz > SEEN * SEEN) continue;
          const v = reg.vehicle[ents.kind[o]!];
          if (v) {
            // Discs along its length, each wide enough to cover its slab of the box to the corners.
            const half = v.spec.halfLength, wide = v.spec.halfWidth, yaw = ents.vehicleYaw[ents.vrow[o]!]!;
            const n = Math.max(1, Math.ceil(half / (wide * 0.5))), step = (2 * half) / n, r = Math.hypot(wide, step / 2);
            for (let k = 0; k < n; k++) {
              const at = -half + step * (k + 0.5), cx = ents.x[o]! + Math.sin(yaw) * at, cz = ents.z[o]! + Math.cos(yaw) * at;
              crowd.near((cx - x) * (cx - x) + (cz - z) * (cz - z), cx, ents.y[o]!, cz, ents.vx[o]!, ents.vy[o]!, ents.vz[o]!, r, v.spec.height);
            }
            continue;
          }
          const p = reg.move[ents.kind[o]!];
          if (p) crowd.near(dx * dx + dz * dz, ents.x[o]!, ents.y[o]!, ents.z[o]!, ents.vx[o]!, ents.vy[o]!, ents.vz[o]!, p.radius + CROWD_MARGIN, p.height);
        }
      }
    }
  }

  report(): SkateReport {
    const b = this.budget, list: SkateReport["list"] = [];
    for (const s of this.order) {
      const p = s.pilot, c = p.counts;
      list.push({ board: s.board, rider: s.rider, craft: s.craft.name, gate: p.gate, gates: p.course.n, hand: p.hand >= 0 ? p.craft.manoeuvres[p.hand]!.name : "", hits: c.hits, bails: s.bails, decisions: c.decisions });
    }
    return {
      boards: this.ridden.size, decisions: b.decisions, steps: b.steps, cutCap: b.cutCap, cutLane: b.cutLane, lastSteps: this.lastSteps, mostSteps: this.mostSteps,
      brakeSteps: [...this.crafts.values()].reduce((n, c) => n + c[0]!.brakeSteps + c[1]!.brakeSteps, 0),
      sharedSteps: [...this.crafts.values()].reduce((n, c) => n + c[0]!.sharedSteps + c[1]!.sharedSteps, 0), lastMicros: Math.round(this.lastMicros), micros: Math.round(this.micros), list,
    };
  }
}

/** Metres of a route's cell, and the most cells it searches. */
const CELL = 2, MOST_CELLS = 60_000;
/** The share of a tap's rise a step between two cells may be, to be popped with room. */
const POP_SHARE = 0.8;

/** The height a board would ride on at (x, z): what is under it near the ground, or NaN where a rider would not fit. */
function rideAt(w: CollisionWorld, env: SkateEnvelope, x: number, z: number): number {
  const ground = w.hf.heightAt(x, z), top = castWorld(w, x, ground + 1.2, z, 0, -1, 0, 2.2, true) !== HIT_NONE ? ground + 1.2 - rayHit.t : ground;
  // A floor a tap's pop reaches from the ground, with the rider's capsule and some room free over it.
  if (top - ground > env.tapRise || !capsuleFree(w, x, top + 0.25, z, env.riderR + 0.3, env.riderH - 0.25)) return NaN;
  return top;
}

/** The nearest point to (x, z), out to 40 m, where a board rides with room, or null. */
export function openAt(w: CollisionWorld, env: SkateEnvelope, x: number, z: number): { x: number; z: number } | null {
  const hf = w.hf;
  for (let d = 0; d <= 40; d += 1) {
    const steps = d === 0 ? 1 : Math.ceil(2 * Math.PI * d);
    for (let i = 0; i < steps; i++) {
      const px = x + d * Math.sin((i / steps) * 2 * Math.PI), pz = z + d * Math.cos((i / steps) * 2 * Math.PI);
      if (px < 4 || pz < 4 || px > hf.sizeX - 4 || pz > hf.sizeZ - 4) continue;
      if (rideAt(w, env, px, pz) === rideAt(w, env, px, pz) && rideAt(w, env, px + 1.5, pz) === rideAt(w, env, px + 1.5, pz) && rideAt(w, env, px, pz + 1.5) === rideAt(w, env, px, pz + 1.5)) return { x: px, z: pz };
    }
  }
  return null;
}

/**
 * A way a board can ride from (x0, z0) to (x1, z1) over 2 m cells: open cells where a rider fits, a step between two
 * cells no taller than a kerb it can pop: waypoints every 8 m and at each turn, the end left out.
 */
export function rideRoute(w: CollisionWorld, env: SkateEnvelope, x0: number, z0: number, x1: number, z1: number): { x: number[]; z: number[] } | null {
  const pad = 40, minX = Math.max(4, Math.min(x0, x1) - pad), minZ = Math.max(4, Math.min(z0, z1) - pad);
  const hf = w.hf;
  const cols = Math.ceil((Math.min(hf.sizeX - 4, Math.max(x0, x1) + pad) - minX) / CELL), rows = Math.ceil((Math.min(hf.sizeZ - 4, Math.max(z0, z1) + pad) - minZ) / CELL);
  const n = cols * rows, height = new Float64Array(n).fill(Infinity), g = new Float64Array(n).fill(Infinity), from = new Int32Array(n).fill(-1);
  const at = (i: number) => ({ x: minX + ((i % cols) + 0.5) * CELL, z: minZ + (Math.floor(i / cols) + 0.5) * CELL });
  const top = (i: number): number => {
    if (height[i] === Infinity) { const p = at(i); height[i] = rideAt(w, env, p.x, p.z); }
    return height[i]!;
  };
  const cell = (x: number, z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / CELL))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / CELL)));
  const start = cell(x0, z0), goal = cell(x1, z1), gc = goal % cols, gr = Math.floor(goal / cols);
  const open: number[] = [start], f = new Float64Array(n).fill(Infinity);
  g[start] = 0;
  f[start] = Math.hypot((start % cols) - gc, Math.floor(start / cols) - gr);
  let expanded = 0;
  while (open.length && expanded < MOST_CELLS) {
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (f[open[k]!]! < f[open[bi]!]!) bi = k;
    const cur = open[bi]!;
    open[bi] = open[open.length - 1]!;
    open.pop();
    if (cur === goal) break;
    expanded++;
    const c = cur % cols, r = Math.floor(cur / cols), h = top(cur);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nc = c + dx, nr = r + dz;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const m = nr * cols + nc, hm = top(m);
      if (hm !== hm || (h === h && Math.abs(hm - h) > POP_SHARE * env.tapRise)) continue;
      // A wall thinner than a cell stands between two open ones: the way between them is looked at too.
      const p = at(cur), q = at(m);
      if (g[cur]! + 1 < g[m]! && rideAt(w, env, (p.x + q.x) / 2, (p.z + q.z) / 2) !== rideAt(w, env, (p.x + q.x) / 2, (p.z + q.z) / 2)) continue;
      // A step a kerb's height or more wants a pop: dearer than rolling.
      const step = (dx && dz ? Math.SQRT2 : 1) * (1 + (h === h && Math.abs(hm - h) > env.stepStops ? 3 : 0));
      if (g[cur]! + step >= g[m]!) continue;
      if (g[m] === Infinity) open.push(m);
      g[m] = g[cur]! + step;
      f[m] = g[m]! + Math.hypot(nc - gc, nr - gr);
      from[m] = cur;
    }
  }
  if (from[goal] === -1) return null;
  const cells: number[] = [];
  for (let i = goal; i !== -1; i = from[i]!) cells.push(i);
  cells.reverse();
  const out = { x: [] as number[], z: [] as number[] };
  // Every fourth cell, and every cell where the way turns, so a line between two waypoints never cuts a wall's end.
  let last = 0;
  for (let k = 1; k < cells.length - 2; k++) {
    const d0 = cells[k]! - cells[k - 1]!, d1 = cells[k + 1]! - cells[k]!;
    if (k - last < 4 && d0 === d1) continue;
    last = k;
    const p = at(cells[k]!);
    out.x.push(p.x);
    out.z.push(p.z);
  }
  return out;
}
