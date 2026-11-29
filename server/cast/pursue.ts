// Chasing and getting away: the goal a driver's quarry gives it each turn, and when its route is asked for again.
//
// A chaser routes to where its quarry will be by the time it gets there, led along the quarry's way up to what is built
// across it and well past the quarry, so the route cuts the corners the quarry takes and the driver never slows for its
// end behind it. It asks again once that place leaves the line its route ends on, more often the nearer it is. Near, it
// caps its route's plan so the driver closes no faster than it can lose by a bumper's gap behind, and then keeps the
// quarry's pace. A getaway driver picks a point on the road far off, away from its pursuer, along the way it faces and a
// straight road, out of the pursuer's sight where that is a tie, and picks again before it slows for it, when no route
// is found, or when the pursuer comes round.

import { Rng } from "../../shared/rng.ts";
import type { VehicleSpec, VehicleSurface } from "../../shared/sim/vehicle.ts";
import { ASPHALT, GROUND_CLASS } from "../../shared/world/vehicle-surface.ts";
import { specOf, type CarState, type Driver, type Route } from "./drive.ts";
import { planBrake, straightPace } from "./plan.ts";
import type { Style } from "./style.ts";
import type { CastWorld } from "./world.ts";

/** What a pursuing driver keeps between turns. */
interface Pursuit {
  /** The goal it routes to, the route it last asked for there, and the tick it asked. */
  gx: number;
  gz: number;
  route: Route | null;
  asked: number;
  /** Where the driver's clock of being stuck stood when its route was dropped, put back once the new route is made. */
  keep: boolean;
  lastX: number;
  lastZ: number;
  lastT: number;
  /** A getaway's: whether it has a goal, the tick it picked it, the wait it last found no route in, and its luck. */
  picked: boolean;
  pickedAt: number;
  lostTill: number;
  rng: Rng;
  /** Goals no route was found to, which later picks keep away from: x, z pairs, oldest overwritten. */
  bad: Float64Array;
  badN: number;
  /** The plan of the route it last capped, as planned, and how many waypoints of it. */
  plan: Float64Array;
  planN: number;
  planned: Route | null;
  /** The last route whose start it smoothed. */
  smoothed: Route | null;
}

const kept = new WeakMap<Driver, Pursuit>();

function stateOf(d: Driver): Pursuit {
  let s = kept.get(d);
  if (!s) {
    s = { gx: NaN, gz: NaN, route: null, asked: -Infinity, keep: false, lastX: 0, lastZ: 0, lastT: 0, picked: false, pickedAt: -Infinity, lostTill: -1, rng: new Rng((d.style.seed * 2654435761 + 97) >>> 0), bad: new Float64Array(2 * BAD_MOST), badN: 0, plan: new Float64Array(PLAN_MOST), planN: 0, planned: null, smoothed: null };
    kept.set(d, s);
  }
  return s;
}

/** Seconds of the quarry's way a chaser leads it by at most. */
const LEAD_MOST_S = 2.5;
/** The least pace a chaser's time to reach its quarry is reckoned at. */
const LEAD_PACE = 8;
/** Metres past its quarry a chaser's goal lies at least: further than the driver slows for its route's end from. */
const AHEAD_LEAST = 24;
/** Metres short of a still quarry's middle a chaser's goal is. */
const STILL_SHORT_M = 2;
/** Half the length a quarry is taken to have, and the metres a chaser keeps between its nose and the quarry's back. */
const QUARRY_HALF = 2.4, BUMPER_M = 0.8, HALF_LENGTH = 2;
/** Metres a second less than the quarry's pace a chaser keeps for each metre it is nearer than the follow gap. */
const BACK_OFF = 1;
/** m/s² a chaser near its quarry plans to lose what it closes at by, at the follow gap. */
const CLOSE_BRAKE = 3;
/** Seconds sooner than a waypoint the driver starts braking for its plan (drive.ts keys). */
const REACT_S = 0.3;
/** Waypoints of a route's plan a chaser caps, and the most it keeps a copy of. */
const CAP_BEHIND = 2, CAP_AHEAD = 6, PLAN_MOST = 256;
/** Metres the goal is looked for along the quarry's way, a step at a time. */
const STEP_M = 2;
/** A chaser asks again once its goal is this far off the line its route ends on, or this share of the way to its quarry. */
const DRIFT_M = 3, DRIFT_SHARE = 0.15;
/** Metres of route past the quarry below which a chaser asks again. */
const END_LEFT_M = 12;
/** Seconds between a chaser's routes, near its quarry (within NEAR_M) and further off. */
const NEAR_M = 40, NEAR_EVERY_S = 0.4, FAR_EVERY_S = 1;
/** Room a goal keeps about a car past its half width, as a route does. */
const ROOM = 0.5, HALF_WIDTH = 0.9;

/** Leaves in `out` the goal to drive to this turn; (tx, tz) is the goal it was given. May drop the driver's route to have it asked again. */
export function pursueAim(d: Driver, w: CastWorld, tick: number, car: CarState, tx: number, tz: number, out: { x: number; z: number }): void {
  out.x = tx;
  out.z = tz;
  const q = d.quarry;
  if (!q) return;
  const s = stateOf(d);
  // A route asked for since the last turn: the stuck clock goes on from where it stood before.
  if (s.keep && d.route && d.route !== s.route) {
    d.lastX = s.lastX;
    d.lastZ = s.lastZ;
    d.lastT = s.lastT;
    s.keep = false;
    s.route = d.route;
  } else if (d.route !== s.route && d.route) s.route = d.route;
  if (d.route && d.route !== s.smoothed) {
    smoothEnds(d.route, car, d.style);
    s.smoothed = d.route;
  }
  if (d.style.intent === "chase") chase(d, s, w, tick, car, q.x, q.z, q.vx, q.vz);
  else getaway(d, s, w, tick, car, q.x, q.z);
  out.x = s.gx;
  out.z = s.gz;
}

/** Radians a route's first waypoint past its start may turn by and still be taken as straight on; metres within which
 * its last leg is a cell's step back to the goal. */
const KINK = 0.5, LAST_STEP_M = 6;

/**
 * A route starts at the middle of the car's cell, up to 3 m off the car, and may end a cell past its goal and step back
 * to it, so its first and last legs bend and the plan slows the car there as for turns. A pursuer asks for routes at
 * speed, so it plans those bends as straight.
 */
function smoothEnds(r: Route, car: CarState, style: Style): void {
  const p = r.pace, surf = r.surf, n = r.x.length;
  if (!p || !surf || n < 3) return;
  const spec = specOf(car.size);
  if (Math.hypot(r.x[n - 1]! - r.x[n - 2]!, r.z[n - 1]! - r.z[n - 2]!) < LAST_STEP_M) {
    let was = p[n - 2]!;
    p[n - 2] = straightPace(spec, surf[n - 2]!, style, Infinity);
    // Back along the route, each waypoint that was braked for the bend, not for its own turn, is braked for the next.
    for (let i = n - 3; i >= 0; i--) {
      const d = Math.hypot(r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!), b = planBrake(spec, surf[i]!, style);
      if (p[i]! < Math.sqrt(was * was + 2 * b * d) - 0.01 || (i > 0 && turnAt(r, i) > KINK)) break;
      was = p[i]!;
      plain(r, p, surf, i, spec, style);
    }
  }
  if (turnAt(r, 1) <= KINK) {
    plain(r, p, surf, 1, spec, style);
    plain(r, p, surf, 0, spec, style);
  }
}

/** Radians a route turns by at waypoint i. */
function turnAt(r: Route, i: number): number {
  const ax = r.x[i]! - r.x[i - 1]!, az = r.z[i]! - r.z[i - 1]!, bx = r.x[i + 1]! - r.x[i]!, bz = r.z[i + 1]! - r.z[i]!;
  return Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz));
}

/** Plans waypoint i as on a straight: its surface's pace, braked for the next waypoint's. */
function plain(r: Route, p: number[], surf: readonly VehicleSurface[], i: number, spec: VehicleSpec, style: Style): void {
  const d = Math.hypot(r.x[i + 1]! - r.x[i]!, r.z[i + 1]! - r.z[i]!);
  p[i] = Math.min(straightPace(spec, surf[i]!, style, Infinity), Math.sqrt(p[i + 1]! * p[i + 1]! + 2 * planBrake(spec, surf[i]!, style) * d));
}

/** Whether a car fits at (x, z) on ground it can drive. */
function free(w: CastWorld, x: number, z: number, hw: number): boolean {
  return x > 2 && z > 2 && x < w.sizeX - 2 && z < w.sizeZ - 2 && w.ground(x, z) >= 0 && !(w.water(x, z) > 0.3) && !w.blocked(x, z, hw + ROOM);
}

function chase(d: Driver, s: Pursuit, w: CastWorld, tick: number, car: CarState, qx: number, qz: number, vx: number, vz: number): void {
  const hw = car.size?.halfWidth ?? HALF_WIDTH;
  const dx = qx - car.x, dz = qz - car.z, dist = Math.hypot(dx, dz), vq = Math.hypot(vx, vz);
  let gx: number, gz: number;
  if (vq < 0.5) {
    // Still: a goal just short of it on the line from where it is; the cap below stops the car at the follow gap.
    const back = Math.min(STILL_SHORT_M, dist) / Math.max(dist, 1e-6);
    gx = qx - dx * back;
    gz = qz - dz * back;
  } else {
    // Ahead of it along its way: where it will be by the time the chaser gets there, and never so near that the driver
    // slows for its route's end behind it.
    const t = Math.min(LEAD_MOST_S, dist / Math.max(LEAD_PACE, car.speed)), ahead = Math.max(vq * t, AHEAD_LEAST);
    const hx = vx / vq, hz = vz / vq;
    gx = qx;
    gz = qz;
    // Up to what is built across its way: a junction it turns at ends the lead there.
    for (let a = STEP_M; a <= ahead + 1e-6; a += STEP_M) {
      const x = qx + hx * a, z = qz + hz * a;
      if (!free(w, x, z, hw)) break;
      gx = x;
      gz = z;
    }
  }
  s.gx = gx;
  s.gz = gz;
  const r = d.route;
  // Near, it goes no faster than lets it lose what it closes at by the follow gap: the quarry's pace along the line
  // between them and what CLOSE_BRAKE sheds over the gap left; nearer, less.
  const gap = dist - (car.size?.halfLength ?? HALF_LENGTH) - (d.quarry?.reach ?? QUARRY_HALF) - BUMPER_M, along = Math.max(0, (vx * dx + vz * dz) / Math.max(dist, 1e-6));
  const most = dist >= NEAR_M ? Infinity : Math.max(0, along + (gap >= 0 ? Math.sqrt(2 * CLOSE_BRAKE * gap) : BACK_OFF * gap));
  // The cap holds on a route made this turn as on the one before: the driver reads it whatever its plan says.
  d.cap = most;
  if (r) cap(s, r, d, car, most);
  if (!r || tick < d.backUntil || tick < d.arcUntil) return;
  // Asked again once the goal has left the line the route ends on, or the quarry is near the route's end.
  const last = r.x.length - 1, ex = r.x[last]!, ez = r.z[last]!;
  let k = last - 1;
  while (k > 0 && Math.hypot(ex - r.x[k]!, ez - r.z[k]!) < LAST_STEP_M) k--;
  let lx = ex - r.x[Math.max(0, k)]!, lz = ez - r.z[Math.max(0, k)]!, ll = Math.hypot(lx, lz);
  if (ll < 1e-6) {
    lx = dx;
    lz = dz;
    ll = Math.max(dist, 1e-6);
  }
  lx /= ll;
  lz /= ll;
  const off = Math.max(DRIFT_M, DRIFT_SHARE * dist), across = Math.abs((gx - ex) * lz - (gz - ez) * lx), back = (gx - ex) * lx + (gz - ez) * lz;
  const left = (ex - qx) * lx + (ez - qz) * lz;
  const every = (dist < NEAR_M ? NEAR_EVERY_S : FAR_EVERY_S) * w.rate;
  // A still quarry the route stops short of (it was somewhere else) is as far off the route as one beside it.
  if ((across > off || Math.abs(back) > off || (vq >= 0.5 && left < END_LEFT_M)) && tick - s.asked >= every) drop(d, s, tick);
}

/** Caps the route's plan about the driver's next waypoint so that the driver, braking ahead for each waypoint's plan as
 * it does for a turn, wants no more than `most` m/s now. */
function cap(s: Pursuit, r: Route, d: Driver, car: CarState, most: number): void {
  const p = r.pace;
  if (!p || p.length > PLAN_MOST) return;
  if (s.planned !== r) {
    for (let k = 0; k < p.length; k++) s.plan[k] = p[k]!;
    s.planN = p.length;
    s.planned = r;
  }
  const brake = planBrake(specOf(car.size), r.surf?.[Math.max(0, d.next - 1)] ?? ASPHALT, d.style), most2 = most * most;
  for (let k = Math.max(0, d.next - CAP_BEHIND); k < Math.min(s.planN, d.next + CAP_AHEAD); k++) {
    const ahead = Math.max(0, Math.hypot(r.x[k]! - car.x, r.z[k]! - car.z) - car.speed * REACT_S);
    p[k] = most === Infinity ? s.plan[k]! : Math.min(s.plan[k]!, Math.sqrt(Math.max(0, most2 - 2 * brake * ahead)));
  }
}

/** Drops the driver's route so its next turn asks for one to the goal, keeping its stuck clock. */
function drop(d: Driver, s: Pursuit, tick: number): void {
  if (d.route) {
    s.keep = true;
    s.lastX = d.lastX;
    s.lastZ = d.lastZ;
    s.lastT = d.lastT;
  }
  d.route = null;
  s.asked = tick;
}

/** Metres off a getaway's goal is, tried at each heading nearest first; how many headings. */
const AWAY_M = [180, 150, 210, 120, 240, 90];
const HEADINGS = 16;
/** A goal is reached within this, or this many seconds of the driver's speed, whichever is more: it picks on before it slows for it. */
const REACHED_M = 30, REACHED_S = 1.5;
/** The pursuer has come round once it is within this angle of the way to the goal, and this near; picks wait this long. */
const ROUND = 0.9, ROUND_M = 80, PICK_EVERY_S = 1.5;
/** Weights of a goal's score: away from the pursuer, along the way the car faces, along a straight road, out of the
 * pursuer's sight (less: a turn at speed to get out of sight cost more getaways than it won), and a little luck. */
const W_AWAY = 1, W_AHEAD = 1, W_RUN = 1, W_UNSEEN = 0.2, W_LUCK = 0.1;
/** Metres of straight road looked along from the car, a step at a time; a sight line is looked along every SIGHT_STEP. */
const RUN_M = 60, RUN_STEP = 4, SIGHT_STEP = 4;
/** Goals no route was found to that are kept, and metres about one a pick keeps out of. */
const BAD_MOST = 4, BAD_M = 40;

function getaway(d: Driver, s: Pursuit, w: CastWorld, tick: number, car: CarState, px: number, pz: number): void {
  d.cap = Infinity;
  // No route found to its goal: once a wait, it is kept out of by later picks and another is picked.
  const lost = !d.route && d.retryAt > tick && d.retryAt !== s.lostTill;
  if (lost) s.lostTill = d.retryAt;
  if (lost && s.picked) {
    const k = s.badN % BAD_MOST;
    s.bad[2 * k] = s.gx;
    s.bad[2 * k + 1] = s.gz;
    s.badN++;
  }
  let pick = !s.picked || lost;
  if (!pick && tick - s.pickedAt >= PICK_EVERY_S * w.rate) {
    const gx = s.gx - car.x, gz = s.gz - car.z, toGoal = Math.hypot(gx, gz);
    const ax = px - car.x, az = pz - car.z, toThem = Math.hypot(ax, az);
    const round = toThem < ROUND_M && (gx * ax + gz * az) / Math.max(1e-6, toGoal * toThem) > Math.cos(ROUND);
    const nearer = Math.hypot(s.gx - px, s.gz - pz) < toGoal;
    pick = toGoal < Math.max(REACHED_M, REACHED_S * car.speed) || round || nearer;
  }
  if (!pick) return;
  pickAway(s, w, car, px, pz);
  s.picked = true;
  s.pickedAt = tick;
  if (d.route) drop(d, s, tick);
}

/** Whether a car may drive at (x, z) and it is road. */
function road(w: CastWorld, x: number, z: number): boolean {
  return (w.surface ? w.surface(x, z).id === "asphalt" : w.ground(x, z) === GROUND_CLASS.ASPHALT) && !w.blocked(x, z, 1.2);
}

/** Whether the line between two places is open of what is built, looked at every SIGHT_STEP metres. */
function open(w: CastWorld, ax: number, az: number, bx: number, bz: number): boolean {
  const n = Math.ceil(Math.hypot(bx - ax, bz - az) / SIGHT_STEP);
  for (let k = 1; k < n; k++) if (w.blocked(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, 0.05)) return false;
  return true;
}

/** Of HEADINGS ways about the car, the goal on the road scoring best; left in the pursuit's goal. */
function pickAway(s: Pursuit, w: CastWorld, car: CarState, px: number, pz: number): void {
  const ax = car.x - px, az = car.z - pz, al = Math.hypot(ax, az) || 1, fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
  let best = -Infinity, bx = NaN, bz = NaN;
  for (let k = 0; k < HEADINGS; k++) {
    const a = (k * 2 * Math.PI) / HEADINGS, hx = Math.sin(a), hz = Math.cos(a);
    let gx = NaN, gz = NaN;
    for (const m of AWAY_M) {
      const x = car.x + hx * m, z = car.z + hz * m;
      if (x < 20 || z < 20 || x > w.sizeX - 20 || z > w.sizeZ - 20 || !road(w, x, z)) continue;
      gx = x;
      gz = z;
      break;
    }
    if (Number.isNaN(gx)) continue;
    let score = W_AWAY * ((hx * ax + hz * az) / al) + W_AHEAD * (hx * fx + hz * fz) + W_LUCK * s.rng.float();
    // It would meet the pursuer on the way: the pursuer is nearer that goal than the car is.
    if (Math.hypot(gx - px, gz - pz) < Math.hypot(gx - car.x, gz - car.z)) score -= 1;
    for (let b = 0; b < Math.min(BAD_MOST, s.badN); b++) if (Math.hypot(gx - s.bad[2 * b]!, gz - s.bad[2 * b + 1]!) < BAD_M) score -= 2;
    if (score + W_UNSEEN + W_RUN <= best) continue;
    let run = 0;
    for (let m = RUN_STEP; m <= RUN_M; m += RUN_STEP) {
      if (!road(w, car.x + hx * m, car.z + hz * m)) break;
      run = m;
    }
    score += W_RUN * (run / RUN_M);
    if (score + W_UNSEEN > best && !open(w, px, pz, gx, gz)) score += W_UNSEEN;
    if (score > best) {
      best = score;
      bx = gx;
      bz = gz;
    }
  }
  if (Number.isNaN(bx)) {
    // No road about: straight away from the pursuer.
    bx = Math.max(20, Math.min(w.sizeX - 20, car.x + (ax / al) * AWAY_M[0]!));
    bz = Math.max(20, Math.min(w.sizeZ - 20, car.z + (az / al) * AWAY_M[0]!));
  }
  s.gx = bx;
  s.gz = bz;
}
