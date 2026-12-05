// The utility helicopter as a craft for the pilot (shared/flight/craft.ts), flown with a player's controls through the
// game's own rotor step (shared/sim/helicopter.ts stepHelicopter). The numbers below are measured by
// tools/flight/heli-envelope.ts. The reflex is the freight carrier's autopilot (shared/flight/heli-autopilot.ts): the
// velocity wanted becomes cyclic, the vertical speed collective, the heading pedal. It holds cruise for the steeper
// attitude when the speed wanted or the braking asked for is past what the plain attitude gives.

import type { Body } from "../sim/character.ts";
import { TICK_DT } from "../coords.ts";
import { createHelicopter, stepHelicopter, type HelicopterInput, type HelicopterState, type HelicopterStep, type HelicopterWorld } from "../sim/helicopter.ts";
import type { RotorVehicleDefinition } from "../sim/vehicle.ts";
import { loadState, state as solverState, type FullState } from "../sim/vehicle-state.ts";
import type { CollisionWorld } from "../world/collide.ts";
import { groundUnder } from "../world/collide.ts";
import { helicopterWorld } from "../world/helicopter.ts";
import { castWorld, rayHit } from "../world/ray.ts";
import { copyModel, HeliBody, heliModel, loadModel, stepModel, type HeliModelParams, type ModelStep } from "./heli-model.ts";
import { HeliNear, heliShapes, type HeliShapes } from "./heli-near.ts";
import { Course, GATE_CATCH, GATE_LAND, GATE_NEAR, GATE_PASS, GATE_STOP, type Aim } from "./course.ts";
import type { Craft, CraftState, Fair, Manoeuvre, Ref } from "./craft.ts";
import { PRECISE_GAIN, rotorClimb, rotorCyclic, rotorNose } from "./heli-autopilot.ts";
import { PRICES } from "./pilot.ts";
import { EVEN, scaled, type Traits } from "./traits.ts";

/**
 * What the pilot knows of a helicopter, all of it from the definition the physics steps it by or measured from that
 * physics by playing it (heliEnvelope): never copied from today's numbers. The shares below are the pilot's own: how
 * much of what the craft can do it plans with.
 */
export interface HeliEnvelope {
  /** Metres a second: level top speed, with cruise held, climb and descent (the spec's, which the physics holds to). */
  top: number;
  topCruise: number;
  climb: number;
  descent: number;
  /** Metres a second sideways at its steady best (the spec's). */
  side: number;
  /** Metres a second squared, measured: level speeding up (plain and cruise, the mean), braking from the top with cruise, and a descent settling. */
  accel: number;
  braking: number;
  settle: number;
  /** Metres: the widest rotor's radius, the top of the mast over the skids, the main rotor's height, the cabin's middle and the skids'. */
  radius: number;
  height: number;
  rotorY: number;
  cabinY: number;
  skidY: number;
  /** Metres a second the server takes health above, struck and set down (server/urban.ts, given by whoever flies it). */
  hurtImpact: number;
  hurtLanding: number;
}

/** Metres a second of a strike and of a landing the server takes health above, as server/urban.ts has them. */
export interface HeliHurt {
  impact: number;
  landing: number;
}

/** The pilot's shares: gates planned at this much of the top, a turn at a gate at this much of the side speed. */
const GATE_SHARE = 1, TURN_SHARE = 0.75;
/** A slow manoeuvre at this much of the top; the nose held below this much of the side speed. */
const SLOW_SHARE = 0.5, NOSE_SHARE = 0.5;
/** A look's end judged at this much of the measured braking; a stop planned at this much of the acceleration. */
const BRAKING_SHARE = 0.8, PLAN_SHARE = 0.6;
/** A touchdown asked for is soft below these shares of the server's landing and impact thresholds. */
const SOFT_LANDING_SHARE = 0.5, SOFT_IMPACT_SHARE = 0.8;
/** Metres a second into something below which a touch is a graze, not a contact: the pilot's own count. */
const GRAZE = 0.5;
/** Velocity error to acceleration, a second: the carrier's precise gain. */
const GAIN = PRECISE_GAIN;
/** Metres the approach to a landing keeps over its spot until near it, over the craft's own height. */
const APPROACH_OVER = 0.6;

const SKY: HelicopterWorld = { support: () => null, blocked: () => null, waterTop: () => -Infinity };
const measured = new WeakMap<RotorVehicleDefinition, Omit<HeliEnvelope, "hurtImpact" | "hurtLanding">>();

/** The envelope of `def`: its spec and shapes read, its accelerations measured by stepping it in open air, once a definition. */
export function heliEnvelope(def: RotorVehicleDefinition, hurt: HeliHurt): HeliEnvelope {
  let m = measured.get(def);
  if (!m) measured.set(def, (m = measure(def)));
  return { ...m, hurtImpact: hurt.impact, hurtLanding: hurt.landing };
}

function measure(def: RotorVehicleDefinition): Omit<HeliEnvelope, "hurtImpact" | "hurtLanding"> {
  const p = def.spec, keys = heliKeys();
  const aloft = (): HelicopterState => {
    const s = createHelicopter(p, 0, 500, 0);
    s.grounded = false; s.engineOn = true; s.rotorRpm = p.rotorRpm; s.collective = Math.min(1, p.mass / p.liftMass);
    return s;
  };
  const press = (forward: number, climb: number, cruise: boolean): HelicopterInput => {
    keys.forward = forward; keys.climb = climb; keys.cruise = cruise; keys.right = keys.yaw = 0; keys.brake = keys.direct = false; keys.pilot = true;
    return keys;
  };
  // Speeding up from a hover to five sevenths of the top, plain and with cruise held.
  const to = p.maxForward * (5 / 7);
  let accel = 0;
  for (const cruise of [false, true]) {
    const s = aloft();
    let t = 0;
    while (Math.hypot(s.vx, s.vz) < to && t < 1800) { stepHelicopter(s, press(1, 0, cruise), def, SKY); t++; }
    accel += to / (Math.max(1, t) * TICK_DT) / 2;
  }
  // Braking from the plain top with the stick back and cruise held.
  let s = aloft();
  for (let t = 0; t < 900; t++) stepHelicopter(s, press(1, 0, false), def, SKY);
  const v0 = s.vz;
  let t = 0;
  while (s.vz > 0.5 && t < 1800) { stepHelicopter(s, press(-1, 0, true), def, SKY); t++; }
  const braking = v0 / (Math.max(1, t) * TICK_DT);
  // A full descent let go to a hover.
  s = aloft();
  for (let k = 0; k < 300; k++) stepHelicopter(s, press(0, -1, false), def, SKY);
  const d0 = -s.vy;
  t = 0;
  while (s.vy < -0.1 && t < 900) { stepHelicopter(s, press(0, 0, false), def, SKY); t++; }
  const settle = d0 / (Math.max(1, t) * TICK_DT);
  const main = def.rotors.reduce((a, r) => (r.radius > a.radius ? r : a), def.rotors[0]!);
  const tops = [p.height, main.at[1], ...(p.engineBox ? [p.engineBox.at[1] + p.engineBox.half[1]] : []), ...(p.bodyBoxes ?? []).map((b) => b.at[1] + b.half[1])];
  return {
    top: p.maxForward, topCruise: p.maxForward * p.cruiseMultiplier, climb: p.climbSpeed, descent: p.descendSpeed, side: p.maxSide,
    accel, braking, settle,
    radius: main.radius, height: Math.max(...tops), rotorY: main.at[1], cabinY: (p.clearance + p.height) / 2, skidY: p.clearance / 2,
  };
}

export const SEEK = 0, CENTRE = 1, WIDE_L = 2, WIDE_R = 3, DROP = 4, BRAKE = 5, SLOW = 6, FLARE = 7, OVER = 8, SWING_L = 9, SWING_R = 10;

/** Ticks a look flies each manoeuvre ahead. */
const LOOK = 45;

export const HELI_MANOEUVRES: readonly Manoeuvre[] = [
  { id: SEEK, name: "seek", horizon: LOOK },
  { id: CENTRE, name: "centre", horizon: LOOK },
  { id: WIDE_L, name: "wide left", horizon: LOOK },
  { id: WIDE_R, name: "wide right", horizon: LOOK },
  { id: DROP, name: "drop", horizon: LOOK },
  { id: BRAKE, name: "brake", horizon: LOOK },
  { id: SLOW, name: "slow", horizon: LOOK },
  { id: FLARE, name: "flare", horizon: LOOK },
  { id: OVER, name: "over", horizon: LOOK },
  { id: SWING_L, name: "swing left", horizon: LOOK },
  { id: SWING_R, name: "swing right", horizon: LOOK },
];

/** Ticks a manoeuvre's own part lasts before it seeks as the plain seek does. */
const WIDE_TICKS = 15, DROP_TICKS = 15, BRAKE_TICKS = 24, SLOW_TICKS = 30, FLARE_TICKS = 24;
const WIDE_ANGLE = 0.45, SWING_TICKS = 30, SWING_ANGLE = 1.1;
/** Metres over a landing's spot the high approach comes in at, clear of what stands round it. */
const HIGH = 18;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** The fields of the solver's state, so a copy is field by field and allocates nothing. */
const FIELDS = Object.keys(solverState) as (keyof FullState)[];

/** The pilot's prices for a helicopter: a look every 9 ticks, not 6, its step being ten times a body's. */
export const HELI_PRICES = { ...PRICES, every: 9, horizon: 0 };

/** The pace a course of a helicopter of envelope `e` is planned through its gates at, as the pilot of traits `tr` wishes. */
export function gatePace(e: HeliEnvelope, tr: Traits = EVEN): number {
  return e.top * scaled(GATE_SHARE, tr.pace, 0.75, 1.15);
}

/**
 * The cheat's slalom (server/commands/flight-heli.ts helislalom) on `course`: from (x0, z0) facing `yaw`, `n - 1` points
 * `spacing` metres apart along the way and 15 to either side in turn, 15 to 21 metres over the ground, then a hover 18 up.
 */
export function slalomCourse(course: Course, ground: (x: number, z: number) => number, x0: number, z0: number, yaw: number, n: number, spacing: number): Course {
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  course.clear();
  for (let i = 1; i <= n; i++) {
    const side = i === n ? 0 : (i % 2 === 0 ? 1 : -1) * 15;
    const x = x0 + fx * spacing * i + fz * side, z = z0 + fz * spacing * i - fx * side;
    const g = ground(x, z);
    if (i === n) course.add(GATE_STOP, x, g + 18, z, 0, 1, 2, 2, 4);
    else course.add(GATE_PASS, x, g + 15 + (i % 3) * 3, z, 0, 1, 10, 6, 0);
  }
  return course.faceAlong(x0, z0);
}

/** A course for a helicopter of envelope `e`: its rotor's room, planned at its gate pace, and sent back round a gate it went over. */
export function heliCourse(e: HeliEnvelope, tr: Traits = EVEN): Course {
  const c = new Course().fit(e.radius, e.height, gatePace(e, tr), e.climb, e.accel, e.descent);
  c.backPast = true;
  return c;
}

export class HeliState implements CraftState {
  /** What the pilot, the programs and the reflex read: the model's state, or the real one's mirrored (HeliCraft). */
  readonly body = new HeliBody();
  /** The rotor solver's state as the game loads it from a body (shared/sim/families/rotor.ts): what the real step steps. */
  readonly full: FullState = { ...solverState };
  /** The manoeuvre asks to come down: touching the ground is then no contact. */
  landing = false;
  /** The pilot's character (shared/flight/traits.ts), set by the pilot. */
  traits: Traits = EVEN;
  /** What the model meets round this state, made the first time the model steps it; never copied. */
  near: HeliNear | null = null;
}

/** Loads the solver's state of `s` from a helicopter's body, as the game's rotor step does before it steps. */
export function heliLoad(s: HeliState, b: Body): void {
  const st = s.full;
  loadState(st, b);
  st.rotorRpm = b.vehicleRotorRpm;
  st.rotorPhase = b.vehicleRotorPhase;
  st.collective = b.vehicleCollective;
  st.rotorCondition = b.vehicleRotorCondition;
}

/** The real state's numbers the programs and the reflex read, as they are. */
function mirror(b: HeliBody, f: FullState): void {
  b.x = f.x;
  b.y = f.y;
  b.z = f.z;
  b.vx = f.vx;
  b.vy = f.vy;
  b.vz = f.vz;
  b.yaw = f.yaw;
  b.yawRate = f.yawRate;
  b.grounded = f.grounded;
  b.fuel = f.fuel;
  b.rotorRpm = f.rotorRpm;
  b.collective = f.collective;
  b.engineOn = f.engineOn;
  b.rotorCondition = f.rotorCondition;
}

export function heliKeys(): HelicopterInput {
  return { right: 0, forward: 0, yaw: 0, climb: 0, brake: false, cruise: false, direct: false, pilot: true };
}

/**
 * The speed of what a step met, 0 for nothing: a strike, a rotor strike, a touchdown not asked for or a hard one. A
 * strike is the impact the step reports or the speed it took off the craft (`lost`), whichever is more: a contact the
 * physics stops dead can report no impact along its normal.
 */
export function heliHit(e: HeliEnvelope, r: Readonly<Pick<HelicopterStep, "blocked" | "impactSpeed" | "rotorHit" | "landSpeed">>, landing: boolean, grounded0: boolean, grounded: boolean, lost: number): number {
  let hit = 0;
  if (r.rotorHit) hit = Math.max(r.impactSpeed, lost, 1);
  else if (r.blocked !== null && Math.max(r.impactSpeed, lost) > GRAZE) hit = Math.max(r.impactSpeed, lost);
  if (grounded && !grounded0) {
    if (!landing) hit = Math.max(hit, r.landSpeed, 0.5);
    else if (r.landSpeed > e.hurtLanding * SOFT_LANDING_SHARE || r.impactSpeed > e.hurtImpact * SOFT_IMPACT_SHARE) hit = Math.max(hit, r.impactSpeed);
  }
  return hit;
}

/** What every helicopter craft shares: its manoeuvres, programs and reflex, and its prices. How it steps is its own. */
export abstract class HeliCraftBase implements Craft<HeliState, HelicopterInput> {
  readonly name: string = "heli";
  readonly manoeuvres = HELI_MANOEUVRES;
  readonly cruise: number;
  readonly accel: number;
  readonly climb: number;
  readonly def: RotorVehicleDefinition;
  readonly env: HeliEnvelope;
  /** A detour up and over keeps the skids this far over what it crosses: the tail dips and the rotor tilts as it goes. */
  readonly overClearance: number;
  /** The rotor's speed at full, from the definition the physics spools it toward. */
  private readonly fullRpm: number;

  constructor(def: RotorVehicleDefinition, hurt: HeliHurt) {
    this.def = def;
    this.env = heliEnvelope(def, hurt);
    this.fullRpm = def.spec.rotorRpm;
    // As far as the tail reaches behind the mast, tilted to the cyclic's full pitch.
    this.overClearance = Math.abs(def.spec.tail.to[2]) * Math.sin(def.spec.pitchAngle) + 1;
    this.cruise = this.env.top;
    this.accel = this.env.accel;
    this.climb = this.env.climb;
  }

  state(): HeliState {
    return new HeliState();
  }

  keys(): HelicopterInput {
    return heliKeys();
  }

  /** Copies what a step reads and changes. */
  abstract copy(into: HeliState, from: HeliState): void;
  /** Steps `s` one tick with `keys` against `w`, and returns the speed of anything struck (heliHit). */
  abstract step(w: CollisionWorld, s: HeliState, keys: HelicopterInput): number;
  /** Loads `s` from a helicopter's body, as the game has it now. */
  abstract load(s: HeliState, b: Body): void;

  open(_m: Manoeuvre, _s: HeliState): boolean {
    return true;
  }

  /** In the air with its rotor at speed: a hover then that gets no nearer is held, however it sidles. */
  stallsUnmoving(s: HeliState): boolean {
    return !s.body.grounded && s.body.rotorRpm >= this.fullRpm * 0.95;
  }

  /** Past its own part a manoeuvre flies as the plain seek does: its programs remember nothing and read only their tick. */
  alike(m: Manoeuvre, t: number, _s: HeliState, _passing: boolean): number {
    const id = m.id;
    if (id === SEEK) return SEEK;
    const part = id === WIDE_L || id === WIDE_R ? WIDE_TICKS : id === DROP ? DROP_TICKS : id === BRAKE ? BRAKE_TICKS : id === SLOW ? SLOW_TICKS : id === FLARE ? FLARE_TICKS : id === SWING_L || id === SWING_R ? SWING_TICKS : -1;
    return part >= 0 && t >= part ? SEEK : -1;
  }

  begin(_m: Manoeuvre, _s: HeliState): void {}

  program(m: Manoeuvre, t: number, s: HeliState, aim: Aim, ref: Ref): void {
    ref.clear();
    const id = m.id, b = s.body, e = this.env;
    // Pace: the share of its best it wishes, never past it.
    const cap = id === SLOW && t < SLOW_TICKS ? e.top * SLOW_SHARE : e.topCruise * Math.min(1, scaled(1, s.traits.pace, 0.75, 1.2));
    seek(e, s.traits, b, aim, cap, id !== CENTRE, id === OVER, ref);
    s.landing = ref.land;
    if ((id === WIDE_L || id === WIDE_R) && t < WIDE_TICKS) turnRef(ref, id === WIDE_L ? WIDE_ANGLE : -WIDE_ANGLE);
    else if ((id === SWING_L || id === SWING_R) && t < SWING_TICKS) turnRef(ref, id === SWING_L ? SWING_ANGLE : -SWING_ANGLE);
    else if (id === DROP && t < DROP_TICKS) ref.vy = -e.descent;
    else if (id === BRAKE && t < BRAKE_TICKS) {
      ref.vx = ref.vz = 0;
      ref.vy = 0;
    } else if (id === FLARE && t < FLARE_TICKS) {
      ref.vx = ref.vz = 0;
      ref.vy = e.climb * 0.5;
    }
  }

  reflex(s: HeliState, ref: Ref, _fair: Fair, keys: HelicopterInput): void {
    heliReflex(this.def, this.env, s, ref, keys);
  }

  short(w: CollisionWorld, s: HeliState, need: number): boolean {
    const b = s.body;
    if (b.grounded) return false;
    const rate = this.def.spec.fuelPerSecond;
    if (b.fuel >= need * rate * 1.5) return false;
    // Enough to come down from where it is, at the descent rate, and a margin.
    return b.fuel <= ((b.y - groundUnder(w.hf, b.x, b.z, this.env.radius)) / this.env.descent + 10) * rate * 1.5;
  }

  rested(s: HeliState, need: number): boolean {
    return s.body.grounded && s.body.fuel >= need * this.def.spec.fuelPerSecond * 2;
  }

  ahead(w: CollisionWorld, s: HeliState): number {
    // Boldness: how much of its braking it counts on.
    const b = s.body, e = this.env, speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz), braking = e.braking * scaled(BRAKING_SHARE, s.traits.boldness, 0.8, 1.2);
    if (speed < 1) return -1;
    // Along the way it goes, climb or descent with it, from the rotor's height, the cabin's and the skids' (not while
    // landing, where the ground is what it means to meet): the rotor's tips a radius ahead of its middle.
    const ux = b.vx / speed, uy = b.vy / speed, uz = b.vz / speed, margin = e.radius * Math.sqrt(ux * ux + uz * uz) + 0.1;
    const reach = (speed * speed) / (2 * braking) + margin + 0.3;
    let near = Math.min(cast(w, b.x, b.y + e.rotorY, b.z, ux, uy, uz, reach), cast(w, b.x, b.y + e.cabinY, b.z, ux, uy, uz, reach));
    if (!s.landing) near = Math.min(near, cast(w, b.x, b.y + e.skidY, b.z, ux, uy, uz, reach));
    return near < Infinity ? still(speed, braking, near - margin) : -1;
  }

  price(from: HeliState, to: HeliState, need: number): number {
    // A rotor short of its speed at the end of a look is the seconds it still takes to spool up before it flies.
    const p = this.def.spec, spool = Math.max(0, p.rotorRpm - to.body.rotorRpm) / p.spoolUp;
    const spent = from.body.fuel - to.body.fuel;
    if (!(spent > 0)) return spool;
    // A second of fuel is a second's worth once the tank is short of what is left to fly; little while it is plenty.
    const rate = this.def.spec.fuelPerSecond, left = Math.max(1e-6, from.body.fuel), share = (need * rate) / left;
    const tight = clamp((share - 0.4) / 0.6, 0, 1);
    return spool + (spent / rate) * (0.002 + 0.998 * tight * tight);
  }
}

/** The helicopter flown ahead by the game's own rotor step: the truth the model is judged by, and the lab's control. */
export class HeliCraft extends HeliCraftBase {
  copy(into: HeliState, from: HeliState): void {
    const a = into.full as unknown as Record<string, unknown>, b = from.full as unknown as Record<string, unknown>;
    for (let i = 0; i < FIELDS.length; i++) a[FIELDS[i]!] = b[FIELDS[i]!];
    mirror(into.body, into.full);
    into.landing = from.landing;
  }

  step(w: CollisionWorld, s: HeliState, keys: HelicopterInput): number {
    const b = s.full, g0 = b.grounded, vx = b.vx, vy = b.vy, vz = b.vz;
    const r = stepHelicopter(b, keys, this.def, helicopterWorld(w));
    mirror(s.body, b);
    return heliHit(this.env, r, s.landing, g0, b.grounded, r.blocked === null ? 0 : Math.sqrt((b.vx - vx) ** 2 + (b.vy - vy) ** 2 + (b.vz - vz) ** 2));
  }

  load(s: HeliState, b: Body): void {
    heliLoad(s, b);
    mirror(s.body, s.full);
  }
}

/**
 * The helicopter flown ahead by its model (shared/flight/heli-model.ts), measured from the real step once a definition,
 * against the world round it (shared/flight/heli-near.ts): a few microseconds a step where the real one takes a hundred.
 */
export class HeliModelCraft extends HeliCraftBase {
  readonly model: HeliModelParams;
  readonly shapes: HeliShapes;
  private readonly met: ModelStep = { blocked: null, impactSpeed: 0, rotorHit: false, landSpeed: 0 };

  constructor(def: RotorVehicleDefinition, hurt: HeliHurt) {
    super(def, hurt);
    this.model = heliModel(def);
    this.shapes = heliShapes(def);
  }

  copy(into: HeliState, from: HeliState): void {
    copyModel(into.body, from.body);
    into.landing = from.landing;
  }

  step(w: CollisionWorld, s: HeliState, keys: HelicopterInput): number {
    const b = s.body, g0 = b.grounded, out = this.met;
    const near = (s.near ??= new HeliNear(this.shapes));
    near.ensure(w, b.x, b.y, b.z, b.vx, b.vz);
    stepModel(this.model, b, keys, near, out);
    near.strike(b, out);
    return heliHit(this.env, out, s.landing, g0, b.grounded, out.impactSpeed);
  }

  load(s: HeliState, b: Body): void {
    heliLoad(s, b);
    loadModel(s.body, s.full);
  }
}

/** Metres to the first thing hit from (x, y, z) along (dx, dy, dz) within `reach`, or Infinity. */
function cast(w: CollisionWorld, x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number): number {
  return castWorld(w, x, y, z, dx, dy, dz, reach, true) !== 0 ? rayHit.t : Infinity;
}

/** The speed left from `v` braking at `a` over `room` metres, 0 where it stops in them. */
function still(v: number, a: number, room: number): number {
  const left = v * v - 2 * a * Math.max(0, room);
  return left > 0 ? Math.sqrt(left) : 0;
}

/** Turns the level velocity wanted by `a` radians toward +x of the way (left as the yaw circle runs). */
function turnRef(ref: Ref, a: number): void {
  const c = Math.cos(a), sn = Math.sin(a);
  const x = ref.vx * c + ref.vz * sn, z = -ref.vx * sn + ref.vz * c;
  ref.vx = x;
  ref.vz = z;
}

/**
 * Steers for the aim's point (`line`) or its gate's middle at up to `cap`, braking in time for a turn, a stop or a
 * landing; a landing comes in low, or `high` over what stands round its spot.
 */
function seek(e: HeliEnvelope, tr: Traits, b: HeliBody, aim: Aim, cap: number, line: boolean, high: boolean, ref: Ref): void {
  // Boldness: braking for a stop left later, and a gate's turn taken faster.
  const mid = b.y + e.height * 0.5, planBrake = e.accel * scaled(PLAN_SHARE, tr.boldness, 0.8, 1.25), turnSlow = e.side * scaled(TURN_SHARE, tr.boldness, 0.8, 1.2);
  let tx = line ? aim.tx : aim.gx, ty = line ? aim.ty : aim.gy, tz = line ? aim.tz : aim.gz;
  if (!line && aim.back) {
    tx = aim.tx;
    ty = aim.ty;
    tz = aim.tz;
  }
  const dx = tx - b.x, dz = tz - b.z, dist = Math.sqrt(dx * dx + dz * dz);
  const kind = aim.kind, stop = kind === GATE_STOP || kind === GATE_LAND;
  let pace = cap;
  if (stop) pace = Math.min(cap, Math.sqrt(2 * planBrake * Math.max(0, dist - 0.3)));
  else if (kind === GATE_PASS && !aim.last) {
    // Slow enough at the gate for the turn onto the next: as sharp as the angle between the two legs.
    const ax = aim.ax - tx, az = aim.az - tz, al = Math.sqrt(ax * ax + az * az);
    const cos = dist > 1e-6 && al > 1e-6 ? (dx * ax + dz * az) / (dist * al) : 1;
    const turn = turnSlow + (e.topCruise - turnSlow) * clamp(cos, 0, 1) ** 2;
    pace = Math.min(cap, Math.sqrt(turn * turn + 2 * planBrake * dist));
  }
  // A way point (a detour's) more above or below than off to the side is come at no faster than its level distance a
  // second: climbed or sunk to, not circled.
  if (kind === GATE_NEAR && Math.abs(ty - b.y - e.height * 0.5) > dist) pace = Math.min(pace, Math.max(2, dist));
  // Slow enough to swing the velocity it has onto the way in the room left: the swing is 2v sin(a/2) at its acceleration.
  const speed = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  if (!stop && speed > 3 && dist > 1e-6) {
    const cosA = (b.vx * dx + b.vz * dz) / (speed * dist), swing = Math.sqrt(Math.max(0, 2 - 2 * cosA));
    if (swing > 0.05) pace = Math.min(pace, Math.max(turnSlow, Math.sqrt((e.accel * dist) / swing)));
  }
  // Slow enough to make the height on the way, up at the climb or down at the descent.
  const rise = ty - mid;
  if (!stop && Math.abs(rise) > 0.5 && dist > 0.5) {
    const vertical = rise > 0 ? rise / e.climb : -rise / e.descent;
    if (vertical * pace > dist) pace = Math.max(3, dist / vertical);
  }
  const ux = dist > 1e-6 ? dx / dist : 0, uz = dist > 1e-6 ? dz / dist : 0;
  ref.vx = ux * pace;
  ref.vz = uz * pace;
  const level = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  if (kind === GATE_LAND) {
    // Over the spot at the approach height, then straight down, slowing to a touch in the last metres.
    const over = b.y - aim.gy;
    const up = high ? HIGH : Math.min(e.height + APPROACH_OVER, 0.8 + 0.3 * dist);
    if (dist > 2.5 || level > 2.5) ref.vy = clamp((aim.gy + up - b.y) * 1.2, -e.descent, e.climb);
    else ref.vy = -clamp(Math.sqrt(2 * e.settle * Math.max(0, over - 0.15)), 0.8, e.descent);
    ref.land = dist < 4;
  } else if (stop) ref.vy = clamp(rise * 1.2, -e.descent, e.climb);
  else {
    const t = dist / Math.max(pace, 4);
    ref.vy = clamp(rise / Math.max(t, 0.5), -e.descent, e.climb);
  }
  if (kind === GATE_CATCH) ref.face = Math.atan2(dx, dz);
}

/** This tick's controls toward `ref`, through the carrier's autopilot parts. */
export function heliReflex(def: RotorVehicleDefinition, e: HeliEnvelope, s: HeliState, ref: Ref, keys: HelicopterInput): void {
  const b = s.body, p = def.spec;
  const want = Math.sqrt(ref.vx * ref.vx + ref.vz * ref.vz);
  // Cruise for its steeper attitude: past the plain top speed, or braking harder than the plain attitude gives.
  const sn = Math.sin(b.yaw), cs = Math.cos(b.yaw);
  const along = ((ref.vx - b.vx) * sn + (ref.vz - b.vz) * cs) * GAIN;
  const fast = want > p.maxForward * 1.02 || Math.abs(along) > p.gravity * Math.tan(p.pitchAngle);
  rotorCyclic(b.vx, b.vz, b.yaw, p, ref.vx, ref.vz, GAIN, fast, keys);
  rotorClimb(ref.vy, p, keys);
  const speed = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
  const nose = e.side * NOSE_SHARE;
  const heading = ref.face === ref.face ? ref.face : want > nose ? Math.atan2(ref.vx, ref.vz) : speed > nose ? Math.atan2(b.vx, b.vz) : b.yaw;
  rotorNose(b.yaw, b.yawRate, heading, keys);
  if (b.grounded) {
    // On the ground: down to stay where it is asked to land or to hold; else the collective up all the way to start and
    // lift, whichever way it is asked to go (set down on something on the way, it lifts off it and goes round).
    keys.climb = !ref.land && (Math.abs(ref.vy) > 0.2 || want > 0.5) ? 1 : -1;
  }
  keys.brake = false;
  keys.direct = false;
  keys.pilot = true;
}

