// Parking: a driver near its spot takes the car in itself, forwards or backing, at a creep, and stops on it facing as
// the spot says. Far from it, it drives there as to any goal.
//
// Within TAKE_M of the spot it stops and plans the whole way in: a search over short arcs forwards and backing (hybrid
// A*) in a window about car and spot, round what is built (w.blocked) and the cars and bodies standing there
// (w.movers), each arc's end tried for a Reeds-Shepp curve onto the spot exactly. It then follows that path with the
// keys alone, slowing to a creep for the end of each move, stopping at each change of direction to turn the wheels
// and change gear, and planning again where it has drifted off the path, where something moving stands in its way,
// or where it ends off the spot. The arcs are planned at the curvature the wheels give at a creep (with the yaw
// damping's understeer) and short of full lock, so the following has some steer to spare.

import type { VehicleSpec } from "../../shared/sim/vehicle.ts";
import { specOf, type CarState, type Driver, type Spot, type Turn } from "./drive.ts";
import type { CastWorld } from "./world.ts";

/** Experiments only: parking left to the ordinary driver. */
const OFF = process.env.CAST_PARK === "off";
const DEBUG = process.env.CAST_PARK === "debug";
const TURN_MS: number[] = [];
/** Metres from the spot within which a driver parks the car itself, and beyond which it gives the spot up. */
const TAKE_M = 45, LEAVE_M = 70;
/** The search: cells of its window in metres, headings, most cells and nodes, metres an arc runs, metres about car and spot. */
const CELL = 0.5, FINE = 0.25, HEADINGS = 72, MOST_CELLS = 16384, NODES = 40000, STEP = 0.8, PAD = 8;
/** Near the spot, where the room is: arcs this long at most, and cells twice as fine; headings too where a first search found nothing. */
const NEAR_M = 7, NEAR_STEP = 0.5, FINER = 2;
/** The estimate's extra for a node without this much more room than the margin about it: it hurries the search out of a tight spot. */
const SNUG_M = 0.5, SNUG = 10;
/** An arc is driven a fifth of a metre at a time until it would touch, and kept if it went this far. */
const SUB = 0.2, LEAST = 0.2;
/** Slots of the table of cells and headings reached. */
const SLOTS = 1 << 17;
/** What a path costs past its metres: backing (a share more), each change of direction, a turn of the wheel, a wheel off the spot's ground, entering the spot the wrong way. */
const REV = 2, CUSP = 4, WHEEL = 0.4, OFF_GROUND = 2, WRONG_WAY = 25;
/** The heuristic's weight, and expansions searched on once a way in is found. */
const GREED = 1.4, AFTER = Number(process.env.PARK_AFTER ?? "300");
/** Share of the creep's full-lock curvature a plan uses. */
const LOCK = 0.86;
/** Room kept about the car where the spot allows: tried largest first. */
const MARGINS = [0.3, 0.25, 0.2, 0.15, 0.1, 0.06, 0.02];
/** The most room kept at the car's ends: it stops to a few centimetres, but wanders sideways more. */
const END_M = 0.2;
/** The room a last search keeps, where none was found with the spot's own. */
const TIGHT_M = 0.15;
/** Metres a car backs at most in one move of a curve. */
const BACK_MOST = 15;
/** Reeds-Shepp curves are tried from arcs' ends within this of the spot. */
const SHOT_M = 18, SHOT_TRIES = 4;
/** Metres about a start that touches something within which the path may touch it too. */
const LOOSE_M = 1.7;
/** Metres apart the path's samples are, and the most of them. */
const DS = 0.1, PATH_MOST = 3000, SEGS = 64;
/** Speeds: on a long straight forward move, at a creep, backing, and the slowing it plans to stop at (m/s²). */
const FAR_V = 4, CREEP_V = 1.5, BACK_V = 1.2, EASE = 0.8;
/** Following gains: per metre off the path squared, and per radian of heading; seconds the wheels lag. */
const K_OFF = 0.7, K_HEAD = 1.6, LAG_S = 0.4;
/** m/s through a sharp change of the path's curvature, where the wheels take a while to swing. */
const SWING_V = 0.6;
/** Seconds stopped at a change of direction: the wheels turn and the gearbox changes (its cooldown is 0.65 s). */
const CUSP_S = 0.75;
/** Off the path by more than these, it plans again: on a move, at a change of direction. */
const DRIFT_M = 0.5, DRIFT_RAD = 0.35, CUSP_M = 0.15, CUSP_RAD = 0.08;
/** Parked when this near the spot: metres and radians. Past them it tries again, at most FIXES times. */
const GOOD_M = 0.25, GOOD_RAD = 0.08, FIXES = 2;
/** Plans a park may make, all told, and seconds it waits for something in its way before planning round it. */
const PLANS = 8, WAIT_S = 4;

const IDLE = 0, STOP = 1, CUSPING = 2, FOLLOW = 3, DONE = 4, PLANNING = 5;
/** Arcs' ends a plan expands a turn, the car held still meanwhile, at most a search and a park all told; seconds a plan another driver left unfinished blocks the search. */
const EXPAND_TURN = 20, EXPAND_MOST = 2000, PARK_MOST = 6000, ABANDONED_S = 2;
/** Questions to the world that cost a turn's budget as much as an arc's end. */
const ASKS_EACH = 20, POSES_EACH = 40;

/** A driver's park: what it is doing, the path it follows (rear axle, heading, curvature, direction), where it is on it. */
class Park {
  phase = IDLE;
  sx = NaN;
  sz = NaN;
  syaw = NaN;
  sback = false;
  n = 0;
  ds = DS;
  readonly px = new Float64Array(PATH_MOST);
  readonly pz = new Float64Array(PATH_MOST);
  readonly pyaw = new Float64Array(PATH_MOST);
  readonly pk = new Float64Array(PATH_MOST);
  readonly pd = new Int8Array(PATH_MOST);
  /** The last sample of each move. */
  readonly ends = new Int32Array(SEGS);
  segs = 0;
  seg = 0;
  idx = 0;
  until = 0;
  plans = 0;
  fixes = 0;
  /** Since when it has been held up by something in its way, and where it last moved from and when. */
  heldSince = -1;
  lastX = 0;
  lastZ = 0;
  lastT = 0;
  lastTick = -1;
  dir = 1;
  /** Milliseconds its plan has taken so far; in debugging, its turns and the most one took. */
  planned = 0;
  expanded = 0;
  planTurns = 0;
  planMost = 0;

  restart(s: Spot): void {
    this.phase = IDLE;
    this.sx = s.x;
    this.sz = s.z;
    this.syaw = s.yaw;
    this.sback = s.back;
    this.plans = this.fixes = this.n = this.segs = this.expanded = 0;
    this.heldSince = -1;
  }
}

const parks = new WeakMap<Driver, Park>();

/** The car's geometry as a plan reads it: half sizes, metres from rear axle to middle, the wheelbase with the creep's understeer, the curvature planned at. */
const car0 = { hw: 0, hl: 0, back: 0, wb: 0, k: 0, track: 0, steer: 0, steerSpeed: 18 };

function geometry(spec: VehicleSpec): void {
  const wb = spec.wheelbase, a = spec.axles?.[0]?.z ?? wb / 2, b = -(spec.axles?.[1]?.z ?? -wb / 2);
  // The yaw damping's slip turns a car wider than its wheels say: as pace.ts's understeer, unfitted, as a creep measures.
  const iy = ((wb * wb + spec.track * spec.track) / 12) * (spec.yawInertia ?? 1.2);
  const under = (iy * (spec.yawDamping ?? 0.8) * (1 / a + 1 / b)) / (spec.corneringStiffness ?? 7);
  car0.hw = spec.halfWidth;
  car0.hl = spec.halfLength;
  car0.back = b;
  car0.wb = a + b + under;
  car0.steer = spec.maxSteer;
  car0.steerSpeed = spec.steerSpeed ?? 18;
  car0.k = (LOCK * spec.maxSteer) / (car0.wb + 0.1);
  car0.track = spec.track;
}

/** The keys for this turn where the driver parks the car itself (left on the driver by `press`), or null to drive on to the spot. */
export function parkTurn(d: Driver, w: CastWorld, tick: number, car: CarState): Turn | null {
  if (OFF) return null;
  const spot = d.spot!;
  let p = parks.get(d);
  if (!p) parks.set(d, (p = new Park()));
  if (spot.x !== p.sx || spot.z !== p.sz || spot.yaw !== p.syaw || spot.back !== p.sback) p.restart(spot);
  const far = Math.hypot(car.x - spot.x, car.z - spot.z);
  if (p.phase === IDLE) {
    if (far > TAKE_M || !fits(car.x, car.z, spot.x, spot.z)) return null;
    p.phase = STOP;
  } else if (p.phase !== DONE && far > LEAVE_M) {
    p.phase = IDLE;
    return null;
  }
  const dt = p.lastTick >= 0 ? Math.min(0.5, Math.max(1 / w.rate, (tick - p.lastTick) / w.rate)) : 3 / w.rate;
  p.lastTick = tick;
  const along = car.along ?? p.dir * car.speed;
  if (p.phase === DONE) return d.press(0, 0, true, "done");
  if (p.phase === STOP) {
    if (car.speed > 0.08) return d.press(0, Math.round(-Math.sign(along || 1) * 90), false, "drive");
    // One driver plans at a time; the others wait their turn, held still.
    const k = (ws ??= new Work());
    if (k.owner && k.owner !== p && tick - k.touched < ABANDONED_S * w.rate) return d.press(0, 0, true, "drive");
    geometry(specOf(car.size));
    if (p.plans >= PLANS || !plan(p, w, car, spot)) {
      if (DEBUG) console.log(`park plan ${p.plans} at ${car.x.toFixed(2)} ${car.z.toFixed(2)}: none to begin`);
      p.phase = DONE;
      return d.press(0, 0, true, "done");
    }
    p.plans++;
    p.phase = PLANNING;
    p.planned = p.planTurns = p.planMost = 0;
  }
  if (p.phase === PLANNING) {
    const k = ws!;
    // Another driver took the search over while this one was away: it starts again.
    if (k.owner !== p) {
      p.phase = STOP;
      return d.press(0, 0, true, "drive");
    }
    geometry(specOf(car.size));
    const before = stats.expanded, t0 = performance.now(), c0 = DEBUG ? process.cpuUsage() : null, got = advance(k, EXPAND_TURN), spent = performance.now() - t0;
    p.planned += spent;
    p.expanded += stats.expanded - before;
    if (DEBUG) {
      if (p.planTurns > 0) p.planMost = Math.max(p.planMost, spent);
      p.planTurns++;
      const c = process.cpuUsage(c0!);
      TURN_MS.push((c.user + c.system) / 1000);
      if ((c.user + c.system) / 1000 > 1) console.log(`park slow turn ${p.planTurns}: ${((c.user + c.system) / 1000).toFixed(2)} ms cpu, ${spent.toFixed(2)} wall, expanded ${stats.expanded}, asks ${k.asks}, shots ${stats.shots}, shot poses ${k.poses}`);
    }
    k.touched = tick;
    if (got === 0 && p.expanded < PARK_MOST) return d.press(0, 0, true, "drive");
    // Nothing at the coarser headings: again at the finer, which find the small moves of a tight spot, then with less room.
    if (got < 0 && p.expanded < PARK_MOST && (k.headings === 1 || k.margin > TIGHT_M)) {
      if (k.headings === 2) k.margin = TIGHT_M;
      begin(k, k.nx[0]!, k.nz[0]!, k.nyaw[0]!, k.carX, k.carZ, k.carYaw, k.entry, k.loose, 2);
      return d.press(0, 0, true, "drive");
    }
    k.owner = null;
    const laid = (got > 0 || k.found >= 0) && lay(p, k.found, k.carX, k.carZ, k.carYaw);
    if (DEBUG) console.log(`park plan ${p.plans - 1} at ${car.x.toFixed(2)} ${car.z.toFixed(2)} ${car.yaw.toFixed(3)}: ${laid} in ${p.planned.toFixed(1)} ms over ${p.planTurns} turns (most after the first ${p.planMost.toFixed(2)}, all turns so far p50 ${[...TURN_MS].sort((a, b) => a - b)[TURN_MS.length >> 1]!.toFixed(2)} p95 ${[...TURN_MS].sort((a, b) => a - b)[Math.floor(TURN_MS.length * 0.95)]!.toFixed(2)}), ${stats.expanded} expanded ${k.nodes} nodes, margin ${k.margin}, moves ${[...p.ends.subarray(0, p.segs)].map((e, i) => `${p.pd[e]! > 0 ? "+" : "-"}${((e - (i ? p.ends[i - 1]! : 0)) * p.ds).toFixed(1)}`).join(" ")}`);
    if (!laid) {
      p.phase = DONE;
      return d.press(0, 0, true, "done");
    }
    p.seg = 0;
    p.idx = 0;
    p.phase = CUSPING;
    p.until = tick + Math.round(CUSP_S * w.rate);
  }
  geometry(specOf(car.size));
  const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw), rx = car.x - fx * car0.back, rz = car.z - fz * car0.back;
  const a = p.seg === 0 ? 0 : p.ends[p.seg - 1]!, b = p.ends[p.seg]!, sigma = p.pd[b]!;
  p.dir = sigma;
  if (p.phase === CUSPING) {
    // Stopped, it turns the wheels for the move's start and puts the gearbox in its direction.
    const steer = steerFor(p.pk[Math.min(b, a + 2)]!, 0);
    if (tick < p.until) return d.press(steer, sigma * 20, true, sigma < 0 ? "back" : "drive");
    p.phase = FOLLOW;
    p.idx = a;
    p.lastX = car.x;
    p.lastZ = car.z;
    p.lastT = tick;
    p.heldSince = -1;
  }
  // Where on the move it is: the nearest sample a little ahead of the last.
  let best = p.idx, bestD = Infinity;
  for (let i = p.idx, end = Math.min(b, p.idx + 40); i <= end; i++) {
    const e = (rx - p.px[i]!) ** 2 + (rz - p.pz[i]!) ** 2;
    if (e < bestD) {
      best = i;
      bestD = e;
    }
  }
  p.idx = best;
  const yawP = p.pyaw[best]!, tx = Math.sin(yawP), tz = Math.cos(yawP), ox = rx - p.px[best]!, oz = rz - p.pz[best]!;
  const ahead = sigma * (ox * tx + oz * tz), off = ox * Math.cos(yawP) - oz * Math.sin(yawP), head = wrap(car.yaw - yawP);
  const left = (b - best) * p.ds - ahead;
  const v = sigma * along;
  // Drifted off: it stops and plans again from where it is.
  if (Math.abs(off) > DRIFT_M || Math.abs(head) > DRIFT_RAD) return replan(p, d, car, along);
  // Stuck: pressing on and going nowhere.
  if (tick - p.lastT >= 1.5 * w.rate) {
    if (Math.hypot(car.x - p.lastX, car.z - p.lastZ) < 0.05 && p.heldSince < 0) return replan(p, d, car, along);
    p.lastX = car.x;
    p.lastZ = car.z;
    p.lastT = tick;
  }
  if (left - Math.max(0, v) * dt * 0.5 < 0.02) {
    // At the move's end: stopped, the next move, or parked.
    if (car.speed > 0.08) return d.press(steerFor(p.pk[b]!, v), Math.round(-sigma * 110), false, sigma < 0 ? "back" : "drive");
    if (DEBUG) console.log(`park move ${p.seg} ends off ${off.toFixed(3)} m head ${(head * 57.3).toFixed(1)} deg, spot ${Math.hypot(car.x - spot.x, car.z - spot.z).toFixed(3)} m ${(wrap(car.yaw - spot.yaw) * 57.3).toFixed(1)} deg`);
    if (p.seg + 1 < p.segs) {
      if (Math.abs(off) > CUSP_M || Math.abs(head) > CUSP_RAD) return replan(p, d, car, along);
      p.seg++;
      p.phase = CUSPING;
      p.until = tick + Math.round(CUSP_S * w.rate);
      return d.press(0, 0, true, "drive");
    }
    const err = Math.hypot(car.x - spot.x, car.z - spot.z), turned = Math.abs(wrap(car.yaw - spot.yaw));
    if ((err > GOOD_M || turned > GOOD_RAD) && p.fixes < FIXES && p.plans < PLANS) {
      p.fixes++;
      return replan(p, d, car, along);
    }
    p.phase = DONE;
    return d.press(0, 0, true, "done");
  }
  // Something moving in the way: it waits, and after a while plans round it.
  if (inTheWay(p, w, car, best, b, Math.max(0, v))) {
    if (p.heldSince < 0) p.heldSince = tick;
    if (tick - p.heldSince > WAIT_S * w.rate) return replan(p, d, car, along);
    return d.press(0, Math.round(-Math.sign(along || sigma) * 90), car.speed < 0.3, "drive");
  }
  p.heldSince = -1;
  // Pace: a creep for the end of a move, more on a long straight forward one.
  let cap = sigma < 0 ? BACK_V : CREEP_V;
  if (sigma > 0 && left > 8) {
    let bend = 0;
    for (let i = best, end = Math.min(b, best + Math.round(4 / p.ds)); i <= end; i++) bend = Math.max(bend, Math.abs(p.pk[i]!));
    if (bend < 0.4 * car0.k) cap = FAR_V;
  }
  for (let i = best, end = Math.min(b, best + Math.round(0.8 / p.ds)); i <= end; i++) if (Math.abs(p.pk[i]! - p.pk[best]!) > 0.5 * car0.k) {
    cap = Math.min(cap, SWING_V);
    break;
  }
  const want = Math.min(cap, Math.max(0.35, Math.sqrt(2 * EASE * Math.max(0, left - 0.03))));
  // Steering: the path's curvature over the next moment, as the wheels take that to swing, less its offset and its
  // heading's error (rear-wheel feedback).
  const pre = Math.min(b, best + Math.round((Math.max(0, v) * LAG_S) / p.ds));
  let soon = 0;
  for (let i = best; i <= pre; i++) soon += p.pk[i]!;
  const k = soon / (pre - best + 1) - K_OFF * off - sigma * K_HEAD * head;
  let pedal: number;
  if (v < -0.1) pedal = 0.5;
  else if (want - v > 0.1) pedal = Math.min(0.6, 0.12 + 0.3 * (want - v));
  else if (v - want > 0.25) pedal = -Math.min(1, 0.2 + 0.4 * (v - want));
  else pedal = 0;
  if (DEBUG) console.log(`park follow ${tick} move ${p.seg} at ${best}/${b} left ${left.toFixed(2)} off ${off.toFixed(3)} head ${(head * 57.3).toFixed(1)} v ${v.toFixed(2)} want ${want.toFixed(2)} k ${p.pk[best]!.toFixed(3)} cmd ${k.toFixed(3)} steer ${steerFor(k, v)}`);
  return d.press(steerFor(k, v), Math.round(sigma * pedal * 127), false, sigma < 0 ? "back" : "drive");
}

/** moveX for a curvature at a speed: the wheels' turn the creep's model asks, as a share of what they turn at that speed. */
function steerFor(k: number, v: number): number {
  const most = car0.steer / (1 + (v / car0.steerSpeed) ** 2), s = Math.max(-1, Math.min(1, (k * car0.wb) / most));
  return Math.round(-s * 127);
}

/** Stops where it is and plans again on the next turn. */
function replan(p: Park, d: Driver, car: CarState, along: number): Turn {
  p.phase = STOP;
  return d.press(0, car.speed > 0.08 ? Math.round(-Math.sign(along || 1) * 90) : 0, car.speed <= 0.08, "drive");
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// --- The window and what stands in it -----------------------------------------------------------------------------------

/** The search's window, its caches and its nodes: one for all drivers, as one plans at a time. */
let ws: Work | null = null;

class Work {
  ox = 0;
  oz = 0;
  cols = 0;
  rows = 0;
  /** Fine cells: -1 unasked, 0 free, 1 something built; and the ground's class, -2 unasked. */
  readonly fine = new Int8Array(MOST_CELLS * 4);
  readonly ground = new Int8Array(MOST_CELLS * 4);
  /** Cells where the whole car with its most room fits whatever its heading: -1 unasked. */
  readonly wide = new Int8Array(MOST_CELLS);
  /** Things standing still: middle, heading, half width and length. */
  readonly sx = new Float64Array(64);
  readonly sz = new Float64Array(64);
  readonly syaw = new Float64Array(64);
  readonly shw = new Float64Array(64);
  readonly shl = new Float64Array(64);
  still = 0;
  margin = 0.3;
  spotGround = 0;
  w: CastWorld | null = null;
  /** Nodes: rear axle, heading, cost so far, parent, direction and curvature of the arc that reached it. */
  readonly nx = new Float64Array(NODES);
  readonly nz = new Float64Array(NODES);
  readonly nyaw = new Float64Array(NODES);
  readonly ng = new Float64Array(NODES);
  readonly nf = new Float64Array(NODES);
  readonly np = new Int32Array(NODES);
  readonly nd = new Int8Array(NODES);
  readonly nk = new Float64Array(NODES);
  readonly heap = new Int32Array(NODES);
  readonly nlen = new Float64Array(NODES);
  /** Whether a node's estimate is still the rough one. */
  readonly rough = new Uint8Array(NODES);
  /** The least cost found for each cell and heading reached: a table of keys, valid where its stamp is this search's. */
  readonly keys = new Int32Array(SLOTS);
  readonly bestG = new Float32Array(SLOTS);
  readonly stamp = new Uint16Array(SLOTS);
  gen = 0;
  /** The search under way: whose, the turn it last went on; the spot's rear-axle pose (cells are finer about it) and
   * the car's; the way in; whether the start may touch; nodes made, the heap's size, the best way found, its cost, and
   * expansions since. */
  owner: Park | null = null;
  touched = 0;
  /** Questions put to the world (w.blocked) and poses of curves tried, which a turn's budget counts too. */
  asks = 0;
  poses = 0;
  gx = 0;
  gz = 0;
  carX = 0;
  carZ = 0;
  carYaw = 0;
  entry = 1;
  loose = false;
  /** How much finer headings are near the spot. */
  headings = 1;
  nodes = 0;
  size = 0;
  found = -1;
  foundCost = Infinity;
  after = 0;
  readonly chain = new Int32Array(NODES);
}

/** Whether a window about car and spot is small enough to search. */
function fits(x0: number, z0: number, x1: number, z1: number): boolean {
  return Math.ceil((Math.abs(x1 - x0) + 2 * PAD) / CELL) * Math.ceil((Math.abs(z1 - z0) + 2 * PAD) / CELL) <= MOST_CELLS;
}

function fineAt(k: Work, x: number, z: number): boolean {
  const i = Math.floor((x - k.ox) / FINE), j = Math.floor((z - k.oz) / FINE), fc = k.cols * 2;
  if (i < 0 || j < 0 || i >= fc || j >= k.rows * 2) return true;
  const c = j * fc + i;
  let v = k.fine[c]!;
  if (v < 0) {
    v = k.fine[c] = k.w!.blocked(k.ox + (i + 0.5) * FINE, k.oz + (j + 0.5) * FINE, 0.18) ? 1 : 0;
    k.asks++;
  }
  return v === 1;
}

function groundAt(k: Work, x: number, z: number): number {
  const i = Math.floor((x - k.ox) / FINE), j = Math.floor((z - k.oz) / FINE), fc = k.cols * 2;
  if (i < 0 || j < 0 || i >= fc || j >= k.rows * 2) return -1;
  const c = j * fc + i;
  let v = k.ground[c]!;
  if (v === -2) v = k.ground[c] = k.w!.ground(k.ox + (i + 0.5) * FINE, k.oz + (j + 0.5) * FINE);
  return v;
}

/** Whether nothing built is within reach of the car's middle in this cell, whatever its heading. */
function wideAt(k: Work, x: number, z: number): boolean {
  const i = Math.floor((x - k.ox) / CELL), j = Math.floor((z - k.oz) / CELL);
  if (i < 0 || j < 0 || i >= k.cols || j >= k.rows) return false;
  const c = j * k.cols + i;
  let v = k.wide[c]!;
  if (v < 0) k.asks++;
  if (v < 0) v = k.wide[c] = k.w!.blocked(k.ox + (i + 0.5) * CELL, k.oz + (j + 0.5) * CELL, Math.hypot(car0.hl + MARGINS[0]!, car0.hw + MARGINS[0]!) + CELL * 0.71) ? 0 : 1;
  return v === 1;
}

/** Whether the car with its rear axle at (x, z) facing `yaw` stands clear of everything by the work's margin. */
function free(k: Work, x: number, z: number, yaw: number, m = k.margin): boolean {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), cx = x + fx * car0.back, cz = z + fz * car0.back;
  const hl = car0.hl + Math.min(m, END_M), hw = car0.hw + m;
  for (let s = 0; s < k.still; s++) {
    const dx = k.sx[s]! - cx, dz = k.sz[s]! - cz, r = Math.hypot(hl, hw) + Math.hypot(k.shl[s]!, k.shw[s]!);
    if (dx * dx + dz * dz > r * r) continue;
    if (boxesMeet(cx, cz, yaw, hw, hl, k.sx[s]!, k.sz[s]!, k.syaw[s]!, k.shw[s]!, k.shl[s]!)) return false;
  }
  if (wideAt(k, cx, cz)) return true;
  // The box's edge every quarter metre: what is built is never wholly inside a car that moves a quarter metre a sample.
  const rx = fz, rz = -fx, nl = Math.ceil((2 * hl) / FINE), nw = Math.ceil((2 * hw) / FINE);
  for (let j = 0; j <= nw; j++) {
    const u = -hw + (2 * hw * j) / nw, ax = cx + rx * u, az = cz + rz * u;
    if (fineAt(k, ax + fx * hl, az + fz * hl) || fineAt(k, ax - fx * hl, az - fz * hl)) return false;
  }
  for (let i = 1; i < nl; i++) {
    const t = -hl + (2 * hl * i) / nl, ax = cx + fx * t, az = cz + fz * t;
    if (fineAt(k, ax + rx * hw, az + rz * hw) || fineAt(k, ax - rx * hw, az - rz * hw)) return false;
  }
  return true;
}

/** Wheels of the car at a rear-axle pose off the ground the spot is on. */
function offGround(k: Work, x: number, z: number, yaw: number): number {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = fz, rz = -fx, h = car0.track / 2, f = car0.wb - 0.1;
  let n = 0;
  if (groundAt(k, x + rx * h, z + rz * h) !== k.spotGround) n++;
  if (groundAt(k, x - rx * h, z - rz * h) !== k.spotGround) n++;
  if (groundAt(k, x + fx * f + rx * h, z + fz * f + rz * h) !== k.spotGround) n++;
  if (groundAt(k, x + fx * f - rx * h, z + fz * f - rz * h) !== k.spotGround) n++;
  return n;
}

/** Whether two boxes (middle, heading, half width and length) overlap: separating axes. */
function boxesMeet(ax: number, az: number, ay: number, ahw: number, ahl: number, bx: number, bz: number, by: number, bhw: number, bhl: number): boolean {
  const afx = Math.sin(ay), afz = Math.cos(ay), bfx = Math.sin(by), bfz = Math.cos(by), dx = bx - ax, dz = bz - az;
  // Axes: each box's forward and right; a box's reach along an axis is |f·n| hl + |r·n| hw.
  for (let i = 0; i < 4; i++) {
    const nx = i === 0 ? afx : i === 1 ? afz : i === 2 ? bfx : bfz, nz = i === 0 ? afz : i === 1 ? -afx : i === 2 ? bfz : -bfx;
    const ra = Math.abs(afx * nx + afz * nz) * ahl + Math.abs(afz * nx - afx * nz) * ahw;
    const rb = Math.abs(bfx * nx + bfz * nz) * bhl + Math.abs(bfz * nx - bfx * nz) * bhw;
    if (Math.abs(dx * nx + dz * nz) > ra + rb) return false;
  }
  return true;
}

/** Whether something that moves stands on the path in the next metres it would need to stop. */
function inTheWay(p: Park, w: CastWorld, car: CarState, from: number, to: number, v: number): boolean {
  if (!w.movers) return false;
  const reach = 1 + car0.hl + (v * v) / 2, all = w.movers(car.x, car.z, reach + 8, car.self ?? -1);
  const step = Math.max(1, Math.round(0.5 / p.ds)), most = Math.min(to, from + Math.ceil(reach / p.ds));
  for (const m of all) {
    if (Math.hypot(m.vx, m.vz) < 0.3) continue;
    for (let i = from; i <= most; i += step) {
      const fx = Math.sin(p.pyaw[i]!), fz = Math.cos(p.pyaw[i]!), cx = p.px[i]! + fx * car0.back, cz = p.pz[i]! + fz * car0.back;
      if (boxesMeet(cx, cz, p.pyaw[i]!, car0.hw + 0.3, car0.hl + 0.3, m.x, m.z, m.yaw, m.r, m.car ? m.halfLength : m.r)) return true;
    }
  }
  return false;
}

// --- The search ----------------------------------------------------------------------------------------------------------

/** One arc's end: rear axle and heading after `len` metres at curvature `k`, forwards (dir 1) or backing. */
const arcEnd = { x: 0, z: 0, yaw: 0 };
function arc(x: number, z: number, yaw: number, k: number, dir: number, len: number): void {
  const s = dir * len, y = yaw + k * s;
  if (Math.abs(k) < 1e-6) {
    arcEnd.x = x + Math.sin(yaw) * s;
    arcEnd.z = z + Math.cos(yaw) * s;
  } else {
    arcEnd.x = x - (Math.cos(y) - Math.cos(yaw)) / k;
    arcEnd.z = z + (Math.sin(y) - Math.sin(yaw)) / k;
  }
  arcEnd.yaw = y;
}

const STEERS = [-1, -0.5, 0, 0.5, 1];

/** Begins the plan of the way from the car, stopped, onto the spot, which `advance` carries on. False where none can be. */
function plan(p: Park, w: CastWorld, car: CarState, spot: Spot): boolean {
  const k = (ws ??= new Work());
  k.w = w;
  const sy = car.yaw, sx = car.x - Math.sin(sy) * car0.back, sz = car.z - Math.cos(sy) * car0.back;
  const gy = spot.yaw, gx = spot.x - Math.sin(gy) * car0.back, gz = spot.z - Math.cos(gy) * car0.back;
  k.ox = Math.min(car.x, spot.x) - PAD;
  k.oz = Math.min(car.z, spot.z) - PAD;
  k.cols = Math.ceil((Math.max(car.x, spot.x) + PAD - k.ox) / CELL);
  k.rows = Math.ceil((Math.max(car.z, spot.z) + PAD - k.oz) / CELL);
  if (k.cols * k.rows > MOST_CELLS) return false;
  k.fine.fill(-1, 0, k.cols * k.rows * 4);
  k.ground.fill(-2, 0, k.cols * k.rows * 4);
  k.wide.fill(-1, 0, k.cols * k.rows);
  // What stands still about it now; what moves is waited for as it follows.
  k.still = 0;
  const mx = (k.ox + k.cols * CELL / 2), mz = k.oz + (k.rows * CELL) / 2, all = w.movers?.(mx, mz, Math.max(k.cols, k.rows) * CELL * 0.75, car.self ?? -1) ?? [];
  for (const m of all) {
    if (k.still >= 64 || Math.hypot(m.vx, m.vz) > 0.3) continue;
    k.sx[k.still] = m.x;
    k.sz[k.still] = m.z;
    k.syaw[k.still] = m.yaw;
    k.shw[k.still] = m.r;
    k.shl[k.still] = m.car ? m.halfLength : m.r;
    k.still++;
  }
  k.spotGround = w.ground(spot.x, spot.z);
  // As much room as the spot itself allows, and from a start that does not have it, a way out of where it stands.
  k.margin = -1;
  for (const m of MARGINS) if (free(k, gx, gz, gy, m)) {
    k.margin = m;
    break;
  }
  if (k.margin < 0) return false;
  begin(k, gx, gz, gy, sx, sz, sy, spot.back ? -1 : 1, !free(k, sx, sz, sy), 1);
  k.owner = p;
  return true;
}

/** The key of a pose's cell and heading, finer near the goal; -1 outside the window. */
function key(k: Work, x: number, z: number, yaw: number): number {
  const fine = Math.hypot(x - k.gx, z - k.gz) < NEAR_M ? FINER : 1, i = Math.floor(((x - k.ox) / CELL) * fine), j = Math.floor(((z - k.oz) / CELL) * fine);
  if (i < 0 || j < 0 || i >= k.cols * fine || j >= k.rows * fine) return -1;
  const hf = fine > 1 ? k.headings : 1, h = Math.floor(((((yaw / (2 * Math.PI)) % 1) + 1) % 1) * HEADINGS * hf) % (HEADINGS * hf);
  return ((((fine - 1) * 512 + j) * 512 + i) << 8) + h;
}

/** The slot of a key in the table: its own, or the empty one it would take. */
function slot(k: Work, c: number): number {
  let i = Math.imul(c, 0x9e3779b1) >>> 15;
  while (k.stamp[i] === k.gen && k.keys[i] !== c) i = (i + 1) & (SLOTS - 1);
  return i;
}

function push(k: Work, n: number, size: number): number {
  let i = size;
  k.heap[i] = n;
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (k.nf[k.heap[up]!]! <= k.nf[n]!) break;
    k.heap[i] = k.heap[up]!;
    k.heap[up] = n;
    i = up;
  }
  return size + 1;
}

function pop(k: Work, size: number): number {
  const top = k.heap[0]!, last = k.heap[size - 1]!;
  size--;
  let i = 0;
  k.heap[0] = last;
  for (;;) {
    const l = 2 * i + 1, r = l + 1;
    let m = i;
    if (l < size && k.nf[k.heap[l]!]! < k.nf[k.heap[m]!]!) m = l;
    if (r < size && k.nf[k.heap[r]!]! < k.nf[k.heap[m]!]!) m = r;
    if (m === i) break;
    const t = k.heap[m]!;
    k.heap[m] = k.heap[i]!;
    k.heap[i] = t;
    i = m;
  }
  return top;
}

/** The plan's estimate from a node to the car: the cost of the cheapest Reeds-Shepp curve there, whatever stands in its way. */
function guess(x: number, z: number, yaw: number, gx: number, gz: number, gy: number, came: number): number {
  const r = 1 / car0.k, dX = gz - z, dY = gx - x, c = Math.cos(yaw), s = Math.sin(yaw);
  const lx = (c * dX + s * dY) / r, ly = (-s * dX + c * dY) / r, phi = wrap(gy - yaw);
  let best = Infinity;
  // Far off, a turn, a straight and a turn is the cheapest curve; the words of more turns only near.
  const words = lx * lx + ly * ly > 16 ? 2 : WORDS.length;
  for (let q = 0; q < words; q++) for (let tf = 0; tf < 4; tf++) {
    const flip = tf & 1 ? -1 : 1, mirror = tf & 2 ? -1 : 1;
    if (!WORDS[q]!(flip * lx, mirror * ly, flip * mirror * phi)) continue;
    let cost = 0, last = came;
    for (let i = 0; i < wn && cost < best; i++) {
      const len = flip * W[i]! * r, d = len < 0 ? -1 : 1;
      if (Math.abs(len) < 1e-6) continue;
      cost += Math.abs(len) * (d > 0 ? REV : 1) + (last !== 0 && d !== last ? CUSP : 0);
      last = d;
    }
    if (cost < best) best = cost;
  }
  return best === Infinity ? Math.hypot(gx - x, gz - z) : best;
}

const stats = { expanded: 0, nodes: 0, shots: 0 };
/** The curve of the best way in found so far. */
const foundShot = { n: 0, len: new Float64Array(5), type: new Int8Array(5) };

/** The best Reeds-Shepp way found onto the goal: its segments, and its cost. */
const shot = { n: 0, len: new Float64Array(5), type: new Int8Array(5), cost: Infinity };

/**
 * The search, from the spot out to the car: getting out of a tight spot is where the moves are found, and from the open
 * road a curve reaches the car. A node's arc is driven the other way in the path: `dir` here is the reverse of the
 * car's. `entry` is the way the car goes into the spot; `loose` lets the path start in what the car already touches.
 */
/**
 * The search, from the spot out to the car: getting out of a tight spot is where the moves are found, and from the open
 * road a curve reaches the car. A node's arc is driven the other way in the path: `dir` here is the reverse of the
 * car's. `entry` is the way the car goes into the spot; `loose` lets the path start in what the car already touches.
 */
function begin(k: Work, gx: number, gz: number, gy: number, sx: number, sz: number, sy: number, entry: number, loose: boolean, headings: number): void {
  stats.expanded = 0;
  k.headings = headings;
  if (++k.gen === 65536) {
    k.gen = 1;
    k.stamp.fill(0);
  }
  k.nx[0] = gx;
  k.nz[0] = gz;
  k.nyaw[0] = gy;
  k.ng[0] = 0;
  k.np[0] = -1;
  k.nd[0] = 0;
  k.nk[0] = 0;
  k.nf[0] = GREED * guess(gx, gz, gy, sx, sz, sy, 0);
  k.rough[0] = 0;
  k.gx = gx;
  k.gz = gz;
  k.carX = sx;
  k.carZ = sz;
  k.carYaw = sy;
  k.entry = entry;
  k.loose = loose;
  k.nodes = 1;
  k.size = push(k, 0, 0);
  k.found = -1;
  k.foundCost = Infinity;
  k.after = 0;
  start.x = sx;
  start.z = sz;
  start.loose = loose;
}

/** Expands up to `budget` arcs' ends: 0 while the search goes on, 1 when it found a way (its node in `found`), -1 when there is none. */
function advance(k: Work, budget: number): number {
  const sx = k.carX, sz = k.carZ, sy = k.carYaw, gx = k.gx, gz = k.gz, asked = k.asks, posed = k.poses, from = stats.expanded;
  while (stats.expanded - from + (k.asks - asked) / ASKS_EACH + (k.poses - posed) / POSES_EACH < budget && k.size > 0) {
    const n = pop(k, k.size);
    k.size--;
    // Its estimate was the straight metres to the car: the curve's cost and its room only now, as few nodes come up.
    if (k.rough[n] === 1) {
      k.rough[n] = 0;
      k.nf[n] = k.ng[n]! + GREED * guess(k.nx[n]!, k.nz[n]!, k.nyaw[n]!, sx, sz, sy, k.nd[n]!) + (free(k, k.nx[n]!, k.nz[n]!, k.nyaw[n]!, k.margin + SNUG_M) ? 0 : SNUG);
      if (k.size > 0 && k.nf[n]! > k.nf[k.heap[0]!]!) {
        k.size = push(k, n, k.size);
        continue;
      }
    }
    if (k.nf[n]! >= k.foundCost || stats.expanded >= EXPAND_MOST) return k.found >= 0 ? 1 : -1;
    const c = key(k, k.nx[n]!, k.nz[n]!, k.nyaw[n]!);
    if (n > 0 && c >= 0) {
      const i = slot(k, c);
      if (k.stamp[i] === k.gen && k.ng[n]! > k.bestG[i]! + 1e-6) continue;
    }
    if (k.found >= 0 && ++k.after > AFTER) return 1;
    const x = k.nx[n]!, z = k.nz[n]!, yaw = k.nyaw[n]!, g = k.ng[n]!;
    stats.expanded++;
    // From here a curve to the car, if one stands clear: tried every arc's end near it, every few farther off.
    const toCar = Math.hypot(sx - x, sz - z);
    if ((toCar < SHOT_M || stats.expanded % 8 === 0) && reedsShepp(k, x, z, yaw, sx, sz, sy, k.nd[n]!, n === 0 ? k.entry : 0)) {
      if (g + shot.cost < k.foundCost) {
        k.foundCost = g + shot.cost;
        k.found = n;
        foundShot.n = shot.n;
        foundShot.len.set(shot.len);
        foundShot.type.set(shot.type);
      }
      continue;
    }
    for (let dir = 1; dir >= -1; dir -= 2) for (let s = 0; s < STEERS.length; s++) {
      if (k.nodes >= NODES) break;
      const kk = STEERS[s]! * car0.k, most = Math.hypot(x - gx, z - gz) < NEAR_M ? NEAR_STEP : STEP;
      let cx = x, cz = z, cy = yaw, len = 0;
      while (len + SUB <= most + 1e-6) {
        arc(cx, cz, cy, kk, dir, SUB);
        if (!free(k, arcEnd.x, arcEnd.z, arcEnd.yaw) && !(k.loose && Math.hypot(arcEnd.x - sx, arcEnd.z - sz) < LOOSE_M)) break;
        cx = arcEnd.x;
        cz = arcEnd.z;
        cy = arcEnd.yaw;
        len += SUB;
      }
      if (len < LEAST - 1e-6) continue;
      const ck = key(k, cx, cz, cy);
      if (ck < 0) continue;
      const cost = g + len * (dir > 0 ? REV : 1) + (k.nd[n] !== 0 && k.nd[n] !== dir ? CUSP : 0) + (n === 0 && -dir !== k.entry ? WRONG_WAY : 0) +
        (WHEEL * Math.abs(kk - k.nk[n]!)) / car0.k + OFF_GROUND * len * offGround(k, cx, cz, cy) * 0.25;
      const at = slot(k, ck);
      if (k.stamp[at] === k.gen && cost >= k.bestG[at]!) continue;
      k.stamp[at] = k.gen;
      k.keys[at] = ck;
      k.bestG[at] = cost;
      const m = k.nodes++;
      k.nx[m] = cx;
      k.nz[m] = cz;
      k.nyaw[m] = cy;
      k.ng[m] = cost;
      k.np[m] = n;
      k.nd[m] = dir;
      k.nk[m] = kk;
      k.nlen[m] = len;
      k.nf[m] = cost + GREED * Math.hypot(sx - cx, sz - cz);
      k.rough[m] = 1;
      k.size = push(k, m, k.size);
    }
  }
  if (k.size > 0) return 0;
  return k.found >= 0 ? 1 : -1;
}

/** The car's rear axle, which the search's curves end on, and whether its start may touch. */
const start = { x: 0, z: 0, loose: false };

/** Lays the path found into `p`, sampled every DS: the curve from the car to the node, then the node's arcs back to the spot. */
function lay(p: Park, node: number, sx: number, sz: number, sy: number): boolean {
  const k = ws!, s = foundShot;
  let total = 0;
  for (let n = node; n > 0; n = k.np[n]!) total += k.nlen[n]!;
  for (let i = 0; i < s.n; i++) total += Math.abs(s.len[i]!);
  p.ds = Math.max(DS, total / (PATH_MOST - 2));
  p.n = 0;
  p.segs = 0;
  at.x = sx;
  at.z = sz;
  at.yaw = sy;
  at.dir = 0;
  for (let i = s.n - 1; i >= 0; i--) piece(p, s.type[i]! * car0.k, s.len[i]! < 0 ? 1 : -1, Math.abs(s.len[i]!));
  for (let n = node; n > 0; n = k.np[n]!) piece(p, k.nk[n]!, -k.nd[n]!, k.nlen[n]!);
  if (p.n < 2 || p.segs >= SEGS) return false;
  p.ends[p.segs++] = p.n - 1;
  return true;
}

/** Where laying a path has got to. */
const at = { x: 0, z: 0, yaw: 0, dir: 0 };

/** Lays one arc onto the path, a new move where it changes direction. */
function piece(p: Park, kk: number, d: number, len: number): void {
  if (len < 1e-6) return;
  if (at.dir !== 0 && d !== at.dir && p.segs < SEGS) p.ends[p.segs++] = p.n - 1;
  if (p.n === 0) {
    p.px[0] = at.x;
    p.pz[0] = at.z;
    p.pyaw[0] = at.yaw;
    p.pk[0] = kk;
    p.pd[0] = d;
    p.n = 1;
  }
  at.dir = d;
  const steps = Math.max(1, Math.round(len / p.ds)), each = len / steps;
  for (let i = 0; i < steps && p.n < PATH_MOST; i++) {
    arc(at.x, at.z, at.yaw, kk, d, each);
    at.x = p.px[p.n] = arcEnd.x;
    at.z = p.pz[p.n] = arcEnd.z;
    at.yaw = p.pyaw[p.n] = arcEnd.yaw;
    p.pk[p.n] = kk;
    p.pd[p.n] = d;
    p.n++;
  }
}

// --- Reeds-Shepp curves --------------------------------------------------------------------------------------------------
// In the plane of the literature: x forward, y left, phi anticlockwise, a radius of 1. The game's (x, z, yaw) is this
// plane's (y, x, phi): forward (sin yaw, cos yaw) is (cos phi, sin phi) with x and z swapped.

const W = new Float64Array(5), WT = new Int8Array(5);
let wn = 0;
const PI = Math.PI, HALF = Math.PI / 2;

function m2pi(a: number): number {
  a %= 2 * PI;
  if (a > PI) a -= 2 * PI;
  else if (a < -PI) a += 2 * PI;
  return a;
}

function word(t: number, u: number, v: number, a: number, b: number, c: number, e = NaN, f = 0, g = NaN, h = 0): boolean {
  W[0] = t;
  W[1] = u;
  W[2] = v;
  WT[0] = a;
  WT[1] = b;
  WT[2] = c;
  wn = 3;
  if (!Number.isNaN(e)) {
    W[3] = e;
    WT[3] = f;
    wn = 4;
  }
  if (!Number.isNaN(g)) {
    W[4] = g;
    WT[4] = h;
    wn = 5;
  }
  return true;
}

const L = 1, S = 0, R = -1;

function lsl(x: number, y: number, phi: number): boolean {
  const a = x - Math.sin(phi), b = y - 1 + Math.cos(phi), u = Math.hypot(a, b), t = Math.atan2(b, a);
  if (t < 0 || t > PI) return false;
  const v = m2pi(phi - t);
  return v >= 0 && v <= PI && word(t, u, v, L, S, L);
}

function lsr(x: number, y: number, phi: number): boolean {
  const a = x + Math.sin(phi), b = y - 1 - Math.cos(phi), u1 = a * a + b * b, t1 = Math.atan2(b, a);
  if (u1 < 4) return false;
  const u = Math.sqrt(u1 - 4), t = m2pi(t1 + Math.atan2(2, u)), v = m2pi(t - phi);
  return t >= 0 && v >= 0 && word(t, u, v, L, S, R);
}

function lxrxl(x: number, y: number, phi: number): boolean {
  const a = x - Math.sin(phi), b = y - 1 + Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a);
  if (u1 > 4) return false;
  const A = Math.acos(0.25 * u1), t = m2pi(A + th + HALF), u = m2pi(PI - 2 * A), v = m2pi(phi - t - u);
  return word(t, -u, v, L, R, L);
}

function lxrl(x: number, y: number, phi: number): boolean {
  const a = x - Math.sin(phi), b = y - 1 + Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a);
  if (u1 > 4) return false;
  const A = Math.acos(0.25 * u1), t = m2pi(A + th + HALF), u = m2pi(PI - 2 * A), v = m2pi(-phi + t + u);
  return word(t, -u, -v, L, R, L);
}

function lrxl(x: number, y: number, phi: number): boolean {
  const a = x - Math.sin(phi), b = y - 1 + Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a);
  if (u1 > 4 || u1 < 1e-9) return false;
  const u = Math.acos(1 - u1 * u1 * 0.125), A = Math.asin(Math.max(-1, Math.min(1, (2 * Math.sin(u)) / u1))), t = m2pi(-A + th + HALF), v = m2pi(t - u - phi);
  return word(t, u, -v, L, R, L);
}

function lrxlr(x: number, y: number, phi: number): boolean {
  const a = x + Math.sin(phi), b = y - 1 - Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a);
  if (u1 > 2) return false;
  const A = Math.acos((u1 + 2) * 0.25), t = m2pi(th + A + HALF), u = m2pi(A), v = m2pi(phi - t + 2 * u);
  return t >= 0 && u >= 0 && v >= 0 && word(t, u, -u, L, R, L, -v, R);
}

function lxrlxr(x: number, y: number, phi: number): boolean {
  const a = x + Math.sin(phi), b = y - 1 - Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a), u2 = (20 - u1 * u1) / 16;
  if (u2 < 0 || u2 > 1 || u1 < 1e-9) return false;
  const u = Math.acos(u2), A = Math.asin(Math.max(-1, Math.min(1, (2 * Math.sin(u)) / u1))), t = m2pi(th + A + HALF), v = m2pi(t - phi);
  return t >= 0 && v >= 0 && word(t, -u, -u, L, R, L, v, R);
}

function lxr90sl(x: number, y: number, phi: number): boolean {
  const a = x - Math.sin(phi), b = y - 1 + Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a);
  if (u1 < 2) return false;
  const q = Math.sqrt(u1 * u1 - 4), u = q - 2, A = Math.atan2(2, q), t = m2pi(th + A + HALF), v = m2pi(t - phi + HALF);
  return t >= 0 && v >= 0 && word(t, -HALF, -u, L, R, S, -v, L);
}

function lsr90xl(x: number, y: number, phi: number): boolean {
  const a = x - Math.sin(phi), b = y - 1 + Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a);
  if (u1 < 2) return false;
  const q = Math.sqrt(u1 * u1 - 4), u = q - 2, A = Math.atan2(q, 2), t = m2pi(th - A + HALF), v = m2pi(t - phi - HALF);
  return t >= 0 && v >= 0 && word(t, u, HALF, L, S, R, -v, L);
}

function lxr90sr(x: number, y: number, phi: number): boolean {
  const a = x + Math.sin(phi), b = y - 1 - Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a);
  if (u1 < 2) return false;
  const t = m2pi(th + HALF), u = u1 - 2, v = m2pi(phi - t - HALF);
  return t >= 0 && v >= 0 && word(t, -HALF, -u, L, R, S, -v, R);
}

function lsl90xr(x: number, y: number, phi: number): boolean {
  const a = x + Math.sin(phi), b = y - 1 - Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a);
  if (u1 < 2) return false;
  const t = m2pi(th), u = u1 - 2, v = m2pi(phi - t - HALF);
  return t >= 0 && v >= 0 && word(t, u, HALF, L, S, L, -v, R);
}

function lxr90sl90xr(x: number, y: number, phi: number): boolean {
  const a = x + Math.sin(phi), b = y - 1 - Math.cos(phi), u1 = Math.hypot(a, b), th = Math.atan2(b, a);
  if (u1 < 4) return false;
  const q = Math.sqrt(u1 * u1 - 4), u = q - 4, A = Math.atan2(2, q), t = m2pi(th + A + HALF), v = m2pi(t - phi);
  return t >= 0 && v >= 0 && word(t, -HALF, -u, L, R, S, -HALF, L, v, R);
}

const WORDS = [lsl, lsr, lxrxl, lxrl, lrxl, lrxlr, lxrlxr, lxr90sl, lsr90xl, lxr90sr, lsl90xr, lxr90sl90xr];
/** The curves of one pose: up to five signed lengths (metres) and kinds each, and their costs. */
const MOST_WAYS = WORDS.length * 4;
const WAY_LEN = new Float64Array(MOST_WAYS * 5), WAY_TYPE = new Int8Array(MOST_WAYS * 5), WAY_N = new Int8Array(MOST_WAYS), WAY_COST = new Float64Array(MOST_WAYS);
const TRY = new Float64Array(5), TRYT = new Int8Array(5);

/**
 * Tries the Reeds-Shepp curves from a node's rear-axle pose to the car's, cheapest first, and leaves in `shot` the
 * cheapest that stands clear all along. They are driven the other way in the path, so priced by the car's direction,
 * the reverse of theirs; `came` is the direction (the search's) the node was reached in, and `entry`, where not 0, the
 * way the car must go into the spot with the curve's first move. False where none is clear.
 */
function reedsShepp(k: Work, x: number, z: number, yaw: number, gx: number, gz: number, gy: number, came: number, entry: number): boolean {
  const r = 1 / car0.k, dX = gz - z, dY = gx - x, c = Math.cos(yaw), s = Math.sin(yaw);
  const lx = (c * dX + s * dY) / r, ly = (-s * dX + c * dY) / r, phi = wrap(gy - yaw);
  let ways = 0;
  if (DEBUG) stats.shots++;
  // Every word, and each turned back in time, mirrored, and both.
  for (let q = 0; q < WORDS.length; q++) for (let tf = 0; tf < 4; tf++) {
    const flip = tf & 1 ? -1 : 1, mirror = tf & 2 ? -1 : 1;
    if (!WORDS[q]!(flip * lx, mirror * ly, flip * mirror * phi)) continue;
    let cost = 0, last = came, cusps = 0, wrong = 0;
    const o = ways * 5;
    for (let i = 0; i < wn; i++) {
      const len = flip * W[i]! * r, d = len < 0 ? -1 : 1;
      WAY_LEN[o + i] = len;
      WAY_TYPE[o + i] = mirror * WT[i]!;
      if (Math.abs(len) < 1e-6) continue;
      cost += Math.abs(len) * (d > 0 ? REV : 1);
      if (d > 0 && Math.abs(len) > BACK_MOST) cost = Infinity;
      if (last !== 0 && d !== last) cusps++;
      last = d;
    }
    // The way in: the car's last move of any length, this curve's first, goes in the spot's way.
    if (entry !== 0) for (let i = 0; i < wn; i++) if (Math.abs(WAY_LEN[o + i]!) >= 0.5) {
      wrong = (WAY_LEN[o + i]! < 0 ? 1 : -1) !== entry ? 1 : 0;
      break;
    }
    if (cost === Infinity) continue;
    WAY_N[ways] = wn;
    WAY_COST[ways++] = cost + cusps * CUSP + wrong * WRONG_WAY;
  }
  // Cheapest first, the few cheapest only; each is driven to see that it reaches the goal (a word may not) and stands clear.
  for (let tries = 0; tries < SHOT_TRIES; tries++) {
    let best = -1;
    for (let i = 0; i < ways; i++) if (WAY_N[i]! > 0 && (best < 0 || WAY_COST[i]! < WAY_COST[best]!)) best = i;
    if (best < 0) return false;
    wn = WAY_N[best]!;
    WAY_N[best] = 0;
    for (let i = 0; i < wn; i++) {
      TRY[i] = WAY_LEN[best * 5 + i]!;
      TRYT[i] = WAY_TYPE[best * 5 + i]!;
    }
    const reached = reaches(x, z, yaw, gx, gz, gy), cleared = reached && clear(k, x, z, yaw);
    if (DEBUG && process.env.PARK_SHOTS && ways > 0 && WAY_COST[best]! < 80) console.log(`  shot try ${WAY_COST[best]!.toFixed(1)} [${[...TRY.subarray(0, wn)].map((v, i) => `${TRYT[i]}:${v.toFixed(1)}`).join(" ")}] reach ${reached} clear ${cleared} from ${x.toFixed(1)} ${z.toFixed(1)} ${yaw.toFixed(2)}`);
    if (!reached || !cleared) continue;
    shot.cost = WAY_COST[best]!;
    shot.n = wn;
    for (let i = 0; i < wn; i++) {
      shot.len[i] = TRY[i]!;
      shot.type[i] = TRYT[i]!;
    }
    return true;
  }
  return false;
}

/** Whether the curve in TRY, driven from the pose, ends on the goal. */
function reaches(x: number, z: number, yaw: number, gx: number, gz: number, gy: number): boolean {
  for (let i = 0; i < wn; i++) {
    const len = TRY[i]!;
    arc(x, z, yaw, TRYT[i]! * car0.k, len < 0 ? -1 : 1, Math.abs(len));
    x = arcEnd.x;
    z = arcEnd.z;
    yaw = arcEnd.yaw;
  }
  return Math.hypot(x - gx, z - gz) < 0.02 && Math.abs(wrap(yaw - gy)) < 0.01;
}

const CX = new Float64Array(400), CZ = new Float64Array(400), CY = new Float64Array(400);

/** Whether the curve in TRY, driven from the pose, stands clear every quarter metre; tried from the node out, where it is tightest. */
function clear(k: Work, x: number, z: number, yaw: number): boolean {
  let n = 0;
  for (let i = 0; i < wn; i++) {
    const len = Math.abs(TRY[i]!), d = TRY[i]! < 0 ? -1 : 1, kk = TRYT[i]! * car0.k, m = Math.ceil(len / 0.25);
    for (let j = 1; j <= m && n < CX.length; j++) {
      arc(x, z, yaw, kk, d, (len * j) / m);
      CX[n] = arcEnd.x;
      CZ[n] = arcEnd.z;
      CY[n++] = arcEnd.yaw;
    }
    arc(x, z, yaw, kk, d, len);
    x = arcEnd.x;
    z = arcEnd.z;
    yaw = arcEnd.yaw;
  }
  // A metre apart first, which finds most of what is in the way, then the rest.
  for (let pass = 0; pass < 2; pass++) for (let i = pass === 0 ? 3 : 0; i < n; i += pass === 0 ? 4 : (i % 4 === 2 ? 2 : 1)) {
    k.poses++;
    if (!free(k, CX[i]!, CZ[i]!, CY[i]!) && !(start.loose && Math.hypot(CX[i]! - start.x, CZ[i]! - start.z) < LOOSE_M)) return false;
  }
  return true;
}
