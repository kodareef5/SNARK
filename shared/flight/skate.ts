// The street skateboard as a craft for the pilot (shared/flight/craft.ts), ridden with a player's keys through the game's
// own step (shared/sim/skateboard.ts): W pushes, S brakes, A and D carve, Space held and let go pops, R flips, C grabs,
// Shift grinds, X manuals. What the board does is read from its envelope (shared/flight/skate-measure.ts), measured at
// start from the board's own spec, surfaces and step; the numbers written here are the pilot's own taste, not the board's.
//
// The reflex carves toward the velocity wanted and pushes or brakes for its speed; a manoeuvre asks for a pop, a trick or
// a grind through the reference's burst, and the reflex presses it in the rhythm the board reads: a fresh press, a hold, a
// let go. It never starts a trick the air left cannot finish, never holds a grab or a spin into the ground, and keeps its
// balance on an edge or a manual. Showing off is a scoring term, the points a look lands worth seconds, not a pilot.

import { TICK_RATE } from "../coords.ts";
import { BTN_CROUCH, BTN_JUMP, BTN_PRONE, BTN_RELOAD, BTN_SPRINT, Body } from "../sim/character.ts";
import { BAIL, FLIP, GRAB, GRIND, MANUAL, OLLIE, REVERT, ROLL, SLIDE, type SkateState } from "../sim/skate-state.ts";
import { T_HEELFLIP, T_IMPOSSIBLE, T_KICKFLIP, T_POP_SHOVE, T_VARIAL_KICKFLIP, trickOf } from "../sim/skate-tricks.ts";
import { stepVehicleBody, vehicleStep } from "../sim/vehicle-body.ts";
import type { WheelVehicleDefinition } from "../sim/vehicle.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { frame, frameOf } from "../world/frame.ts";
import { castWorld, HIT_NONE, HIT_TERRAIN, rayHit } from "../world/ray.ts";
import { Found } from "../world/structures.ts";
import { vehicleSurfaceAt } from "../world/vehicle-surface.ts";
import type { SkateEnvelope } from "./skate-measure.ts";
import { EVEN, scaled, type Traits } from "./traits.ts";
import { GATE_STOP, type Aim } from "./course.ts";
import type { Craft, CraftState, Fair, Manoeuvre, Moving, Ref } from "./craft.ts";
import type { Prices } from "./pilot.ts";


/** What the reference's burst asks of the reflex this tick. */
export const B_CROUCH = 1, B_FLIP = 2, B_GRAB = 3, B_SPIN = 4, B_GRIND = 5, B_MANUAL = 6, B_BACK = 7, B_PERFECT = 8;

/** Manoeuvre ids, in the order of SKATE_MANOEUVRES. */
export const CARVE = 0, CENTRE = 1, WIDE_L = 2, WIDE_R = 3, TURN_L = 4, TURN_R = 5, BRAKE = 6, SLOW = 7, BACK = 8, OLLIE_NOW = 9,
  OLLIE_HIGH = 10, OLLIE_LIP = 11, GRIND_ON = 12, TRICK_FLIP = 13, TRICK_GRAB = 14, TRICK_SPIN = 15, MANUAL_ON = 16, STOP = 17;

/** Ticks a look flies each manoeuvre: a full pop and its air. All of them open at once fit the flight's default cap of 600 steps. */
const HORIZON = 34;

export const SKATE_MANOEUVRES: readonly Manoeuvre[] = [
  { id: CARVE, name: "carve", horizon: HORIZON },
  { id: CENTRE, name: "centre", horizon: HORIZON },
  { id: WIDE_L, name: "wide left", horizon: HORIZON },
  { id: WIDE_R, name: "wide right", horizon: HORIZON },
  { id: TURN_L, name: "turn left", horizon: HORIZON },
  { id: TURN_R, name: "turn right", horizon: HORIZON },
  { id: BRAKE, name: "brake", horizon: HORIZON },
  { id: SLOW, name: "slow", horizon: HORIZON },
  { id: BACK, name: "back off", horizon: HORIZON },
  { id: OLLIE_NOW, name: "ollie", horizon: HORIZON },
  { id: OLLIE_HIGH, name: "ollie high", horizon: HORIZON },
  { id: OLLIE_LIP, name: "ollie at the lip", horizon: HORIZON },
  { id: GRIND_ON, name: "grind", horizon: HORIZON },
  { id: TRICK_FLIP, name: "flip", horizon: HORIZON },
  { id: TRICK_GRAB, name: "grab", horizon: HORIZON },
  { id: TRICK_SPIN, name: "spin", horizon: HORIZON },
  { id: MANUAL_ON, name: "manual", horizon: HORIZON },
  { id: STOP, name: "stop", horizon: HORIZON },
];

/** Ticks a manoeuvre's own part lasts before it carves on as the plain carve does. */
const WIDE_TICKS = 12, TURN_TICKS = 20, BRAKE_TICKS = 10, SLOW_TICKS = 18, BACK_TICKS = 18, MANUAL_TICKS = 24;
/** Radians a wide line and a turn swing off the way. */
const WIDE_ANGLE = 0.5, TURN_ANGLE = 1.3;
/** Ticks of Space for a tap. */
const TAP = 1;
/** By character: the least share of its top speed a rider wishes, how much earlier and later than even it brakes, and how
 * much slower and faster than a full-lock carve allows it enters a turn. */
const PACE_LEAST = 0.72, BRAKE_EARLY = 0.75, BRAKE_LATE = 1.3, ENTRY_TIMID = 0.85, ENTRY_BOLD = 1.12;
/** Metres a second under the speed wanted at which it pushes: as near as the board's push strokes allow. */
const PUSH_SLACK = 0.05;
/** Radians of heading error a tick's full lock is asked for, as a share of the turn there is. */
const STEER_GAIN = 2.2;
/** Balance on an edge or a manual: the stick asked for each point of it, and the share of the balance that falls at which a ride is let go of. */
const BALANCE_GAIN = 1.4, BALANCE_LET_GO = 0.65;
/** Air ticks a trick is started with to spare, ticks a grab is let go before the ground, and ticks of the board's
 * Perfect window kept back for a landing foreseen a tick late. */
const SPARE = 1, GRAB_LET_GO = 3, PERFECT_EARLY = 2;
/** A stop dead takes off this many ticks' worth of the hardest braking at least: less is a scrape. */
const GRAZE_TICKS = 4;
/** What a bail is priced as, metres a second of impact: a fall, the rider off, the line lost. */
export const BAIL_HIT = 9;
/** Seconds a look ending on its way to a landing that bails is priced, as the pilot prices a bail met within the look. */
const BAIL_AHEAD = 7.5;
/** Ticks a look's end is braked on for to see a bail it cannot escape, and the share of a drop that bails that is looked at. */
const BRAKE_LOOK = 40, DROP_SHARE = 0.5;
/** The least speed tricks are begun at, and how far over the least speed an edge catches at a grind is begun. */
const TRICK_SPEED = 2.5, GRIND_OVER = 1.1;
/** Radians off the way wanted within which a trick pops. */
const TRICK_LINED = 0.25;
/** The share of the catch's height above an edge a grind's pop aims to come down through. */
const CATCH_SHARE = 0.6;
/** Seconds each metre a second lost is worth beyond what the course's swing prices: the push it takes to win it back. */
const LOST_PRICE = 0.17;
/** Points of a line (with its multiplier) a second of the way is worth when showing off, the most seconds a look's points are
 * worth, and the seconds of the way left below which there is no room for a trick and above which there is room enough. */
export const POINTS_A_SECOND = 150;
const SHOW_MOST = 0.8, ROOM_LEAST = 2, ROOM_ENOUGH = 4;
/** Flip directions taken in turn, so a line does not repeat itself. */
const FLIPS = [T_KICKFLIP, T_HEELFLIP, T_POP_SHOVE, T_IMPOSSIBLE, T_VARIAL_KICKFLIP];

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** The board's state as the pilot copies it, and what the reflex and the manoeuvre in hand remember. */
export class SkateRide implements CraftState {
  readonly body: Body = new Body();
  /** The keys sent last tick. */
  buttons = 0;
  moveX = 0;
  moveZ = 0;
  /** The manoeuvre's pop has gone (it left the ground after a crouch), and its trick has been asked for. */
  popped = false;
  asked = false;
  /** Ticks of the crouch so far. */
  crouch = 0;
  /** The manoeuvre is bringing it to a stop: speed lost is no loss. */
  stopping = false;
  /** The rider's character (shared/flight/traits.ts), which the pilot sets. */
  traits: Traits = EVEN;
  /** Seconds of the course left, as the host last told it: no trick is begun without room for it. */
  left = Infinity;
  /** An edge ahead to grind (its near end, its way along travel, its far end's distance and its height), or none. */
  edge = false;
  ex = 0;
  ez = 0;
  edx = 0;
  edz = 0;
  elen = 0;
  ey = 0;
  /** What it was copied from, for the craft's runs (SkateCraft.step): its own copy's mark, its source's, ticks stepped
   * since, the run it follows or writes, and whether it writes it. */
  mark = 0;
  src = -1;
  k = 0;
  run = -1;
  writes = false;
}

/** Runs a look keeps at most, and ticks of each. */
const RUNS = 24, RUN_TICKS = 64;

export class SkateKeys {
  moveX = 0;
  moveZ = 0;
  buttons = 0;
}

/** Whether an edge or a manual holds the board. */
const edged = (s: SkateState | null): boolean => !!s && (s.move === GRIND || s.move === SLIDE || s.move === MANUAL);
const level = (b: Moving): number => Math.sqrt(b.vx * b.vx + b.vz * b.vz);

/** The way the board travels on the ground, radians on the yaw circle. */
export function headingOf(b: Body): number {
  if (level(b) > 0.3) return Math.atan2(b.vx, b.vz);
  const s = b.skate;
  return b.vehicleYaw - (s?.switched ? Math.PI : 0) - ((s?.spin ?? 0) * Math.PI) / 180;
}

/** Ticks until the board in the air comes down onto what is under it, falling at `g`. */
export function airLeft(w: CollisionWorld, b: Body, g: number): number {
  if (b.grounded) return 0;
  const h = castWorld(w, b.x, b.y, b.z, 0, -1, 0, 30, true) !== HIT_NONE ? rayHit.t : Math.max(0, b.y - w.hf.heightAt(b.x, b.z));
  const t = (b.vy + Math.sqrt(b.vy * b.vy + 2 * g * h)) / g;
  return Math.floor(t * TICK_RATE);
}

/** Metres a second the board in the air will come down at onto what is under it, falling at `g`. */
export function landingSpeed(w: CollisionWorld, b: Body, g: number): number {
  const h = castWorld(w, b.x, b.y, b.z, 0, -1, 0, 40, true) !== HIT_NONE ? rayHit.t : Math.max(0, b.y - w.hf.heightAt(b.x, b.z));
  return Math.sqrt(b.vy * b.vy + 2 * g * h);
}

/** The rolling of the surface under the board: what its wheels' step reads there (shared/world/vehicle-surface.ts). */
export function rollingUnder(w: CollisionWorld, b: Body): number {
  const hit = castWorld(w, b.x, b.y + 0.1, b.z, 0, -1, 0, 0.6, true);
  return vehicleSurfaceAt(w, hit === HIT_NONE ? HIT_TERRAIN : hit, rayHit.ref, b.x, b.z).rolling;
}

/** Whether the ground ahead of a rolling board falls away `deep` metres or more, within a second of its travel. */
export function dropAhead(w: CollisionWorld, b: Body, deep: number): boolean {
  const speed = level(b);
  if (speed < 2) return false;
  const fx = b.vx / speed, fz = b.vz / speed;
  for (let k = 1; k <= 3; k++) {
    const d = 0.5 + speed * 0.3 * k, x = b.x + fx * d, z = b.z + fz * d;
    const y = castWorld(w, x, b.y + 0.5, z, 0, -1, 0, 8, true) !== HIT_NONE ? b.y + 0.5 - rayHit.t : -Infinity;
    if (y < b.y - deep) return true;
  }
  return false;
}

/** The points of a line as it would bank now. */
const lineWorth = (s: SkateState | null): number => (s ? s.points * Math.max(1, s.chain) : 0);

/** Points banked or in the line from `from` to `to`; a line lost to a bail is no gain. */
export function pointsGained(from: SkateState | null, to: SkateState | null): number {
  if (!to) return 0;
  const banked = !!from && to.banks !== from.banks;
  return banked ? to.bank - lineWorth(from) + lineWorth(to) : lineWorth(to) - lineWorth(from);
}

/** The speed of what a step from `was` (the move before it) struck: a bail priced high, a stop dead at its speed. */
export function skateHit(was: number, b: Body, impact: number, graze: number): number {
  const s = b.skate;
  if (s && s.move === BAIL && was !== BAIL) return BAIL_HIT + impact;
  return impact > graze ? impact : 0;
}

/** What one real tick met, read from the board before and after it, where the step's own report is not to hand. */
export function skateMet(before: Body, after: Body, graze: number): number {
  const was = before.skate?.move ?? ROLL, s = after.skate;
  if (s && s.move === BAIL && was !== BAIL) return BAIL_HIT;
  // A stop dead on the ground: a kerb, a wall, a car, more than braking takes off in the ticks of a graze.
  const drop = level(before) - level(after);
  if (before.grounded && after.grounded && !edged(s) && drop > graze) return level(before);
  return 0;
}

export class SkateCraft implements Craft<SkateRide, SkateKeys> {
  readonly name: string;
  readonly manoeuvres = SKATE_MANOEUVRES;
  /**
   * A board answers faster than a suit: it looks every 3 ticks, each manoeuvre as far as its own horizon; a look due by the
   * clock flies the one in hand alone while it goes as foreseen and nothing ahead was foreseen to strike or bail.
   */
  readonly looks: Partial<Prices>;
  readonly cruise: number;
  readonly accel: number;
  readonly climb = 4;
  readonly def: WheelVehicleDefinition;
  /** The board as measured (shared/flight/skate-measure.ts). */
  readonly env: SkateEnvelope;
  /** Metres a second lost in a tick below which a stop dead is a scrape. */
  readonly graze: number;
  /** How much the points of a line are worth: 0 gets there, 1 shows off on the way. */
  readonly show: number;
  /** The world the program reads the air left against. */
  readonly w: CollisionWorld;
  /** A look's end braked on to a stop, near a drop: whether a bail still lies ahead of it. */
  private readonly braked = new SkateRide();
  private readonly brakeKeys = new SkateKeys();
  /** Steps taken by those brakings, which the pilot's own count of a look's steps leaves out. */
  brakeSteps = 0;
  /** Steps of a look taken from an earlier manoeuvre's run, the same keys from the same state, instead of stepping; and
   * whether runs are kept for it (off, every tick is stepped). */
  sharedSteps = 0;
  share = true;
  /**
   * The runs of the look under way, as a tree: each the keys pressed and the state after, tick by tick, from the tick it
   * parted from its parent's (-1 the look's start). `origin` is the mark of the state they were all copied from.
   */
  private origin = -1;
  private marks = 0;
  private runs = 0;
  private readonly parent = new Int8Array(RUNS);
  private readonly split = new Int16Array(RUNS);
  private readonly len = new Int16Array(RUNS);
  private readonly runX = new Int16Array(RUNS * RUN_TICKS);
  private readonly runZ = new Int16Array(RUNS * RUN_TICKS);
  private readonly runButtons = new Int32Array(RUNS * RUN_TICKS);
  private readonly runHit = new Float64Array(RUNS * RUN_TICKS);
  private readonly runBody: Body[] = [];

  constructor(env: SkateEnvelope, w: CollisionWorld, show = 0) {
    this.env = env;
    this.def = env.def;
    this.cruise = env.cruiseMost;
    this.accel = env.brakingLeast;
    this.graze = (GRAZE_TICKS * Math.max(...env.braking)) / TICK_RATE;
    this.w = w;
    this.show = show;
    this.name = show > 0 ? "skate show" : "skate";
    this.looks = { every: 3, horizon: 0, probe: 12, probeSlack: 0.2, probeTrouble: 1.5, crowdEvery: 1 };
  }

  state(): SkateRide {
    return new SkateRide();
  }

  keys(): SkateKeys {
    return new SkateKeys();
  }

  copy(into: SkateRide, from: SkateRide): void {
    into.body.copy(from.body);
    into.buttons = from.buttons;
    into.moveX = from.moveX;
    into.moveZ = from.moveZ;
    into.popped = from.popped;
    into.asked = from.asked;
    into.crouch = from.crouch;
    into.stopping = from.stopping;
    into.traits = from.traits;
    into.left = from.left;
    into.edge = from.edge;
    into.ex = from.ex;
    into.ez = from.ez;
    into.edx = from.edx;
    into.edz = from.edz;
    into.elen = from.elen;
    into.ey = from.ey;
    into.mark = ++this.marks;
    into.src = from.mark;
    into.k = 0;
    into.run = -1;
    into.writes = false;
  }

  open(m: Manoeuvre, s: SkateRide): boolean {
    const b = s.body, sk = b.skate, id = m.id;
    if (sk && (sk.move === BAIL || sk.move === REVERT)) return id === CARVE || id === CENTRE;
    const rolling = b.grounded && !edged(sk), speed = level(b);
    if (id === BACK) return rolling && speed < 0.3;
    if (id <= SLOW || id === STOP) return true;
    if (id === OLLIE_NOW || id === OLLIE_HIGH || id === OLLIE_LIP) return rolling;
    if (id === GRIND_ON) return rolling && speed > this.env.grindLeast + GRIND_OVER && this.env.grinds && edgeAhead(this.w, this.env, b, s);
    // Tricks are for showing off, where the way left has room for one; a manual from the speed one starts at.
    if (this.show === 0 || !(s.left > ROOM_LEAST)) return false;
    if (id === MANUAL_ON) return rolling && speed > Math.max(TRICK_SPEED, this.env.manualLeast);
    return rolling && speed > TRICK_SPEED;
  }

  /**
   * Past its own part, or its pop gone and its trick asked, a manoeuvre carves on as the plain carve does. What `s`
   * remembers is the manoeuvre in hand's, so only one under way (`t` past 0) is judged by it.
   */
  alike(m: Manoeuvre, t: number, s: SkateRide): number {
    const id = m.id;
    if (id === CARVE) return -1;
    if (id >= OLLIE_NOW && id <= OLLIE_LIP) return t > 0 && s.popped && s.body.grounded ? CARVE : -1;
    if (id >= TRICK_FLIP && id <= TRICK_SPIN) return t > 0 && s.popped && s.asked && s.body.grounded ? CARVE : -1;
    const part = id === WIDE_L || id === WIDE_R ? WIDE_TICKS : id === TURN_L || id === TURN_R ? TURN_TICKS : id === BRAKE ? BRAKE_TICKS
      : id === SLOW ? SLOW_TICKS : id === BACK ? BACK_TICKS : id === MANUAL_ON ? MANUAL_TICKS : Infinity;
    return t >= part ? CARVE : -1;
  }

  begin(_m: Manoeuvre, s: SkateRide): void {
    s.popped = false;
    s.asked = false;
    s.crouch = 0;
  }

  program(m: Manoeuvre, t: number, s: SkateRide, aim: Aim, ref: Ref): void {
    ref.clear();
    const id = m.id, b = s.body, sk = b.skate;
    const stop = aim.kind === GATE_STOP;
    s.stopping = stop && aim.last && (id === STOP || aim.dist < 8);
    // The ground under it says how fast a push holds and how hard it brakes.
    // The rider's pace is the share of that it wishes; a bold one leaves its braking late and carves in faster.
    const env = this.env, tr = s.traits, rolling = rollingUnder(this.w, b);
    const cruise = scaled(env.cruiseFor(rolling), tr.pace, PACE_LEAST, 1), braking = env.brakingFor(rolling);
    const late = scaled(1, tr.boldness, BRAKE_EARLY, BRAKE_LATE), entry = scaled(1, tr.boldness, ENTRY_TIMID, ENTRY_BOLD);
    if (id === STOP) {
      seek(env, b, aim, cruise, braking * late, entry, true, ref);
      if (aim.dist < 6 || level(b) * level(b) / (2 * braking * late) > aim.dist - 0.5) ref.vx = ref.vz = 0;
      this.perfectNow(b, ref);
      return;
    }
    let cap = cruise;
    if (id === SLOW && t < SLOW_TICKS) cap = cruise * 0.5;
    seek(env, b, aim, cap, braking * late, entry, id !== CENTRE, ref);
    if (id === OLLIE_LIP && !s.popped && b.grounded) {
      // Rolled on until the ground ahead drops away or rises a kerb's height, then a tap.
      if ((s.crouch > 0 || lipAhead(this.w, env, b)) && s.crouch < TAP) ref.burst = B_CROUCH;
      return;
    }
    if (id === GRIND_ON && !s.popped && b.grounded) {
      // Onto the edge's line ahead, and a pop timed to come down on it; with no edge, a plain carve.
      if (s.edge && (s.crouch > 0 || grindApproach(env, b, s, cruise, ref)) && s.crouch < TAP) ref.burst = B_CROUCH;
      return;
    }
    if ((id === WIDE_L || id === WIDE_R) && t < WIDE_TICKS) turnRef(ref, id === WIDE_L ? WIDE_ANGLE : -WIDE_ANGLE);
    else if ((id === TURN_L || id === TURN_R) && t < TURN_TICKS) turnRef(ref, id === TURN_L ? TURN_ANGLE : -TURN_ANGLE);
    else if (id === BRAKE && t < BRAKE_TICKS) ref.vx = ref.vz = 0;
    else if (id === BACK && t < BACK_TICKS) ref.burst = B_BACK;
    if (this.perfectNow(b, ref)) return;
    if (id < OLLIE_NOW || id === STOP) return;
    // A pop, held for its manoeuvre's ticks and let go; then what the manoeuvre does in the air.
    if (!s.popped) {
      if (!b.grounded && sk && sk.move === OLLIE) {
        s.popped = true;
      } else if (id === MANUAL_ON) {
        if (t < MANUAL_TICKS) ref.burst = B_MANUAL;
        return;
      } else {
        // A grab and a spin pop as high as their air wants, from the first tick off the ground.
        const hold = id === OLLIE_HIGH ? env.chargeTicks : id === OLLIE_NOW || id === TRICK_FLIP ? TAP
          : env.holdFor(1 + (id === TRICK_GRAB ? env.grabLeast + GRAB_LET_GO : env.spinTicks) + SPARE);
        // A trick pops once the board runs along the way wanted, so its air carries it on along the line, not off it.
        const lined = s.crouch > 0 || id < TRICK_FLIP || Math.abs(wrap(Math.atan2(ref.vx, ref.vz) - headingOf(b))) < TRICK_LINED;
        if (s.crouch < hold && lined && (b.grounded || (sk?.grace ?? 0) > 0)) ref.burst = B_CROUCH;
        return;
      }
    }
    // Down again it carves on; Space held from a Perfect is let go there, and pops again as a player's does.
    if (b.grounded && !edged(sk)) return;
    if (id === GRIND_ON) {
      ref.burst = B_GRIND;
      return;
    }
    const air = airLeft(this.w, b, env.gravity);
    if (id === TRICK_FLIP && !s.asked && sk && sk.move === OLLIE && air >= trickOf(FLIPS[sk.count % FLIPS.length]!).ticks + SPARE) ref.burst = B_FLIP;
    else if (id === TRICK_GRAB && sk && (sk.move === GRAB ? air > GRAB_LET_GO : !s.asked && sk.move === OLLIE && air >= env.grabLeast + GRAB_LET_GO + SPARE)) ref.burst = B_GRAB;
    else if (id === TRICK_SPIN && sk && !s.asked && sk.move === OLLIE && air >= env.spinTicks + SPARE + 2) ref.burst = B_SPIN;
    // A trick done and the ground within the board's Perfect window: Space pressed for a Perfect.
    else if (s.asked && sk && sk.move === OLLIE && sk.pending > 0 && sk.spinRate === 0 && air <= env.perfectTicks - PERFECT_EARLY) ref.burst = B_PERFECT;
    ref.bx = sk ? sk.count : 0;
  }

  /**
   * Whether a trick done in this air comes down within the board's Perfect window, so Space is pressed for a Perfect
   * whichever manoeuvre took over in the air; it asks for it in `ref`.
   */
  private perfectNow(b: Body, ref: Ref): boolean {
    const sk = b.skate;
    if (b.grounded || !sk || sk.move !== OLLIE || sk.pending === 0 || sk.spinRate !== 0) return false;
    if (airLeft(this.w, b, this.env.gravity) > this.env.perfectTicks - PERFECT_EARLY) return false;
    ref.burst = B_PERFECT;
    ref.bx = sk.count;
    return true;
  }

  reflex(s: SkateRide, ref: Ref, _fair: Fair, keys: SkateKeys): void {
    const b = s.body, sk = b.skate;
    const speed = level(b);
    let x = 0, z = 0, buttons = 0;
    const held = s.buttons;
    if (sk && edged(sk)) {
      // On an edge or a manual the stick keeps the balance; Shift or X stays held while the ride is wanted.
      x = clamp(Math.round(-sk.balance * BALANCE_GAIN), -127, 127);
      const keep = Math.abs(sk.balance) < BALANCE_LET_GO * this.env.balanceMost;
      if (sk.move === MANUAL) { if (ref.burst === B_MANUAL && keep) buttons |= BTN_PRONE; }
      else if (ref.burst === B_GRIND && keep) buttons |= BTN_SPRINT;
    } else if (b.grounded) {
      const want = Math.sqrt(ref.vx * ref.vx + ref.vz * ref.vz), heading = headingOf(b);
      const way = want > 0.1 ? Math.atan2(ref.vx, ref.vz) : heading;
      const err = wrap(way - heading);
      const rate = this.env.turnRate(speed);
      x = -clamp(Math.round(((err * scaled(STEER_GAIN, s.traits.smoothness, 1.3, 0.75)) / rate) * 127), -127, 127);
      // Pushing toward the speed wanted along the way it faces; braking only from a roll, never from standing (it would step back).
      const along = want * Math.max(0, Math.cos(err));
      if (along > speed + PUSH_SLACK) z = 127;
      else if (want < speed - 0.4 && (speed > 0.2 || s.moveZ < 0)) z = -Math.round(127 * clamp((speed - want) / 1.5, 0.35, 1));
      if (ref.burst === B_BACK) {
        // S from standing steps the board back.
        x = 0;
        z = -127;
      } else if (ref.burst === B_CROUCH) {
        buttons |= BTN_JUMP;
        // Straight for the pop: a carve key held in the air would spin it.
        x = 0;
      } else if (ref.burst === B_MANUAL && speed >= this.env.manualLeast) {
        buttons |= BTN_PRONE;
        x = 0;
      }
    } else {
      // In the air: nothing on the stick but what a trick asks; Space held from a crouch is let go at once.
      if (ref.burst === B_CROUCH && (sk?.grace ?? 0) > 0) buttons |= BTN_JUMP;
      if (ref.burst === B_GRIND) buttons |= BTN_SPRINT;
      else if (ref.burst === B_FLIP) {
        // A fresh press of R, with a fresh movement key for the flip it picks.
        if ((held & BTN_RELOAD) === 0) {
          buttons |= BTN_RELOAD;
          const trick = FLIPS[ref.bx % FLIPS.length]!;
          if (trick === T_HEELFLIP) x = 127;
          else if (trick === T_POP_SHOVE) z = -127;
          else if (trick === T_IMPOSSIBLE) z = 127;
          else if (trick === T_VARIAL_KICKFLIP) { z = 127; x = -127; }
          else x = -127;
        }
      } else if (ref.burst === B_GRAB) buttons |= BTN_CROUCH;
      else if (ref.burst === B_PERFECT || ((held & BTN_JUMP) !== 0 && (sk?.perfect ?? 0) > 0)) buttons |= BTN_JUMP;
      else if (ref.burst === B_SPIN) {
        // Held until it turns, then let go: it finishes the half turn it is in.
        if (!sk || sk.spin === 0) x = 127;
      }
    }
    keys.moveX = x;
    keys.moveZ = z;
    keys.buttons = buttons;
  }

  /**
   * One tick of the board's own step. In a look, every manoeuvre starts from the same state, and many press the same keys
   * for a while (a stop and a carve until the braking, an ollie at the lip until the lip): a tick whose keys match an
   * earlier run's from the same state takes that run's state after it, which the step would make again exactly.
   */
  step(w: CollisionWorld, s: SkateRide, keys: SkateKeys): number {
    const b = s.body, was = b.skate?.move ?? ROLL, k = s.k++;
    if (k === 0 && s.src !== this.origin) {
      this.origin = s.src;
      this.runs = 0;
    }
    if (this.share && s.src === this.origin && !s.writes && k < RUN_TICKS) {
      let r = s.run;
      if (r < 0 || !this.pressed(r, k, keys)) {
        r = -1;
        for (let i = 0; i < this.runs; i++) if (this.parent[i] === s.run && this.split[i] === k && this.pressed(i, k, keys)) r = i;
      }
      if (r >= 0) {
        s.run = r;
        b.copy(this.runBody[r * RUN_TICKS + k]!);
        this.sharedSteps++;
        return this.after(s, keys, was, this.runHit[r * RUN_TICKS + k]!);
      }
      // Parted from every run: its own, from here.
      if (this.runs < RUNS) {
        const n = this.runs++;
        this.parent[n] = s.run;
        this.split[n] = k;
        this.len[n] = k;
        s.run = n;
        s.writes = true;
      } else s.src = -1;
    }
    stepVehicleBody(w, b, keys.moveX, keys.moveZ, keys.buttons, this.def);
    const hit = vehicleStep.impactSpeed;
    if (s.writes && k < RUN_TICKS && s.src === this.origin) {
      const at = s.run * RUN_TICKS + k;
      this.runX[at] = keys.moveX;
      this.runZ[at] = keys.moveZ;
      this.runButtons[at] = keys.buttons;
      this.runHit[at] = hit;
      (this.runBody[at] ??= new Body()).copy(b);
      this.len[s.run] = k + 1;
    }
    return this.after(s, keys, was, hit);
  }

  /** Whether run `r` pressed `keys` at tick `k`, and holds the state after it. */
  private pressed(r: number, k: number, keys: SkateKeys): boolean {
    const at = r * RUN_TICKS + k;
    return k < this.len[r]! && this.runX[at] === keys.moveX && this.runZ[at] === keys.moveZ && this.runButtons[at] === keys.buttons;
  }

  /** After a step with `keys`: what the manoeuvre remembers of it, and the speed of what it struck. */
  after(s: SkateRide, keys: SkateKeys, was: number, impact: number): number {
    const b = s.body, sk = b.skate;
    if ((keys.buttons & BTN_JUMP) !== 0) s.crouch++;
    if (sk && (sk.move === FLIP || sk.move === GRAB || (sk.spin !== 0 && !b.grounded))) s.asked = true;
    if (!b.grounded && sk && sk.move === OLLIE) s.popped = true;
    s.buttons = keys.buttons;
    s.moveX = keys.moveX;
    s.moveZ = keys.moveZ;
    return skateHit(was, b, impact, this.graze);
  }

  /** Whether `s`, braked hard from here, still bails within BRAKE_LOOK ticks. */
  private bailsBraking(s: SkateRide): boolean {
    const b = this.braked, keys = this.brakeKeys;
    this.copy(b, s);
    keys.moveX = 0;
    keys.moveZ = -127;
    keys.buttons = 0;
    for (let k = 0; k < BRAKE_LOOK; k++) {
      const was = b.body.skate?.move ?? ROLL;
      stepVehicleBody(this.w, b.body, keys.moveX, keys.moveZ, keys.buttons, this.def);
      this.brakeSteps++;
      if (b.body.skate?.move === BAIL && was !== BAIL) return true;
      if (b.body.grounded && level(b.body) < 0.5) return false;
    }
    return false;
  }

  price(from: SkateRide, to: SkateRide, need: number): number {
    let p = 0;
    // A look that ends in the air on its way down to a landing that will bail has met the bail, only later; so has one
    // that ends rolling toward a drop it cannot brake short of without a bail.
    const env = this.env;
    if (!to.body.grounded && landingSpeed(this.w, to.body, env.gravity) >= env.landingBails) p += BAIL_AHEAD;
    else if (to.body.grounded && dropAhead(this.w, to.body, env.bailDrop * DROP_SHARE) && this.bailsBraking(to)) p += BAIL_AHEAD;
    if (!to.stopping) {
      const lost = level(from.body) - level(to.body);
      if (lost > 0) p += lost * LOST_PRICE;
    }
    // Points are worth time only where the way has room for them, and never more than a look's worth.
    const room = clamp((need - ROOM_LEAST) / (ROOM_ENOUGH - ROOM_LEAST), 0, 1);
    // An eager rider values a trick more, and will give more of its way for one.
    const keen = to.traits.eagerness, most = scaled(SHOW_MOST, keen, 0.5, 1.6);
    if (this.show > 0 && room > 0) p -= this.show * room * Math.min(most, (scaled(1, keen, 0.3, 2) * Math.max(0, pointsGained(from.body.skate, to.body.skate))) / POINTS_A_SECOND);
    return p;
  }
}

/** Turns the level velocity wanted by `a` radians toward +x of the way (left as the yaw circle runs). */
function turnRef(ref: Ref, a: number): void {
  const c = Math.cos(a), s = Math.sin(a);
  const x = ref.vx * c + ref.vz * s, z = -ref.vx * s + ref.vz * c;
  ref.vx = x;
  ref.vz = z;
}

/** Rolls for the aim's point (`line`) or its gate's middle at up to `cap`, slow enough to carve round to it, braking for a stop. */
function seek(env: SkateEnvelope, b: Body, aim: Aim, cap: number, braking: number, entry: number, line: boolean, ref: Ref): void {
  let tx = line ? aim.tx : aim.gx, tz = line ? aim.tz : aim.gz;
  if (!line && aim.back) {
    tx = aim.tx;
    tz = aim.tz;
  }
  const dx = tx - b.x, dz = tz - b.z, dist = Math.sqrt(dx * dx + dz * dz);
  let pace = cap;
  if (aim.kind === GATE_STOP) pace = Math.min(cap, Math.sqrt(2 * braking * 0.6 * Math.max(0, dist - 0.4)));
  // A turn tighter than a carve at this pace takes: slower, to the speed whose carve turns within the room there is.
  const err = Math.abs(wrap(Math.atan2(dx, dz) - headingOf(b)));
  if (err > 0.2 && dist > 0.5) pace = Math.min(pace, Math.max(2, entry * env.carveSpeed(dist / (2 * Math.sin(Math.min(err, Math.PI / 2))))));
  const ux = dist > 1e-6 ? dx / dist : 0, uz = dist > 1e-6 ? dz / dist : 0;
  ref.vx = ux * pace;
  ref.vz = uz * pace;
}

const found = new Found();
/** Metres ahead and to either side an edge to grind is looked for, and the most it may lie off the way of travel. */
const EDGE_AHEAD = 9, EDGE_SIDE = 2.5, EDGE_ALONG = 0.8;

/**
 * Whether an edge to grind lies ahead of the board on the ground, nearly along its travel and no higher than a pop lifts
 * it; the nearest is kept in `s` (its near end, its way, its length, its height).
 */
export function edgeAhead(w: CollisionWorld, env: SkateEnvelope, b: Body, s: SkateRide): boolean {
  s.edge = false;
  const speed = level(b);
  if (speed < 0.5) return false;
  const fx = b.vx / speed, fz = b.vz / speed;
  const cx = b.x + fx * EDGE_AHEAD * 0.5, cz = b.z + fz * EDGE_AHEAD * 0.5, reach = EDGE_AHEAD * 0.5 + EDGE_SIDE;
  const store = w.structs, n = store.query(cx - reach, cz - reach, cx + reach, cz + reach, found, b.y + 0.1, b.y + 1.0);
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const ref = found.refs[i]!, slot = ref & 65535, row = store.chunks[ref >>> 16]!;
    const lines = store.parts.grindLine?.[row.kind[slot]!];
    if (!lines) continue;
    frameOf(row.yaw[slot]!, row.twAt(slot));
    const c = frame.cos * frame.stretch, sn = frame.sin * frame.stretch;
    for (const line of lines) {
      for (let k = 1; k < line.length; k++) {
        const a = line[k - 1]!, e = line[k]!;
        let ax = row.x[slot]! + c * a[0] + sn * a[2], az = row.z[slot]! - sn * a[0] + c * a[2];
        let dx = c * (e[0] - a[0]) + sn * (e[2] - a[2]), dz = -sn * (e[0] - a[0]) + c * (e[2] - a[2]);
        const len = Math.hypot(dx, dz);
        if (len < 1.2) continue;
        dx /= len;
        dz /= len;
        let along = dx * fx + dz * fz;
        if (Math.abs(along) < EDGE_ALONG) continue;
        const y = row.y[slot]! + a[1];
        // Taken the way of travel: its near end first.
        if (along < 0) {
          ax += dx * len;
          az += dz * len;
          dx = -dx;
          dz = -dz;
          along = -along;
        }
        const h = y - b.y;
        // Higher than the wheels roll over, and no higher than a tap's pop lifts them.
        if (h < env.stepStops || h > env.tapRise) continue;
        // Ahead (its near end, or the board beside it already), and near enough to the line of travel.
        const t0 = (ax - b.x) * fx + (az - b.z) * fz, t1 = t0 + len * along;
        if (t1 < 2.5 || t0 > EDGE_AHEAD) continue;
        const side = Math.abs((ax - b.x) * -fz + (az - b.z) * fx);
        if (side > EDGE_SIDE + len * Math.sqrt(1 - along * along)) continue;
        const d = Math.max(0, t0) + side;
        if (d >= best) continue;
        best = d;
        s.edge = true;
        s.ex = ax;
        s.ez = az;
        s.edx = dx;
        s.edz = dz;
        s.elen = len;
        s.ey = y;
      }
    }
  }
  return s.edge;
}

/**
 * Steers along the edge in `s` toward a point on it ahead, and says whether to pop now: when the air of a tap carries the
 * board to the edge as it comes down to it, before its far end.
 */
function grindApproach(env: SkateEnvelope, b: Body, s: SkateRide, cruise: number, ref: Ref): boolean {
  const speed = Math.max(1, level(b));
  // Where along the edge the board is, and how far off its line.
  const rx = b.x - s.ex, rz = b.z - s.ez;
  const along = rx * s.edx + rz * s.edz, off = rx * -s.edz + rz * s.edx;
  // Toward the line ahead, and along it: the velocity wanted swings onto the edge over a few metres.
  const lead = Math.max(2.5, speed * 0.5);
  const tx = s.ex + s.edx * (along + lead), tz = s.ez + s.edz * (along + lead);
  const dx = tx - b.x, dz = tz - b.z, d = Math.hypot(dx, dz) || 1;
  const pace = Math.max(4.5, Math.min(cruise, Math.hypot(ref.vx, ref.vz)));
  ref.vx = (dx / d) * pace;
  ref.vz = (dz / d) * pace;
  // Air until it comes down to the edge's height, from a tap.
  const h = s.ey + env.catchAbove * CATCH_SHARE - b.y, up = env.popLow, g = env.gravity;
  const disc = up * up - 2 * g * h;
  if (disc < 0) return false;
  const air = (up + Math.sqrt(disc)) / g + 2 / TICK_RATE;
  // Where it would come down, along the edge: within it, a metre in, and close enough to its line.
  const land = along + speed * air * Math.max(0, (b.vx * s.edx + b.vz * s.edz) / speed);
  return land >= 0.6 && land <= s.elen - 0.6 && Math.abs(off) < env.grindReach(speed);
}

/** Metres above the board's wheels the ground ahead is looked down at from, and beyond a tick's travel over which a step is told from a slope. */
const LIP_FROM = 0.6, LIP_SPAN = 0.05;

/** Whether the ground just ahead of a rolling board drops away further than its wheels follow, or rises more than they climb. */
export function lipAhead(w: CollisionWorld, env: SkateEnvelope, b: Body): boolean {
  const speed = level(b);
  if (speed < 1) return false;
  const fx = b.vx / speed, fz = b.vz / speed;
  // The drop is looked for where the board will be in two ticks; a rise as far as a tap's pop clears it from.
  const drop = (speed * 2) / TICK_RATE + 0.25, rise = Math.max(0.6, speed * 0.2);
  // A step, not a slope: the ground's change over the last few centimetres before the point, which a ramp's wheels climb.
  const span = (speed / TICK_RATE) + LIP_SPAN;
  return groundAhead(w, b, fx, fz, drop) - groundAhead(w, b, fx, fz, drop - span) < -env.dropFollowed ||
    groundAhead(w, b, fx, fz, rise) - groundAhead(w, b, fx, fz, rise - span) > env.stepStops;
}

/** The height of what is under the point `d` metres along (fx, fz) from the board, looked down at from above its wheels. */
function groundAhead(w: CollisionWorld, b: Body, fx: number, fz: number, d: number): number {
  const x = b.x + fx * d, z = b.z + fz * d;
  return castWorld(w, x, b.y + LIP_FROM, z, 0, -1, 0, LIP_FROM + 3, true) !== HIT_NONE ? b.y + LIP_FROM - rayHit.t : -Infinity;
}
