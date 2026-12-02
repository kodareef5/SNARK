// The suit's guide: seconds to finish a fight from a body's state, in closed form from the measured envelope
// (suit-envelope.ts), which the pilot (shared/flight/pilot.ts) takes as a look's value at its horizon (SuitCraft.value).
//
// A flight from a pursuer is raced along the line away from it, a tenth of a second a step: the turn onto that line (an
// arc at the boost's or the coast's rate, or a brake on the jet and a boost once the view faces the way), then the level
// boost while the reserve beyond a landing's lasts and it is faster than the coast, then a coast that spends height and
// speed as one store of energy (h + v²/2g, drained by the coast's measured drag), diving while there is height to pull
// out of it, then a hover while any reserve is left, then the ground; against a pursuer closing as it does now and
// gaining its pickup up to its top speed. Caught is a large price, less the later it comes. A chase is the same race
// toward where the body chased will be by then, the boost at its speed along the line's pitch, and a rest where nothing
// carries it on.
//
// Every number of the suit is the envelope's; the pursuer's top speed and reach are the course's (Course.pursuerTop).

import { TICK_RATE } from "../coords.ts";
import { BOOST_PITCHES, STICK_ACROSS, STICK_AHEAD, STICK_NONE, type SuitEnvelope } from "./suit-envelope.ts";

/** Seconds a step of the race, and the most it runs. */
const STEP = 0.1, MOST = 10;
/** Seconds caught is priced at, and each second it comes before the race's end adds this share more; off, the course's toGo. */
export const GUIDE = { caught: 20, late: 0.5, on: true, chase: true };
/** Metres over the ground below which the body is down; metres kept over a dive's pull-out. */
const DOWN = 0.5, PULL_SPARE = 2;
/** Radians off the way under which a velocity counts as on it. */
const ON_WAY = 0.05;
/** Rounds of a chase's race to where its body will be. */
const CHASE_ROUNDS = 2;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const wrapRad = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** What the guide reads of a fight: the suit's middle, velocity, view and reserve, and the other body. Reused, never made per call. */
export class GuideIn {
  /** The suit's middle and velocity, its view's yaw (radians, 0 along +z), its feet over the ground. */
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  yaw = 0;
  h = 0;
  grounded = false;
  /** Its jet's mode now (Body.jetThrust); whether its speed is the jet's own, so a coast carries it; whether its greaves boost. */
  thrust = 0;
  coasts = false;
  boosts = true;
  /** Reserve units left, and those beyond what a landing keeps (the boost spends only these). */
  left = 0;
  spare = 0;
  /** The other body's middle and velocity. */
  ox = 0;
  oy = 0;
  oz = 0;
  ovx = 0;
  ovy = 0;
  ovz = 0;
  /** A pursuer's top speed and pickup, whether it flies, and the gap between middles within which it strikes. */
  top = 0;
  accel = Infinity;
  flies = true;
  reach = 0;
  /** The gap a flight wants, or a catch's radius. */
  radius = 0;
  /** Radians a second the view turns at most, and how far a boost's view leads its path. */
  viewRate = 1;
  lead = 0.6;
}

/** What the last call found, for the lab and tests: caught, and the seconds of the race's end. */
export const guideOut = { caught: false, at: 0, brake: false };

export class Guide {
  readonly env: SuitEnvelope;
  /** By the coast's measured speeds: drag's drain of energy (m²/s³), the sink at trim and in a dive (m/s, down), the turn across (rad/s). */
  private readonly loss: Float64Array;
  private readonly trim: Float64Array;
  private readonly dive: Float64Array;
  private readonly turn: Float64Array;
  /** Metres a coast's dive takes to pull out of. */
  readonly coastFloor: number;

  constructor(env: SuitEnvelope) {
    this.env = env;
    const n = env.coastAt.length, g = env.gravity;
    this.loss = new Float64Array(n);
    this.trim = new Float64Array(n);
    this.dive = new Float64Array(n);
    this.turn = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const v = env.coastAt[i]!, k = i * 4;
      // Energy a second the coast loses at trim: its level speed's change and its sink against gravity.
      this.loss[i] = Math.max(0, -(v * env.coastDv[k + STICK_NONE]! * TICK_RATE + g * env.coastVy[k + STICK_NONE]!));
      this.trim[i] = Math.max(0, -env.coastVy[k + STICK_NONE]!);
      this.dive[i] = Math.max(0, -env.coastVy[k + STICK_AHEAD]!);
      this.turn[i] = Math.abs(env.coastTurn[k + STICK_ACROSS]!) * TICK_RATE;
    }
    let most = 0;
    for (let i = 0; i < n; i++) most = Math.max(most, this.dive[i]!);
    this.coastFloor = (most * most) / (2 * g) + PULL_SPARE;
  }

  /** The coast's table `t` at level speed `v`, between its measured speeds. */
  private at(t: Float64Array, v: number): number {
    const s = this.env.coastAt, n = s.length;
    if (v <= s[0]!) return t[0]!;
    if (v >= s[n - 1]!) return t[n - 1]!;
    let i = 0;
    while (i < n - 2 && s[i + 1]! < v) i++;
    const k = (v - s[i]!) / (s[i + 1]! - s[i]!);
    return t[i]! + (t[i + 1]! - t[i]!) * k;
  }

  /** Energy a second the coast loses at speed `v`: the table's, carried on along its last step past its fastest. */
  private drag(v: number): number {
    const s = this.env.coastAt, n = s.length, l = this.loss;
    if (v <= s[n - 1]!) return this.at(l, v);
    return l[n - 1]! + ((l[n - 1]! - l[n - 2]!) / (s[n - 1]! - s[n - 2]!)) * (v - s[n - 1]!);
  }

  /**
   * Puts the pursuer of `g` where a chase from its middle at (x, y, z), `t` seconds before, brings it: straight at the
   * suit (level, for one that walks) at `speed`, gaining its pickup up to its top speed, and heading at it so. The look
   * carries a pursuer on straight; one that chases comes round after the suit.
   */
  chased(g: GuideIn, x: number, y: number, z: number, speed: number, t: number): void {
    const top = Math.max(g.top, speed), v1 = Math.min(top, speed + g.accel * t);
    const ramp = g.accel > 0 && g.accel < Infinity ? (v1 - speed) / g.accel : 0;
    const far = ramp >= t ? (speed + v1) * 0.5 * t : (speed + v1) * 0.5 * ramp + v1 * (t - ramp);
    const dx = g.x - x, dy = g.flies ? g.y - y : 0, dz = g.z - z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const left = Math.max(0, d - far) / d;
    g.ox = g.x - dx * left;
    g.oy = g.flies ? g.y - dy * left : y;
    g.oz = g.z - dz * left;
    g.ovx = (dx / d) * v1;
    g.ovy = (dy / d) * v1;
    g.ovz = (dz / d) * v1;
  }

  /** The boost's settled speed along a line pitched `pitch` radians up: its speed at the nearest measured pitch, less what the line is steeper. */
  boostAlong(pitch: number): number {
    const env = this.env, ps = BOOST_PITCHES, n = ps.length, p = clamp(pitch, ps[0]!, ps[n - 1]!);
    let i = 1;
    while (i < n - 1 && ps[i]! < p) i++;
    const k = (p - ps[i - 1]!) / (ps[i]! - ps[i - 1]!), speed = env.boostSpeed[i - 1]! + (env.boostSpeed[i]! - env.boostSpeed[i - 1]!) * k;
    return speed * Math.cos(pitch - p);
  }

  /** The way's turn rate on a boost: the view's, or the path's grip on a view led its most, whichever is slower. */
  private boostTurn(g: GuideIn): number {
    return Math.min(g.viewRate, this.env.boostGrip * g.lead * TICK_RATE);
  }

  /** Seconds until the gap from the pursuer in `g` reaches the flight's radius, or the price of being caught. */
  flee(g: GuideIn): number {
    const dx = g.x - g.ox, dy = g.y - g.oy, dz = g.z - g.oz, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    guideOut.caught = false;
    guideOut.at = 0;
    guideOut.brake = false;
    if (d >= g.radius) return 0;
    // The way away: along the line between middles from a flyer, level from one that walks.
    const l = (g.flies ? d : Math.sqrt(dx * dx + dz * dz)) || 1;
    this.ux = dx / l;
    this.uy = g.flies ? dy / l : 0;
    this.uz = dz / l;
    return this.best(g, false);
  }

  /**
   * Seconds to reach the body in `g` within its radius: the race to where it will be by then (found by a few rounds),
   * at the boost's speed along the line's pitch, then the coast, a hover, and a rest where nothing carries it on.
   */
  chase(g: GuideIn): number {
    guideOut.caught = false;
    guideOut.at = 0;
    guideOut.brake = false;
    let t = 0;
    for (let k = 0; k < CHASE_ROUNDS; k++) {
      const dx = g.ox + g.ovx * t - g.x, dy = g.oy + g.ovy * t - g.y, dz = g.oz + g.ovz * t - g.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      this.ux = dx / d;
      this.uy = dy / d;
      this.uz = dz / d;
      this.need = Math.max(0, d - g.radius);
      this.pitch = Math.atan2(dy, Math.sqrt(dx * dx + dz * dz));
      if (this.need <= 0) return (guideOut.at = t > 0 ? t : 0);
      t = this.best(g, true);
    }
    return t;
  }

  /** The better of the race flown on an arc and flown with a brake first, its findings left in guideOut. */
  private best(g: GuideIn, chase: boolean): number {
    const arc = this.race(g, false, chase), caught = guideOut.caught, at = guideOut.at, brake = this.race(g, true, chase);
    if (brake < arc) {
      guideOut.brake = true;
      return brake;
    }
    guideOut.caught = caught;
    guideOut.at = at;
    guideOut.brake = false;
    return arc;
  }

  /** The way of the race (unit), and for a chase the metres to make along it and its pitch. */
  private ux = 0;
  private uy = 0;
  private uz = 1;
  private need = 0;
  private pitch = 0;

  /**
   * The race along the way: away from a pursuer to the flight's radius, or toward a body chased, flown on an arc (or
   * straight on, if already on the way), or with `brake` on the jet toward the way at a hover's pace until it and the
   * view face it, then on.
   */
  private race(g: GuideIn, brake: boolean, chase: boolean): number {
    const env = this.env, grav = env.gravity, flies = g.flies || chase, ux = this.ux, uy = this.uy, uz = this.uz;
    const vx = g.vx, vy = flies ? g.vy : 0, vz = g.vz;
    let a = vx * ux + vy * uy + vz * uz;
    const qx = vx - a * ux, qy = vy - a * uy, qz = vz - a * uz;
    let q = Math.sqrt(qx * qx + qy * qy + qz * qz);
    // The view off the way, level.
    let view = Math.abs(wrapRad(g.yaw - Math.atan2(ux, uz)));
    // On the ground it takes off first, as low as a hop.
    let h = g.grounded ? DOWN * 2 : Math.max(0, g.h), units = g.spare, left = g.left;
    // A flight's gap along the line (a walker's level gap and the height between middles); a chase's metres made.
    let gl = chase ? 0 : flies ? Math.sqrt((g.x - g.ox) ** 2 + (g.y - g.oy) ** 2 + (g.z - g.oz) ** 2) : Math.sqrt((g.x - g.ox) ** 2 + (g.z - g.oz) ** 2);
    let rise = g.y - g.oy;
    // The pursuer closes as fast as it does now, gaining its pickup up to its top speed.
    let close = chase ? 0 : Math.min(g.top, Math.max(0, g.ovx * ux + (flies ? g.ovy : 0) * uy + g.ovz * uz));
    const pick = chase ? 0 : g.accel * STEP, wb = this.boostTurn(g), hover = env.hover, acc = env.accel * STEP;
    const boostCost = env.boostCost * TICK_RATE * STEP, hoverCost = env.hoverCost * TICK_RATE * STEP;
    // A flight's boost is level, as its program flies it; a chase's is pitched along the line, as boostSeek flies it.
    const vb = chase ? this.boostAlong(this.pitch) : env.boost;
    let coasting = g.coasts && !g.grounded, aligned = !brake;
    let was = flies ? gl : Math.sqrt(gl * gl + rise * rise);
    for (let t = 0; t < MOST; t += STEP) {
      const s = Math.sqrt(a * a + q * q), aloft = h > DOWN;
      if (!aligned) {
        // On the jet toward the way at a hover's pace; the view swings round meanwhile.
        view = Math.max(0, view - g.viewRate * STEP);
        let ex = hover - a, eq = -q;
        const e = Math.sqrt(ex * ex + eq * eq);
        if (e > acc) {
          ex *= acc / e;
          eq *= acc / e;
        }
        a += ex;
        q += eq;
        left -= hoverCost;
        units -= hoverCost;
        if (view <= g.lead && q < hover * ON_WAY) aligned = true;
        coasting = false;
      } else if (units > 0 && g.boosts && aloft && (s < vb || !coasting || s < env.coastFrom || chase)) {
        // The boost, where it is faster than the coast.
        const ns = s + clamp(vb - s, -env.boostAccel * STEP, env.boostAccel * STEP);
        const th = Math.max(0, Math.atan2(q, a) - wb * STEP);
        a = ns * Math.cos(th);
        q = ns * Math.sin(th);
        units -= boostCost;
        left -= boostCost;
        coasting = true;
      } else if (coasting && aloft && s >= env.coastFrom && !chase) {
        // The coast: energy drained by drag, height spent for speed in a dive while there is room to pull out (in a
        // flight, or down toward a body chased below).
        const sink = flies && h > this.coastFloor ? this.at(this.dive, s) : this.at(this.trim, s);
        const e = 0.5 * s * s + grav * h - this.drag(s) * STEP;
        h = Math.max(0, h - sink * STEP);
        const ns = Math.sqrt(Math.max(0, 2 * (e - grav * h)));
        const th = Math.max(0, Math.atan2(q, a) - this.at(this.turn, s) * STEP);
        a = ns * Math.cos(th);
        q = ns * Math.sin(th);
        rise -= sink * STEP;
      } else if (chase ? units > 0 : left > 0) {
        // Too slow to coast, or down low: the jet at a hover's pace along the way, as long as the reserve lasts.
        coasting = false;
        let ex = hover - a, eq = -q;
        const e = Math.sqrt(ex * ex + eq * eq);
        if (e > acc) {
          ex *= acc / e;
          eq *= acc / e;
        }
        a += ex;
        q += eq;
        left -= hoverCost;
        units -= hoverCost;
      } else if (chase) {
        // Nothing carries it on: down to fill up for the rest at the boost, and back up to the body's height.
        const rest = (this.need - gl) / vb;
        guideOut.at = t + Math.sqrt((2 * h) / grav) + (rest * env.boostCost) / env.refill + Math.max(0, g.oy - g.y + g.h) / Math.max(env.climb, 1) + rest;
        return guideOut.at;
      } else {
        // Down: no flight left in it.
        coasting = false;
        a = q = 0;
        h = 0;
      }
      if (chase) {
        gl += a * STEP;
        if (gl >= this.need) {
          guideOut.at = t + STEP - (gl - this.need) / Math.max(a, 1e-6);
          return guideOut.at;
        }
        continue;
      }
      close = Math.min(g.top, close + pick);
      gl += (a - close) * STEP;
      const now = flies ? gl : Math.sqrt(gl * gl + rise * rise);
      if (now >= g.radius) {
        const f = now > was ? (g.radius - was) / (now - was) : 1;
        guideOut.at = t + f * STEP;
        return guideOut.at;
      }
      if (now <= g.reach) {
        guideOut.caught = true;
        guideOut.at = t + STEP;
        return GUIDE.caught + GUIDE.late * (MOST - t - STEP);
      }
      was = now;
    }
    // Neither there nor caught in the race: what is still wanted, at the most it gains.
    guideOut.at = MOST;
    if (chase) return MOST + (this.need - gl) / vb;
    return MOST + (g.radius - was) / Math.max(1, env.boost - g.top);
  }
}
