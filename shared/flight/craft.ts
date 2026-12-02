// What a craft tells the pilot (shared/flight/pilot.ts): how to copy its state into a scratch one, how to step it one tick
// with a player's keys, the manoeuvres it may fly, and the numbers of its envelope. The pilot itself knows no craft. A
// craft's reflex turns a reference (the velocity wanted, where to face, a burst asked for) into this tick's keys; a
// manoeuvre is a short program of references. Nothing here sets a position or a velocity: every craft moves by its keys.

import type { CollisionWorld } from "../world/collide.ts";
import type { Aim, Course } from "./course.ts";
import type { Prices } from "./pilot.ts";
import type { Traits } from "./traits.ts";

/** What the pilot reads of any craft's state. */
export interface Moving {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Standing on something, where the craft's body says: a landing is made only once it touches down. */
  grounded?: boolean;
}

/** A craft's state as the pilot copies it: what moves, and whatever the craft's reflex remembers between ticks. */
export interface CraftState {
  readonly body: Moving;
  /** The pilot's character (traits.ts), which the pilot sets on every state it flies: a craft's programs may read it. */
  traits?: Traits;
}

/** What one tick of a manoeuvre asks of the reflex. */
export class Ref {
  /** Metres a second wanted, in the world's frame. */
  vx = 0;
  vy = 0;
  vz = 0;
  /** Where to face, radians on the yaw circle (0 is +z, a quarter is +x); NaN faces the way the velocity wanted goes. */
  face = NaN;
  /** Where to look when there is nothing to face, radians on the yaw circle; NaN for nowhere in particular. */
  look = NaN;
  /** Radians up, for an aim. */
  pitch = 0;
  /** A burst asked for (a craft's own numbering, 0 for none), and its way in the world's frame where it has one. */
  burst = 0;
  bx = 0;
  bz = 0;
  /** Coming down to stop on the ground here. */
  land = false;
  /** Staying on the ground, going by foot. */
  ground = false;

  clear(): void {
    this.vx = this.vy = this.vz = 0;
    this.face = NaN;
    this.look = NaN;
    this.pitch = 0;
    this.burst = 0;
    this.bx = this.bz = 0;
    this.land = false;
    this.ground = false;
  }
}

/** Fairness, as a player's hands and eyes: the most the view may turn in a tick, in 65536ths of a turn, 0 for no limit. */
export interface Fair {
  turn: number;
}

/** One candidate: a craft's own program id, and how many ticks the look-ahead flies it. */
export interface Manoeuvre {
  readonly id: number;
  readonly name: string;
  readonly horizon: number;
}

export interface Craft<S extends CraftState, K> {
  readonly name: string;
  readonly manoeuvres: readonly Manoeuvre[];
  /** Metres a second it keeps up level at its best, and how fast it changes its level velocity: the bound and the turn price. */
  readonly cruise: number;
  readonly accel: number;
  /** Metres a second it climbs at its steady best. */
  readonly climb: number;
  /** Metres a second it reaches on a long straight beyond its cruise, how fast it gets there, and the fastest its way swings there (rad/s). */
  readonly fast?: number;
  readonly fastAccel?: number;
  readonly fastTurn?: number;
  /** Its own of the pilot's prices (PRICES): how often it looks and how far (a horizon of 0 is each manoeuvre's), and any other. */
  readonly looks?: Partial<Prices>;
  /** Manoeuvres, as bits by id, whose coming open is no change worth a look of its own (a kite with room under it). */
  readonly calm?: number;
  /** A floor ahead (a face turned up) is somewhere it comes down on, not a wall it strikes: a glider sinks onto one. */
  readonly floorsAhead?: boolean;
  /** False for a craft that lets go a hand over its landing and drops onto it: its landing is made there, not at the touchdown. */
  readonly touchesDown?: boolean;
  /**
   * Whether `s`, now, is held from the course while its seconds to go do not fall, though it moves: a craft that hovers
   * and sidles short of a place to stop at that it cannot reach straight (a helicopter at a wall) counts as held still
   * for the way round or over.
   */
  stallsUnmoving?(s: S): boolean;
  /** Metres under its feet the way across a detour up and over must clear as well: a craft whose tail and rotor dip. */
  readonly overClearance?: number;
  /** A scratch state and a scratch set of keys, made once and reused. */
  state(): S;
  keys(): K;
  copy(into: S, from: S): void;
  /** Whether manoeuvre `m` may begin now (its burst is ready, its gear worn), in `w` where the pilot gives it. */
  open(m: Manoeuvre, s: S, w?: CollisionWorld): boolean;
  /**
   * The manoeuvre that, begun now from `s`, flies exactly as `m` does from its tick `t` on (`passing`: a pass gate is
   * ahead), or -1: the look then flies one of them.
   */
  alike?(m: Manoeuvre, t: number, s: S, passing: boolean): number;
  /** Clears what a manoeuvre's program remembers, as it begins. */
  begin(m: Manoeuvre, s: S): void;
  /** The reference at tick `t` of manoeuvre `m`, steering by `aim`. */
  program(m: Manoeuvre, t: number, s: S, aim: Aim, ref: Ref): void;
  /** This tick's keys toward `ref`. */
  reflex(s: S, ref: Ref, fair: Fair, keys: K): void;
  /** Steps `s` one tick with `keys` against `w`, as the game does, and returns the speed of anything it struck (0 for nothing). */
  step(w: CollisionWorld, s: S, keys: K): number;
  /** On the ground filling up: the reference toward `aim` on foot, as a player runs on while the reserve fills. */
  walk?(w: CollisionWorld, s: S, aim: Aim, ref: Ref): void;
  /** Whether it should come down now, `need` seconds of the course left: it cannot fly them and has no more than it takes to land. */
  short?(w: CollisionWorld, s: S, need: number): boolean;
  /** Seconds of the course its price should count as needed from `s` given `need` of it left: more where it must keep some to come down. */
  needs?(w: CollisionWorld, s: S, need: number): number;
  /**
   * Down to fill up: the level metres along toward `aim` (the course's) it should come down at, or NaN for where it is
   * going now, as it comes down by default.
   */
  restAt?(w: CollisionWorld, s: S, aim: Aim): number;
  /** Down, whether it has filled up enough to go on. */
  rested?(s: S, need: number): boolean;
  /**
   * In place of the pilot's own look along the velocity at the end of a look-ahead: the speed `s` would still have on
   * striking something going on as it goes (0 where it stops in time), or -1 for nothing in its way.
   */
  ahead?(w: CollisionWorld, s: S): number;
  /**
   * Seconds left from `s`, at the end of a look `t` seconds on, making for gate `gate` of `course`, by the craft's own
   * guide where it has one for that gate (shared/flight/guide.ts), the reserve it would spend counted in them; NaN where
   * the course's toGo serves.
   */
  value?(w: CollisionWorld, s: S, course: Course, gate: number, t: number, aim: Aim): number;
  /**
   * Seconds that what `to` has spent since `from` is worth (a reserve, fuel, stamina), given `need` seconds of the course
   * left; `guided` where the craft's own value (Craft.value) already counted what the reserve is worth.
   */
  price(from: S, to: S, need: number, guided?: boolean): number;
}
