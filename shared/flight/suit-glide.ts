// How the suit's pilot spends its energy (shared/flight/suit.ts). Height and speed are banked way: a coast let go turns
// them into metres at no cost to the reserve, and the reserve comes back only on the ground. A hop boosts until a coast
// from there reaches its goal, then lets go and glides to it; where the reserve is short of the way left it climbs as it
// boosts, at the pitch that carries the reserve farthest. Every number is the envelope's (suit-envelope.ts), measured by
// playing the suit's step, so a server's tuning of the suit is flown as it is.

import { TICK_DT, TICK_RATE } from "../coords.ts";
import { JET_CAPACITY } from "../sim/character.ts";
import { boostAt, GLIDE_TICKS, type Glide, type SuitEnvelope } from "./suit-envelope.ts";

/** What `glideReach` found besides the metres: the seconds the coast takes. */
export const reachOut = { t: 0 };

/** Ticks back from a long coast's end over which its steady glide is measured, to carry it on past the table. */
const STEADY = 30;

/** The tick, counted from its letting go, at which a coast of `g` has the level speed `v`. */
function tickAt(g: Glide, v: number, slowing: boolean): number {
  const s = g.speed;
  let lo = 0, hi = GLIDE_TICKS - 1;
  if (slowing ? s[0]! <= v : s[0]! >= v) return 0;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (slowing ? s[mid]! <= v : s[mid]! >= v) hi = mid;
    else lo = mid + 1;
  }
  return lo + 1;
}

const far = (g: Glide, k: number): number => (k <= 0 ? 0 : g.far[k - 1]!);
const drop = (g: Glide, k: number): number => (k <= 0 ? 0 : g.drop[k - 1]!);

/** Level metres a coast let go at level speed `v` goes while it comes down `h` metres; the seconds it takes in `reachOut.t`. */
export function glideReach(env: SuitEnvelope, v: number, h: number): number {
  reachOut.t = 0;
  if (!(h > 0) || !(v > 0)) return 0;
  const fast = env.glideFast, n = GLIDE_TICKS;
  const slowing = v >= fast.speed[n - 1]!, g = slowing ? fast : env.glideSlow;
  const k0 = tickAt(g, v, slowing), want = drop(g, k0) + h;
  if (drop(g, n) < want) {
    // On past the table at its steady glide.
    const per = (far(g, n) - far(g, n - STEADY)) / (drop(g, n) - drop(g, n - STEADY)), rate = (drop(g, n) - drop(g, n - STEADY)) / STEADY;
    reachOut.t = (n - k0 + (want - drop(g, n)) / rate) * TICK_DT;
    return far(g, n) - far(g, k0) + (want - drop(g, n)) * per;
  }
  let lo = k0 + 1, hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (drop(g, mid) >= want) hi = mid;
    else lo = mid + 1;
  }
  const d0 = drop(g, lo - 1), d1 = drop(g, lo), f = d1 > d0 ? (want - d0) / (d1 - d0) : 1;
  reachOut.t = (lo - 1 - k0 + f) * TICK_DT;
  return far(g, lo - 1) + (far(g, lo) - far(g, lo - 1)) * f - far(g, k0);
}

/**
 * A hop's climb: on a coast with jump held, topped up by boosts (`cycle`), or a boost held at `pitch`; its level speed and
 * climb, metres a second, the reserve units it takes a second, and the metres a full reserve hops so, a coast after.
 */
export interface Climb {
  cycle: boolean;
  pitch: number;
  level: number;
  vy: number;
  cost: number;
  metres: number;
}

const climbs = new WeakMap<SuitEnvelope, Climb>();
const boostOut = { speed: 0, vy: 0 };

/** Of the climbs the suit has, the one whose hop from the ground, a full reserve spent, then a coast, goes farthest. */
export function climbOf(env: SuitEnvelope): Climb {
  let c = climbs.get(env);
  if (c) return c;
  const hop = (level: number, vy: number, cost: number): number => {
    const seconds = JET_CAPACITY / cost;
    return level * seconds + glideReach(env, level, vy * seconds);
  };
  const boostCost = env.boostCost * TICK_RATE, y = env.cycle;
  c = { cycle: true, pitch: 0, level: y.level, vy: y.vy, cost: y.cost, metres: hop(y.level, y.vy, y.cost) };
  for (let pitch = 0; pitch <= 0.85 + 1e-9; pitch += 0.05) {
    boostAt(env, pitch, boostOut);
    const vy = Math.max(0, boostOut.vy), level = Math.sqrt(Math.max(0, boostOut.speed * boostOut.speed - vy * vy));
    const metres = hop(level, vy, boostCost);
    if (metres > c.metres) c = { cycle: false, pitch, level, vy, cost: boostCost, metres };
  }
  climbs.set(env, c);
  return c;
}

/** Reserve units a metre of level boost takes: what a metre a coast carries it is worth. */
export function boostUnits(env: SuitEnvelope): number {
  return env.boostCost / (env.boost * TICK_DT);
}

/**
 * Whether the reserve left beyond `keep` is short of the way left, `need` seconds at a boost's pace: it hops at its
 * climb to stretch the reserve, and banked height is worth what a boost would spend for the way it glides.
 */
export function stretched(env: SuitEnvelope, spent: number, keep: number, need: number): boolean {
  const left = JET_CAPACITY - spent - keep, way = need * env.boost;
  return way * (JET_CAPACITY / climbOf(env).metres) > left;
}

/** The vertical speed a coast at level speed `v` settles at let go (STICK_NONE), metres a second, rising positive. */
export function trimVy(env: SuitEnvelope, v: number): number {
  const at = env.coastAt, n = at.length;
  let i = 0;
  while (i < n - 2 && at[i + 1]! < v) i++;
  const k = Math.min(1, Math.max(0, (v - at[i]!) / (at[i + 1]! - at[i]!)));
  return env.coastVy[i * 4]! + (env.coastVy[(i + 1) * 4]! - env.coastVy[i * 4]!) * k;
}

/**
 * Seconds of the hop's climb before a coast reaches a goal `d` level metres off, from `over` metres above it at level
 * speed `v`: what the jet must still do for that goal, the rest glided.
 */
export function climbFor(env: SuitEnvelope, v: number, over: number, d: number): number {
  if (!(d > 0) || glideReach(env, v, over) >= d) return 0;
  const c = climbOf(env);
  let lo = 0, hi = d / c.level;
  for (let i = 0; i < 10; i++) {
    const t = (lo + hi) * 0.5;
    if (c.level * t + glideReach(env, c.level, over + c.vy * t) >= d) hi = t;
    else lo = t;
  }
  return hi;
}

/** Most points a plan holds. */
export const PLAN_MOST = 96;
/** Hops a plan looks through at most, with a rest between each. */
const PLAN_HOPS = 3;
/** Points a glide or a climb is drawn with. */
const PLAN_STEPS = 8;

/**
 * A leg as the hop will fly it from where the body is now, for drawing and for checking against the flight: by point,
 * seconds from now, level metres along the way and feet's height; and its seconds to the gate, its rests and the
 * seconds standing at them.
 */
export class LegPlan {
  n = 0;
  readonly t = new Float64Array(PLAN_MOST);
  readonly along = new Float64Array(PLAN_MOST);
  readonly y = new Float64Array(PLAN_MOST);
  seconds = 0;
  rests = 0;
  ground = 0;

  push(t: number, along: number, y: number): void {
    if (this.n >= PLAN_MOST) return;
    this.t[this.n] = t;
    this.along[this.n] = along;
    this.y[this.n] = y;
    this.n++;
  }
}

/**
 * The hop's plan for a pass gate `d` level metres on at height `gate` (a body's middle there), from a body whose middle
 * is at `mid`, `feet` metres over ground at `ground`, at level speed `v` (0 where it cannot coast), with `left` reserve
 * units beyond the `keep` its landing holds and `stretched` as the hop has it: it glides now where the coast reaches,
 * `share` of the way, else climbs as the hop does (the cycle's mean), or where not stretched goes on at the pump's (a
 * boost and a coast in turn) until it does; short of reserve, it
 * glides down, fills up running on at `run` m/s, and hops again. Made anew from the state each time: a few dozen
 * table lookups, no allocation.
 */
export function planLeg(env: SuitEnvelope, out: LegPlan, mid: number, half: number, ground: number, v: number, gate: number, d: number, left: number, keep: number, stretched: boolean, run: number, share: number): void {
  out.n = out.rests = 0;
  out.ground = 0;
  const c = climbOf(env);
  let t = 0, x = 0, y = mid, speed = v, have = left;
  out.push(t, x, y - half);
  for (let hop = 0; hop < PLAN_HOPS; hop++) {
    const togo = d - x, over = y - gate;
    if (speed > 0 && glideReach(env, speed, over) >= togo * share) {
      glideTo(env, out, t, x, y, speed, over, togo, half);
      out.seconds = out.t[out.n - 1]!;
      return;
    }
    // The climb: the hop's own where it stretches the reserve, else level at the cycle's pace to the gate's height.
    const vy = stretched ? c.vy : 0, lvl = stretched ? c.level : env.pump.level, cost = stretched ? c.cost : env.pump.cost;
    let need = stretched ? climbFor(env, speed, over, togo * share) : Math.max(0, togo - (over > 0 ? glideReach(env, lvl, over) / share : 0)) / lvl;
    if (!stretched && over < 0) need = Math.max(need, -over / env.climb);
    const can = Math.max(0, have) / cost, climb = Math.min(need, can);
    for (let k = 1; k <= PLAN_STEPS; k++) {
      const f = (climb * k) / PLAN_STEPS;
      out.push(t + f, x + lvl * f, (stretched ? y + vy * f : y + Math.min(-over, env.climb * f) * (over < 0 ? 1 : 0)) - half);
    }
    t += climb;
    x += lvl * climb;
    y = out.y[out.n - 1]! + half;
    speed = lvl;
    have -= climb * cost;
    if (need <= can) {
      glideTo(env, out, t, x, y, speed, y - gate, d - x, half);
      out.seconds = out.t[out.n - 1]!;
      return;
    }
    // Out of reserve short of the gate: down at the end of its glide, filled up for the rest of the way as it runs on.
    const h = y - half - ground, far = Math.min(glideReach(env, speed, h), Math.max(0, d - x));
    const fell = reachOut.t;
    for (let k = 1; k <= PLAN_STEPS; k++) {
      const drop = (h * k) / PLAN_STEPS, at = glideReach(env, speed, drop);
      out.push(t + reachOut.t, x + Math.min(at, far), y - drop - half);
    }
    t += fell;
    x += far;
    const want = Math.min(JET_CAPACITY, climbFor(env, 0, ground + half - gate, Math.max(0, d - x)) * c.cost + keep * 2), stand = Math.max(0, want - keep) / (env.refill * TICK_RATE);
    out.rests++;
    out.ground += stand;
    t += stand;
    x = Math.min(d, x + run * stand);
    out.push(t, x, ground);
    y = ground + half;
    speed = 0;
    have = want - keep;
  }
  out.seconds = out.t[out.n - 1]!;
}

/** A glide drawn from (`x`, `y` a middle) at level speed `v`, losing `over` metres over `togo` to its gate, at the glide's mean pace. */
function glideTo(env: SuitEnvelope, out: LegPlan, t: number, x: number, y: number, v: number, over: number, togo: number, half: number): void {
  if (!(togo > 0)) return;
  const reach = glideReach(env, v, Math.max(0, over)), pace = reach > 0 && reachOut.t > 0 ? reach / reachOut.t : v;
  for (let k = 1; k <= PLAN_STEPS; k++) {
    const f = k / PLAN_STEPS;
    out.push(t + (togo * f) / Math.max(pace, 1), x + togo * f, y - over * f - half);
  }
}
