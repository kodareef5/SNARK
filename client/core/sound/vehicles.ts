// Vehicles as they are heard, from the state each snapshot carries: the engine's four layers faded across by rotor or
// engine speed, its start and stop, a rotor's downwash over ground or water and its cabin for whoever is inside, and the
// water at a hull; a patrol car's siren by its lights, a beeper backing up, hard landings, a plane's gear and touchdown,
// and a fast pass. The horn comes as told (EVENT_HORN), and the driven car's brakes and gears from its prediction. Each is
// asked of the vehicle's own id, which falls back to its family (core:helicopter, core:boat, by vehicleFamilies) before
// the shared car's, so a livery is heard as its vehicle is. Each loop is wanted only within its own range (Sounds.loop).

import type { RoadImpact } from "../../../shared/net/car-crash.ts";
import { GLASS_CRASH, HEAVY_CRASH } from "../../../shared/sim/car-crash.ts";
import { CUE_DEAD } from "../../../shared/anim/pose.ts";
import type { Registry } from "../../../shared/content/registry.ts";
import { TICK_RATE } from "../../../shared/coords.ts";
import { cueKey } from "../../../shared/sound/cues.ts";
import { BAIL, FLIP, GRAB, GRIND, OLLIE, PUSH, REVERT, ROLL, SLIDE, SPECIAL } from "../../../shared/sim/skate-state.ts";
import { hasHorn, isBoatVehicle, isJetVehicle, isRotorVehicle, isWheelVehicle, thrustersOf } from "../../../shared/sim/vehicle.ts";
import { vehicleWouldRun } from "../../../shared/sim/vehicle-presentation.ts";
import { DEFAULT_DRIVETRAIN } from "../../../shared/sim/vehicle-drivetrain.ts";
import { missingDoor } from "../../../shared/sim/vehicle-panels.ts";
import { FIRED_BOOST, thrustBurstTick } from "../../../shared/sim/vehicle-thrusters.ts";
import type { Heightfield } from "../../../shared/world/heightfield.ts";
import type { RemoteSample } from "../session.ts";
import type { Hear } from "./bodies.ts";

/** Plays a loop while `on`, keyed by `id`, at (x, y, z), or at the ear where `flat`. `fadeMs` is how long it takes to come up and go, where not the loops' own. */
export type Place = (id: number, owner: number, key: number, x: number, y: number, z: number, level: number, on: boolean, flat: boolean, fadeMs?: number) => void;

/** The car the player drives as its prediction has it (hud/vehicle.ts VehicleTelemetry): its brakes, gears and springs. */
export interface DriveView {
  readonly active: boolean;
  readonly id: number;
  /** Metres a second over the ground, and upward. */
  readonly speed: number;
  readonly vertical: number;
  /** 0 to 1, the service brake or the handbrake. */
  readonly brake: number;
  readonly handbrake: boolean;
  /** -1 reverse, 0 neutral, then the forward gears. */
  readonly gear: number;
  readonly grounded: boolean;
}

const LAYERS = ["idle", "low", "mid", "high"].map((r) => cueKey(`engine/${r}`));
/** The engine's speed, as a share of its full speed, at which each layer is loudest, and how far either side it fades out. */
const CENTRES = [0.12, 0.4, 0.7, 1];
const SPREAD = 0.3;
const K_START = cueKey("engine/start");
const K_STOP = cueKey("engine/stop");
const K_OPEN = cueKey("vehicle/door/open");
const K_CLOSE = cueKey("vehicle/door/close");
const K_WASH = cueKey("vehicle/wash");
const K_WASH_WATER = cueKey("vehicle/wash/water");
const K_CABIN = cueKey("vehicle/cabin");
const K_HULL_SLOW = cueKey("vehicle/hull/slow");
const K_HULL_FAST = cueKey("vehicle/hull/fast");
const K_CRASH = cueKey("vehicle/crash/light"), K_HEAVY = cueKey("vehicle/crash/heavy"), K_GLASS = cueKey("vehicle/glass/break");
const ROADS = ["dirt", "asphalt", "asphalt", "gravel", "sand", "mud"];
const TYRE_ROLL = ROADS.map(road => cueKey(`tire/roll/${road}`));
const TYRE_SKID = ROADS.map(road => cueKey(`tire/skid/${road}`));
const K_SLAM = cueKey("vehicle/slam");
const K_BOOST = cueKey("vehicle/thruster/boost");
const K_BURST = cueKey("vehicle/thruster/burst");
const K_HORN = cueKey("vehicle/horn"), K_SIREN = cueKey("vehicle/siren"), K_YELP = cueKey("vehicle/siren/yelp");
const K_BRAKE = cueKey("vehicle/brake"), K_HANDBRAKE = cueKey("vehicle/handbrake"), K_SHIFT = cueKey("shift");
const K_REVERSE = cueKey("vehicle/reverse"), K_THUMP = cueKey("vehicle/suspension");
const K_GEAR = cueKey("vehicle/gear"), K_TOUCHDOWN = cueKey("vehicle/touchdown"), K_FLYBY = cueKey("vehicle/flyby");
/** A patrol vehicle's lights (PATROL_LIGHT_MODES) at which its siren wails, and at which it yelps. */
const RESPONSE = 2, PURSUIT = 3;
/** Milliseconds a siren takes to come up or go, so a change of mode is heard at once. */
const SIREN_FADE = 250;
/** Metres a second a car backs up at, at least, for its beeper. */
const REVERSING = 0.3;
/** The brakes squeal when pressed this far down at this speed or more, in metres a second. */
const BRAKE_HARD = 0.5;
const SQUEAL_SPEED = 6;
/** A landing this fast, in metres a second down, thumps the springs; one this fast or faster is the loudest. */
const HARD_LANDING = 4;
const HARDEST_LANDING = 14;
/** A plane's wheels meeting the ground this fast along it, or this fast down, are a touchdown. */
const TOUCHDOWN_SPEED = 12;
const TOUCHDOWN_FALL = 3;
/** A plane or a rotorcraft at this speed or more is heard passing as it closes within FLYBY_NEAR, and again once it has been twice as far. */
const FLYBY_JET = 45;
const FLYBY_ROTOR = 25;
const FLYBY_NEAR = 120;
/** Downwash is heard from this height over what is under the rotor down to it, from this share of rotor speed. */
const WASH_HEIGHT = 15;
const WASH_SPIN = 0.6;
/** A hull is in the water within this of the surface, and runs fast above this share of its engine's speed. */
const AFLOAT = 2;
const HULL_FAST = 0.6;
/** Farther than this a vehicle is not followed: its loudest layer's reach. */
const REACH = 400;
/** Within this, or from inside, an engine's start and stop are held before they are heard. */
const NEAR = 40;
/** Inside, the engine is heard through the cabin and the outside layers this much quieter. */
const INSIDE = 0.35;
/**
 * Loop ids from here: eight for each entity. 0 to 3 are the engine's layers; 4 a cabin, or a car's beeper; 5 and 6 the
 * wheels, a rotor's wash or a hull; 7 a thruster car's boost, or a patrol car's siren.
 */
export const VEHICLE_LOOPS = 1_000_000;
const ROTOR = 1;
const BOAT = 2;
const CAR = 3, BOARD = 4;
/** A jet is heard by its engine speed, and through its cabin from inside. */
const JET = 5;
/** A jet's engine speed at full military thrust: the afterburner runs past it, and its high layer is whole there. */
const JET_FULL = 10000;
const skateRoll = cueKey("vehicle/roll/smooth"), skateRough = cueKey("vehicle/roll/rough");
const skateLand = cueKey("vehicle/land"), skatePush = cueKey("vehicle/push"), skatePop = cueKey("vehicle/ollie");
const skateGrind = cueKey("vehicle/grind"), skateCrash = cueKey("vehicle/crash/light");
const skateFlip = cueKey("vehicle/flip"), skateCatch = cueKey("vehicle/catch"), skateRevert = cueKey("vehicle/revert");
const skateGrindLoop = cueKey("vehicle/grind/loop"), skateSlideLoop = cueKey("vehicle/slide/loop");

/** What is kept of a vehicle's motion between frames, for its landings, its gear and its passes. */
interface Motion {
  x: number;
  y: number;
  z: number;
  tick: number;
  /** Metres a second along its way, and down at the most since it left the ground. */
  speed: number;
  fall: number;
  /** Metres from the ear, this frame and the last. */
  d: number;
  was: number;
  grounded: boolean;
  gear: number;
  /** This frame: it came down, how fast it was falling, and its gear changed. */
  landed: boolean;
  landing: number;
  geared: boolean;
  /** A pass may be heard: it has been far enough off since the last. */
  armed: boolean;
}

/** A hard landing's level, by how fast it came down. */
const thumpLevel = (fall: number): number => Math.min(1, 0.35 + 0.65 * (fall - HARD_LANDING) / (HARDEST_LANDING - HARD_LANDING));

/** The level of each engine layer at engine speed `share` (0 at rest, 1 at full). */
export function engineLayers(share: number, out: number[] = [0, 0, 0, 0]): number[] {
  const s = Math.max(0, Math.min(1, share));
  for (let i = 0; i < 4; i++) out[i] = Math.max(0, 1 - Math.abs(s - CENTRES[i]!) / SPREAD);
  // From rest the idle comes in with the engine, and at full speed the high layer is whole.
  if (s < CENTRES[0]!) out[0] = s / CENTRES[0]!;
  if (s >= 1) out[3] = 1;
  return out;
}

export class VehicleSounds {
  private readonly reg: Registry;
  /** By content index: the owner a vehicle is heard as (-1 for none), how, its full speed, and its driver's seat slot. */
  private readonly owner: Int32Array;
  private readonly how: Uint8Array;
  private readonly full: Float32Array;
  private readonly driver: Uint8Array;
  private readonly skating = new Map<number, { move: number; phase: number; ground: boolean; flipped: boolean }>();
  private readonly running = new Map<number, { gen: number; on: boolean; doors: number }>();
  private readonly seen = new Set<number>();
  /** Seats taken this frame, as host entity * 256 + seat slot. */
  private readonly taken = new Set<number>();
  private readonly levels = [0, 0, 0, 0];
  /** By content index, 1 for a car with thrusters; by entity, the burst tick last heard, so a burst is heard once. */
  private readonly thrusters: Uint8Array;
  private readonly burst = new Map<number, number>();
  /** By content index, 1 for a vehicle with a horn, 2 for one with a horn and a patrol car's lights. */
  private readonly horn: Uint8Array;
  /** Vehicles whose horn sounded since the last frame, by entity. */
  private readonly honks = new Set<number>();
  private readonly motion = new Map<number, Motion>();
  /** The driven car as its prediction had it last frame. */
  private readonly driven = { id: -1, brake: 0, handbrake: false, gear: 0, grounded: true, fall: 0 };

  constructor(reg: Registry, ownerOf: (id: string) => number) {
    this.reg = reg;
    const n = reg.defs.length;
    this.owner = new Int32Array(n).fill(-1);
    this.how = new Uint8Array(n);
    this.full = new Float32Array(n);
    this.driver = new Uint8Array(n);
    this.thrusters = new Uint8Array(n);
    this.horn = new Uint8Array(n);
    for (let kind = 0; kind < n; kind++) {
      const v = reg.vehicle[kind];
      if (!v) continue;
      this.owner[kind] = ownerOf(reg.ids[kind]!);
      this.how[kind] = isRotorVehicle(v) ? ROTOR : isBoatVehicle(v) ? BOAT : isJetVehicle(v) ? JET : v.frame === "skateboard" ? BOARD : CAR;
      this.full[kind] = isRotorVehicle(v) ? v.spec.rotorRpm : isBoatVehicle(v) ? v.spec.maxRpm : isJetVehicle(v) ? JET_FULL : (v.spec.drivetrain ?? DEFAULT_DRIVETRAIN).redlineRpm;
      this.driver[kind] = v.seats.findIndex((s) => s.driver) + 1;
      this.thrusters[kind] = thrustersOf(v) ? 1 : 0;
      this.horn[kind] = hasHorn(v) ? (isWheelVehicle(v) && v.emergencyLights?.length ? 2 : 1) : 0;
    }
  }

  /** The horn of vehicle `entity` sounded: it is heard where the vehicle is drawn, this frame. */
  honk(entity: number): void {
    this.honks.add(entity);
  }

  crash(hit: RoadImpact, hear: Hear): void {
    const owner = this.owner[hit.kind] ?? -1;
    if (owner < 0) return;
    hear(owner, hit.speed >= HEAVY_CRASH ? K_HEAVY : K_CRASH, -1, hit.x, hit.y, hit.z, 0, Math.min(1, .25 + hit.speed / 30), false);
    if (hit.speed >= GLASS_CRASH) hear(owner, K_GLASS, -1, hit.x, hit.y, hit.z, 0, .8, false);
  }

  /**
   * `inside` is the entity the ear sits in, or -1. `want` is told of what may be heard soon, and how far off it is.
   * `drive` is the car the player drives, as predicted.
   */
  update(remote: RemoteSample, hf: Heightfield, ex: number, ey: number, ez: number, inside: number, hear: Hear, place: Place, want: (owner: number, key: number, metres: number) => void, drive: DriveView | null = null): void {
    this.seen.clear();
    this.taken.clear();
    for (let i = 0; i < remote.count; i++) if (remote.seat[i]! > 0) this.taken.add((remote.seat[i]! - 1) * 256 + remote.seatSlot[i]!);
    for (let i = 0; i < remote.count; i++) {
      const kind = remote.kind[i]!, owner = this.owner[kind] ?? -1;
      if (owner < 0 || (remote.flags[i]! & 8) !== 0 || (remote.cue[i]! & CUE_DEAD) !== 0) continue;
      const id = remote.id[i]!, x = remote.x[i]!, y = remote.y[i]!, z = remote.z[i]!, rotor = this.how[kind] === ROTOR;
      const d = id === inside ? 0 : Math.hypot(x - ex, y - ey, z - ez);
      if (d >= REACH) continue;
      if (this.how[kind] === BOARD) {
        const move = remote.vehicleGear[i]!, phase = remote.wheelAngle[i]!, ground = !!remote.vehicleGrounded[i];
        const was = this.skating.get(id), speed = remote.vehicleRpm[i]! / 100, flat = id === inside;
        if (was) {
          let event = 0, after = 0;
          const edge = move === GRIND || move === SLIDE, wasEdge = was.move === GRIND || was.move === SLIDE;
          if (move === BAIL && was.move !== BAIL) event = skateCrash;
          else if (edge && !wasEdge) event = skateGrind;
          else if (!was.ground && ground) {
            // The wheels come down, and after a trick the feet catch the deck.
            event = skateLand;
            if (was.flipped) after = skateCatch;
          } else if (was.ground && !ground && (move === OLLIE || move === FLIP || move === GRAB || move === SPECIAL)) event = skatePop;
          else if (move === FLIP && was.move !== FLIP) event = skateFlip;
          else if (move === REVERT && was.move !== REVERT) event = skateRevert;
          else if (move === PUSH && (was.move !== PUSH || phase + 1 < was.phase)) event = skatePush;
          if (event) hear(owner, event, id, x, y, z, 1, Math.min(1, .55 + speed * .05), flat);
          if (after) hear(owner, after, id, x, y, z, 1, .7, flat);
        }
        // The wheels' roar rises with speed; an edge has a grind or a slide of its own in its place.
        const cls = hf.groundClassAt(x,z), rough = cls !== 1 && cls !== 2;
        place(VEHICLE_LOOPS + id*8, owner, rough ? skateRough : skateRoll, x, y, z, Math.min(1, .15 + speed/9), ground && move !== GRIND && move !== SLIDE && speed > .3, flat);
        place(VEHICLE_LOOPS + id*8 + 1, owner, skateGrindLoop, x, y, z, Math.min(1, .5 + speed/12), move === GRIND, flat);
        place(VEHICLE_LOOPS + id*8 + 2, owner, skateSlideLoop, x, y, z, Math.min(1, .45 + speed/12), move === SLIDE, flat);
        const flipped = !ground && (move === FLIP || move === SPECIAL || was?.flipped === true && move !== ROLL);
        this.skating.set(id, { move, phase, ground, flipped }); this.seen.add(id);
        continue;
      }
      const def = this.reg.vehicle[kind]!, flat = id === inside;
      if (this.honks.has(id)) hear(owner, K_HORN, id, x, y, z, 1, 1, flat);
      if (d < NEAR) {
        want(owner, K_START, d);
        want(owner, K_STOP, d);
        if (def.doors.length) {
          want(owner, K_OPEN, d);
          want(owner, K_CLOSE, d);
        }
        if (this.horn[kind]) want(owner, K_HORN, d);
      }
      this.seen.add(id);
      // A car has no switch: its engine runs while it has fuel and its driver's seat is taken.
      const car = this.how[kind] === CAR, base = VEHICLE_LOOPS + id * 8;
      const on = car ? vehicleWouldRun(remote.vehicleFuel[i]!, remote.vehicleEngineCondition[i]!, remote.vehicleHullCondition[i]!, 0) && this.taken.has(id * 256 + this.driver[kind]!) : remote.vehicleEngineOn[i] !== 0;
      // A rotor turns on after its engine stops; a boat's or a car's engine is still once it is off.
      const share = (rotor ? remote.vehicleRotorRpm[i]! : on ? remote.vehicleRpm[i]! : 0) / Math.max(1, this.full[kind]!);
      const was = this.running.get(id), gen = remote.gen[i]!, doors = remote.vehicleDoors[i]!;
      if (was && was.gen === gen) {
        if (was.on !== on) hear(owner, on ? K_START : K_STOP, id, x, y, z, 1, 1, id === inside);
        if (doors !== was.doors) for (let door = 0; door < def.doors.length; door++) {
          const mask = 255 << (8 * door);
          const open = (doors & mask) !== 0;
          if (open !== ((was.doors & mask) !== 0) && !missingDoor(def, door, remote.vehicleMissingPanels[i]!)) {
            hear(owner, open ? K_OPEN : K_CLOSE, id, x, y, z, 1, 1, id === inside);
          }
        }
        was.on = on;
        was.doors = doors;
      } else this.running.set(id, { gen, on, doors });
      const m = this.moved(id, remote.tick, x, y, z, d, remote.vehicleGrounded[i] !== 0, remote.vehicleGear[i]!);
      const heard = share > 0.01;
      const layers = engineLayers(share, this.levels);
      for (let l = 0; l < 4; l++) place(base + l, owner, LAYERS[l]!, x, y + (rotor ? 2 : 0), z, layers[l]! * (rotor && id === inside ? INSIDE : 1), heard && layers[l]! > 0.01, false);
      if (car && d < 55) {
        const speed = remote.tyreSpeed[i]!, skid = Math.min(1, Math.max(0, (remote.tyreSlip[i]! - .8) / 4.5));
        const road = hf.groundClassAt(x, z);
        if (speed > .8) {
          place(base + 5, owner, TYRE_ROLL[road] ?? TYRE_ROLL[0]!, x, y, z, Math.min(.8, speed / 30) * (1 - skid * .5), true, false);
          if (skid > 0) place(base + 6, owner, TYRE_SKID[road] ?? TYRE_SKID[0]!, x, y, z, skid, true, false);
          if (d < NEAR) { want(owner, K_CRASH, d); want(owner, K_HEAVY, d); want(owner, K_GLASS, d); want(owner, K_THUMP, d); }
        }
      }
      if (car) {
        // The siren rides on a patrol car's lights while it runs: Response wails and Pursuit yelps.
        const mode = remote.vehicleLightMode[i]!;
        if (this.horn[kind] === 2) place(base + 7, owner, mode === PURSUIT ? K_YELP : K_SIREN, x, y + 1, z, 1, on && mode >= RESPONSE, flat, SIREN_FADE);
        const own = drive?.active && drive.id === id ? drive : null;
        const backing = (own ? own.gear : remote.vehicleGear[i]!) < 0 && (own ? own.speed : remote.tyreSpeed[i]!) > REVERSING;
        place(base + 4, owner, K_REVERSE, x, y, z, 1, on && backing, flat);
        if (own) this.drove(own, owner, id, x, y, z, hear, want);
        else if (m.landed && m.landing >= HARD_LANDING) hear(owner, K_THUMP, id, x, y, z, 0, thumpLevel(m.landing), flat);
      }
      const ground = hf.heightAt(x, z), water = hf.waterTop(x, y, z), wet = water > ground;
      if (this.how[kind] === JET || rotor) this.flew(this.how[kind] === JET, m, owner, id, x, y, z, d, flat, hear, want);
      if (this.how[kind] === JET) place(base + 4, owner, K_CABIN, 0, 0, 0, Math.max(0.2, Math.min(1, share)), heard && id === inside, true);
      else if (rotor) {
        place(base + 4, owner, K_CABIN, 0, 0, 0, Math.max(0.2, Math.min(1, share)), heard && id === inside, true);
        // The rotor's wash lands on what is under it: the water's surface where that is higher than the ground.
        const under = wet ? water : ground, wash = share >= WASH_SPIN ? Math.max(0, 1 - (y - under) / WASH_HEIGHT) : 0;
        place(base + 5, owner, K_WASH, x, under, z, wash, wash > 0.01 && !wet, false);
        place(base + 6, owner, K_WASH_WATER, x, under, z, wash, wash > 0.01 && wet, false);
      } else if (this.thrusters[kind]) {
        // A thruster car: its boost roars while it fires, and a burst is heard once as it begins, from where it is.
        const thrust = remote.vehicleThrust[i]!, burst = thrustBurstTick(thrust);
        place(base + 7, owner, K_BOOST, x, y, z, 1, (thrust & FIRED_BOOST) !== 0, false);
        if (d < NEAR * 4) want(owner, K_BURST, d);
        if (burst > 0 && burst <= 3 && (this.burst.get(id) ?? 0) === 0) hear(owner, K_BURST, id, x, y, z, 1, 1, id === inside);
        this.burst.set(id, burst);
      } else if (!car) {
        const afloat = wet && Math.abs(y - water) < AFLOAT, fast = share >= HULL_FAST;
        // A hull's slam off a wave (water hits, splashes.ts) is held while it runs near.
        if (d < NEAR && on) want(owner, K_SLAM, d);
        place(base + 5, owner, K_HULL_SLOW, x, water, z, 1, afloat && !fast, false);
        place(base + 6, owner, K_HULL_FAST, x, water, z, Math.min(1, share), afloat && fast, false);
      }
    }
    for (const id of this.skating.keys()) if (!this.seen.has(id)) this.skating.delete(id);
    for (const id of this.running.keys()) if (!this.seen.has(id)) this.running.delete(id);
    for (const id of this.burst.keys()) if (!this.seen.has(id)) this.burst.delete(id);
    for (const id of this.motion.keys()) if (!this.seen.has(id)) this.motion.delete(id);
    this.honks.clear();
    if (!drive?.active) this.driven.id = -1;
  }

  /** Vehicle `id`'s motion, moved on to this frame: its speed from the ticks between, and whether it came down or changed gear. */
  private moved(id: number, tick: number, x: number, y: number, z: number, d: number, grounded: boolean, gear: number): Motion {
    let m = this.motion.get(id);
    if (!m) {
      m = { x, y, z, tick, speed: 0, fall: 0, d, was: d, grounded, gear, landed: false, landing: 0, geared: false, armed: d > FLYBY_NEAR };
      this.motion.set(id, m);
      return m;
    }
    const dt = (tick - m.tick) / TICK_RATE;
    if (dt > 0) {
      m.speed = Math.hypot(x - m.x, y - m.y, z - m.z) / dt;
      if (!grounded) m.fall = Math.max(m.fall, (m.y - y) / dt);
    }
    m.landed = grounded && !m.grounded;
    m.landing = m.fall;
    m.geared = gear !== m.gear;
    if (grounded) m.fall = 0;
    m.x = x; m.y = y; m.z = z; m.tick = tick; m.was = m.d; m.d = d; m.grounded = grounded; m.gear = gear;
    return m;
  }

  /** A plane's gear going down or up and its wheels meeting the ground, and a plane or a rotorcraft passing fast and close. */
  private flew(jet: boolean, m: Motion, owner: number, id: number, x: number, y: number, z: number, d: number, flat: boolean, hear: Hear, want: (owner: number, key: number, metres: number) => void): void {
    if (jet) {
      want(owner, K_GEAR, d);
      want(owner, K_TOUCHDOWN, d);
      if (m.geared) hear(owner, K_GEAR, id, x, y, z, 0, 1, flat);
      if (m.landed && (m.speed >= TOUCHDOWN_SPEED || m.landing >= TOUCHDOWN_FALL)) hear(owner, K_TOUCHDOWN, id, x, y, z, 0, Math.min(1, 0.5 + m.speed / 80), flat);
    }
    const fast = m.speed >= (jet ? FLYBY_JET : FLYBY_ROTOR);
    if (fast && !flat) want(owner, K_FLYBY, d);
    if (d > 2 * FLYBY_NEAR) m.armed = true;
    else if (m.armed && fast && !flat && !m.grounded && d < FLYBY_NEAR && d < m.was) {
      m.armed = false;
      hear(owner, K_FLYBY, id, x, y, z, 0, 1, false);
    }
  }

  /** The driven car's handbrake pulled, its brakes pressed hard at speed, a gear changed and a hard landing, all at the ear. */
  private drove(own: DriveView, owner: number, id: number, x: number, y: number, z: number, hear: Hear, want: (owner: number, key: number, metres: number) => void): void {
    const was = this.driven;
    for (const key of [K_BRAKE, K_HANDBRAKE, K_SHIFT, K_THUMP]) want(owner, key, 0);
    if (was.id === id) {
      if (own.handbrake && !was.handbrake) hear(owner, K_HANDBRAKE, id, x, y, z, 0, 1, true);
      const pressed = own.handbrake ? 0 : own.brake;
      if (pressed >= BRAKE_HARD && was.brake < BRAKE_HARD && own.speed >= SQUEAL_SPEED) hear(owner, K_BRAKE, id, x, y, z, 0, Math.min(1, 0.4 + own.speed / 40), true);
      if (own.gear !== was.gear && own.gear !== 0 && was.gear !== 0) hear(owner, K_SHIFT, id, x, y, z, 0, 0.8, true);
      if (own.grounded && !was.grounded && was.fall >= HARD_LANDING) hear(owner, K_THUMP, id, x, y, z, 0, thumpLevel(was.fall), true);
    }
    was.id = id;
    was.brake = own.handbrake ? 0 : own.brake;
    was.handbrake = own.handbrake;
    was.gear = own.gear;
    was.fall = own.grounded ? 0 : Math.max(was.grounded ? 0 : was.fall, -own.vertical);
    was.grounded = own.grounded;
  }
}
