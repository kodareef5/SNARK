// A dinosaur met in mid-flight, as the game sets one down (server/flight-spot.ts): a threat to get 40 m from, or a
// quarry to come within 2 m of, moved by a script (opponents.ts). Each sees the other a reaction late: the dinosaur sees
// the suit as a pursuer would, and the player is told the dinosaur through the same gate the game follows it by.
import { TICK_RATE } from "../../shared/coords.ts";
import { Course, GATE_CATCH, GATE_FLEE } from "../../shared/flight/course.ts";
import { creatureEnvelope } from "../../shared/flight/creature-measure.ts";
import { SOFT_LANDING } from "../../shared/flight/suit.ts";
import type { Rng } from "../../shared/rng.ts";
import { type Body, JET_BOOST, JET_CAPACITY, stepOut } from "../../shared/sim/character.ts";
import { capsuleFree, type CollisionWorld } from "../../shared/world/collide.ts";
import type { SpotDinosaur } from "../../server/flight-spot.ts";
import { coreRegistry } from "../../tests/fixtures/world.ts";
import { Opponent, type OpponentKind, type Seen } from "./opponents.ts";
import { emptyTouch, MISTAKES, touchdownCost } from "./rules-course.ts";

/** Seconds a dinosaur is met for, after it comes (spot.ts AFTER). */
export const MEET_SECONDS = 20;
const reg = coreRegistry(), survivor = reg.move[reg.index.get("core:survivor")!]!;
const RING = 16, EDGE = 30, PROGRESS = .35, CAUGHT = -12, WON = 9, NONE = -7;

/** What a course keeps count of for walls, touchdowns and its time aloft. */
export interface Tally {
  touching: boolean;
  contacts: number;
  touchdowns: number;
  hardLandings: number;
  unsafeLandings: number;
  groundTicks: number;
  airborneTicks: number;
  emptyTicks: number;
  boostTicks: number;
}

/** One meeting: the dinosaur, what each saw of the other, the gate the player is told it by, and how it ended. */
export class Meeting {
  readonly course = new Course();
  opp!: Opponent;
  threat = true;
  radius = 0;
  near = 0;
  reaction = 6;
  ticks = 0;
  clear = 0;
  end = "";
  gap = 0;
  private readonly suit = new Float64Array(RING * 6);
  private readonly them = new Float64Array(RING * 6);

  /**
   * Sets spot `s`'s dinosaur down by `b` as the game does, off the way it heads (toward `toward` where it hardly moves).
   * Returns false where there is no room for it.
   */
  begin(w: CollisionWorld, b: Body, s: SpotDinosaur, toward: { x: number; z: number }, rng: Rng, reaction: number): boolean {
    const kind = reg.index.get(s.species)!, op = reg.move[kind]!, env = op.flies ? creatureEnvelope(op) : null;
    const threat = this.threat = s.kind === "threat";
    const how: OpponentKind = threat ? (s.air ? (rng.float() < .5 ? "pursue" : "navigate") : rng.float() < .5 ? "stalk" : "stand")
      : s.air ? "wheel" : rng.float() < .6 ? "stand" : "walk";
    const level = Math.hypot(b.vx, b.vz), head = level > 2 ? Math.atan2(b.vx, b.vz) : Math.atan2(toward.x - b.x, toward.z - b.z), a = head + s.bearing;
    const size = w.hf.sizeX, clamp = (v: number) => Math.max(EDGE, Math.min(size - EDGE, v));
    let x = clamp(b.x + Math.sin(a) * s.dist), z = clamp(b.z + Math.cos(a) * s.dist);
    const ground = w.hf.heightAt(x, z), y = s.air ? Math.max(ground + 4, b.y + s.up) : ground + .05;
    if (!capsuleFree(w, x, y, z, op.radius, op.height)) {
      let found = false;
      for (let d = 1; d <= 30 && !found; d++) for (let i = 0, n = Math.ceil(2 * Math.PI * d); i < n && !found; i++) {
        const px = x + d * Math.sin(i / n * 2 * Math.PI), pz = z + d * Math.cos(i / n * 2 * Math.PI);
        if (capsuleFree(w, px, Math.max(y, w.hf.heightAt(px, pz) + .05), pz, op.radius + 1, op.height)) { x = px; z = pz; found = true; }
      }
      if (!found) return false;
    }
    const face = Math.atan2(b.x - x, b.z - z), gain = 2 + 2 * rng.float(), speed = .8 + .4 * rng.float();
    const loop: number[] = [];
    if (how === "wheel") for (let i = 0; i < 6; i++) {
      const q = face + Math.PI + i / 6 * 2 * Math.PI;
      loop.push(clamp(x + 18 * Math.sin(q) - 18 * Math.sin(face + Math.PI)), y + op.height / 2, clamp(z + 18 * Math.cos(q) - 18 * Math.cos(face + Math.PI)));
    }
    const top = (env ? env.sprint : op.walkSpeed) * (threat && s.air ? speed : 1);
    this.opp = new Opponent(how, s.species, op.radius, op.height, reg.reach[kind] ?? 0,
      { top, accel: env ? env.accel : op.accelGround, turn: env ? env.turn : Math.PI, climb: env ? Math.max(env.climb, env.dive) : 0 }, loop, 4, gain);
    const d = Math.hypot(b.x - x, b.y - y, b.z - z) || 1, v = threat && s.air && env ? env.speed : 0, walk = how === "walk" ? op.walkSpeed : 0;
    const dl = Math.hypot(x - b.x, z - b.z) || 1;
    this.opp.set(x, y, z, (b.x - x) / d * v + (x - b.x) / dl * walk, (b.y - y) / d * v, (b.z - z) / d * v + (z - b.z) / dl * walk, walk > 0 ? face + Math.PI : face);
    this.radius = s.radius;
    this.near = survivor.radius + op.radius + (reg.reach[kind] ?? 0);
    this.reaction = reaction;
    this.ticks = this.clear = 0;
    this.end = "";
    const c = this.course.clear();
    c.r = survivor.radius;
    c.h = survivor.height;
    c.add(threat ? GATE_FLEE : GATE_CATCH, x, y + op.height / 2, z, 0, 1, 2, 2, s.radius);
    for (let k = 0; k < RING; k++) {
      this.note(this.suit, k, b.x, b.y + survivor.height / 2, b.z, b.vx, b.vy, b.vz);
      this.note(this.them, k, x, y + op.height / 2, z, this.opp.vx, this.opp.vy, this.opp.vz);
    }
    this.gap = this.gapOf(b);
    this.see();
    return true;
  }

  private note(ring: Float64Array, tick: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    const at = (tick % RING) * 6;
    ring[at] = x; ring[at + 1] = y; ring[at + 2] = z; ring[at + 3] = vx; ring[at + 4] = vy; ring[at + 5] = vz;
  }

  private gapOf(b: Body): number {
    const o = this.opp;
    return Math.hypot(o.x - b.x, o.y + o.h / 2 - b.y - survivor.height / 2, o.z - b.z);
  }

  /** The player's gate: the dinosaur where it was a reaction ago, carried on by the velocity it had (Flight.targetAt). */
  private see(): void {
    const at = ((this.ticks - this.reaction + RING * 64) % RING) * 6, r = this.them, age = this.reaction / TICK_RATE;
    this.course.move(0, r[at]! + r[at + 3]! * age, r[at + 1]! + r[at + 4]! * age, r[at + 2]! + r[at + 5]! * age, r[at + 3]!, r[at + 4]!, r[at + 5]!);
  }

  private readonly seen: Seen = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };

  /** A tick after the suit has moved: the dinosaur moves seeing the suit a reaction late. Returns the reward and judges the end. */
  step(w: CollisionWorld, b: Body): number {
    const at = ((this.ticks - this.reaction + RING * 64) % RING) * 6, r = this.suit, age = this.reaction / TICK_RATE, s = this.seen;
    s.x = r[at]! + r[at + 3]! * age; s.y = r[at + 1]! + r[at + 4]! * age; s.z = r[at + 2]! + r[at + 5]! * age;
    s.vx = r[at + 3]!; s.vy = r[at + 4]!; s.vz = r[at + 5]!;
    this.opp.step(s, w);
    this.ticks++;
    const o = this.opp;
    this.note(this.suit, this.ticks, b.x, b.y + survivor.height / 2, b.z, b.vx, b.vy, b.vz);
    this.note(this.them, this.ticks, o.x, o.y + o.h / 2, o.z, o.vx, o.vy, o.vz);
    this.see();
    const gap = this.gapOf(b), opened = gap - this.gap;
    this.gap = gap;
    let reward = PROGRESS * (this.threat ? opened : -opened);
    if (this.threat) {
      if (gap < this.near) this.end = "caught";
      else if ((this.clear = gap >= this.radius ? this.clear + 1 : 0) >= TICK_RATE) this.end = "away";
    } else if (gap <= this.radius) this.end = "catch";
    if (!this.end && this.ticks >= MEET_SECONDS * TICK_RATE) this.end = "none";
    if (this.end) reward += this.end === "caught" ? CAUGHT : this.end === "none" ? NONE : WON;
    return reward;
  }
}

/** Counts and prices a wall begun or touched, and a touchdown, as the courses under the game's rules do. */
export function mistakes(k: Tally, b: Body, wasGrounded: boolean): number {
  let cost = 0;
  if (b.grounded) k.groundTicks++;
  else {
    k.airborneTicks++;
    if (b.jetSpent >= JET_CAPACITY * .98) k.emptyTicks++;
    if (b.jetThrust >= JET_BOOST) k.boostTicks++;
  }
  const touching = stepOut.wallInto > .25;
  if (touching && !k.touching) {
    k.contacts++;
    cost += MISTAKES.scale * MISTAKES.wall * (2 + .4 * stepOut.wallInto);
  } else if (touching) cost += .05;
  k.touching = touching;
  if (!wasGrounded && b.grounded) {
    const speed = stepOut.landSpeed;
    k.touchdowns++;
    if (speed > SOFT_LANDING) k.hardLandings++;
    if (speed > 12) k.unsafeLandings++;
    cost += MISTAKES.scale * MISTAKES.touch * touchdownCost(speed) + emptyTouch(b);
  }
  return -cost;
}
